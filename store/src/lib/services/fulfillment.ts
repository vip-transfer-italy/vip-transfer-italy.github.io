import type { SupplierOrder } from "@prisma/client";
import { db } from "../db";
import { env } from "../env";
import { log, errMessage } from "../logger";
import { rateFor } from "../settings";
import { notifyCustomer } from "../notify/customer";
import { getSupplier, SupplierError } from "../suppliers";

export const MAX_ATTEMPTS = 5;
/** Пауза перед повтором: 10 мин, 30 мин, 2 ч, 6 ч */
const BACKOFF_MIN = [10, 30, 120, 360];

export function nextBackoff(attempts: number): number {
  return BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000;
}

/** Пересчитать агрегированный статус заказа клиента по статусам заказов у поставщиков */
async function refreshOrderStatus(orderId: string) {
  const o = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { shipments: true } });
  if (["NEEDS_ATTENTION", "REFUNDED", "CANCELLED", "PENDING_PAYMENT"].includes(o.status)) return o.status;
  const s = o.shipments.map((x) => x.status);
  let next = o.status;
  if (s.every((x) => x === "DELIVERED")) next = "DELIVERED";
  else if (s.some((x) => x === "SHIPPED" || x === "DELIVERED")) next = "SHIPPED";
  else if (s.every((x) => x === "ORDERED")) next = "SUPPLIER_ORDERED";
  if (next !== o.status) {
    await db.order.update({
      where: { id: orderId },
      data: {
        status: next,
        ...(next === "SHIPPED" && !o.shippedAt ? { shippedAt: new Date() } : {}),
        ...(next === "DELIVERED" ? { deliveredAt: new Date() } : {}),
        // наложка: деньги получены в момент вручения посылки
        ...(next === "DELIVERED" && o.paymentMethod === "cod" && !o.paidAt ? { paidAt: new Date(), paidAmount: o.total, paymentStatus: "COD delivered" } : {}),
      },
    });
  }
  return next;
}

async function placeOne(so: SupplierOrder & { order: { id: string; number: string } }) {
  const order = await db.order.findUniqueOrThrow({ where: { id: so.orderId }, include: { items: { where: { supplierOrderId: so.id }, include: { variant: { include: { product: true } } } } } });
  const supplier = getSupplier(so.supplier);
  const attempts = so.attempts + 1;
  await db.supplierOrder.update({ where: { id: so.id }, data: { attempts } });

  try {
    const result = await supplier.createOrder({
      orderNumber: order.number,
      address: {
        name: order.customerName,
        phone: order.phone,
        email: order.email,
        region: order.region,
        city: order.city,
        address: order.address,
        postalCode: order.postalCode,
        countryCode: env().SHIP_TO_COUNTRY,
      },
      logisticName: order.items[0]?.variant.product.logisticName,
      comment: order.comment,
      cashOnDeliveryUah:
        order.paymentMethod === "cod" ? order.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0) / 100 : null,
      items: order.items.map((i) => ({
        variantId: i.variant.supplierVariantId,
        productId: i.variant.product.supplierProductId,
        quantity: i.quantity,
        title: i.title,
        variantName: i.variantName,
        unitPriceUah: i.unitPrice / 100,
      })),
    });
    const cost = result.cost != null && result.currency ? Math.round(result.cost * (await rateFor(result.currency)) * 100) : null;
    await db.supplierOrder.update({
      where: { id: so.id },
      data: { status: "ORDERED", supplierOrderId: result.supplierOrderId, cost, orderedAt: new Date(), lastError: null },
    });
    await log.info({ action: "fulfillment.created", entity: "order", entityId: order.number, message: `Заказ у ${supplier.displayName} создан: ${result.supplierOrderId}` });

    const expected = order.items.reduce((s, i) => s + i.unitCost * i.quantity, 0);
    if (cost != null && expected > 0 && cost > expected * 1.15) {
      await log.warn({
        action: "fulfillment.cost",
        entity: "order",
        entityId: order.number,
        message: `Поставщик списал ${(cost / 100).toFixed(0)} грн, ожидалось ${(expected / 100).toFixed(0)} грн (+${Math.round((cost / expected - 1) * 100)}%)`,
        alert: true,
      });
    }
  } catch (err) {
    const retryable = err instanceof SupplierError ? err.retryable : true;
    const msg = errMessage(err);
    if (retryable && attempts < MAX_ATTEMPTS) {
      await db.supplierOrder.update({
        where: { id: so.id },
        data: { lastError: msg, nextAttemptAt: new Date(Date.now() + nextBackoff(attempts)) },
      });
      await log.error({
        action: "fulfillment.retry",
        entity: "order",
        entityId: order.number,
        message: `Автозаказ у ${supplier.displayName} не прошёл (попытка ${attempts}/${MAX_ATTEMPTS}): ${msg}. Повтор автоматически.`,
      });
    } else {
      await db.supplierOrder.update({ where: { id: so.id }, data: { status: "FAILED", lastError: msg } });
      await db.order.update({ where: { id: order.id }, data: { status: "NEEDS_ATTENTION" } });
      await log.error({
        action: "fulfillment.failed",
        entity: "order",
        entityId: order.number,
        message: `❗ Автозаказ у ${supplier.displayName} НЕ создан: ${msg}. Клиент оплатил — нужно ваше действие (админка → Заказы → «Повторить»).`,
      });
    }
  }
}

/** Создать заказы у поставщиков для всех оплаченных заказов */
export async function runFulfillment() {
  const due = await db.supplierOrder.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: new Date() }, order: { status: "PAID" } },
    include: { order: { select: { id: true, number: true } } },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
  for (const so of due) {
    await placeOne(so);
    await refreshOrderStatus(so.orderId);
  }
  return { processed: due.length };
}

/** Опрос статусов у поставщиков: трек-номер → письмо клиенту, доставка → письмо клиенту */
export async function runTracking() {
  const list = await db.supplierOrder.findMany({
    where: { status: { in: ["ORDERED", "SHIPPED"] }, supplierOrderId: { not: null } },
    include: { order: true },
  });
  let shipped = 0;
  let delivered = 0;
  for (const so of list) {
    try {
      const st = await getSupplier(so.supplier).getOrderStatus(so.supplierOrderId!, so.trackingNumber);
      await db.supplierOrder.update({ where: { id: so.id }, data: { lastCheckAt: new Date() } });
      if (st.trackingNumber && !so.trackingNumber) {
        await markShipped(so.id, st.trackingNumber, st.carrier, st.trackingUrl);
        shipped++;
      }
      if (st.state === "delivered" && so.status !== "DELIVERED") {
        if (!so.trackingNumber && !st.trackingNumber) continue;
        await db.supplierOrder.update({ where: { id: so.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
        delivered++;
        if ((await refreshOrderStatus(so.orderId)) === "DELIVERED") await notifyCustomer(so.orderId, "delivered");
      }
      if (st.state === "cancelled") {
        await db.supplierOrder.update({
          where: { id: so.id },
          data: { status: "CANCELLED", lastError: st.raw ?? "cancelled", ...(st.returnFee ? { returnFee: Math.round(st.returnFee * 100) } : {}) },
        });
        await db.order.update({ where: { id: so.orderId }, data: { status: "NEEDS_ATTENTION" } });
        await log.error({ action: "tracking.cancelled", entity: "order", entityId: so.order.number, message: `${so.order.paymentMethod === "cod" ? "Клиент отказался от посылки / возврат" : "Поставщик/перевозчик отменил отправку"} (${st.raw ?? "—"})${st.returnFee ? `, списано за доставку туда-обратно ${st.returnFee} грн` : ""}. Свяжитесь с клиентом и поставщиком.` });
      }
    } catch (err) {
      await log.warn({ action: "tracking.check", entity: "order", entityId: so.order.number, message: errMessage(err) });
    }
  }
  return { checked: list.length, shipped, delivered };
}

/** Отметить отправку (автоматически из трекинга или вручную из админки) */
export async function markShipped(supplierOrderId: string, trackingNumber: string, carrier?: string, trackingUrl?: string) {
  const so = await db.supplierOrder.update({
    where: { id: supplierOrderId },
    data: {
      status: "SHIPPED",
      trackingNumber: trackingNumber.trim(),
      carrier: carrier ?? null,
      trackingUrl:
        trackingUrl ??
        (carrier === "Нова Пошта" || /^\d{14}$/.test(trackingNumber.trim())
          ? `https://novaposhta.ua/tracking/?cargo_number=${encodeURIComponent(trackingNumber.trim())}`
          : `https://www.17track.net/uk/track?nums=${encodeURIComponent(trackingNumber.trim())}`),
      shippedAt: new Date(),
    },
    include: { order: true },
  });
  await refreshOrderStatus(so.orderId);
  await log.info({ action: "tracking.shipped", entity: "order", entityId: so.order.number, message: `Трек-номер ${trackingNumber}` });
  await notifyCustomer(so.orderId, `shipped:${so.id}`);
}

/** Повторить неудавшийся автозаказ (кнопка в админке) */
export async function retryFulfillment(orderId: string) {
  await db.supplierOrder.updateMany({
    where: { orderId, status: { in: ["FAILED", "PENDING"] } },
    data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), lastError: null },
  });
  await db.order.update({ where: { id: orderId }, data: { status: "PAID" } });
  await log.info({ action: "fulfillment.manual_retry", entity: "order", entityId: orderId, message: "Повтор автозаказа запущен вручную" });
  return runFulfillment();
}

/** Заказы, которые «застряли» — для ежедневного отчёта */
export async function findStuck() {
  const now = Date.now();
  const hours = (h: number) => new Date(now - h * 3600_000);
  const [paidNotOrdered, noTracking, longInTransit, attention] = await Promise.all([
    db.order.findMany({ where: { status: "PAID", paidAt: { lt: hours(2) } }, select: { number: true } }),
    db.supplierOrder.findMany({
      where: {
        status: "ORDERED",
        OR: [
          { supplier: { in: ["yml", "otd"] }, orderedAt: { lt: hours(48) } },
          { supplier: { notIn: ["yml", "otd"] }, orderedAt: { lt: hours(24 * 6) } },
        ],
      },
      select: { order: { select: { number: true } }, supplier: true },
    }),
    db.supplierOrder.findMany({
      where: { status: "SHIPPED", OR: [{ supplier: { in: ["yml", "otd"] }, shippedAt: { lt: hours(24 * 7) } }, { supplier: { notIn: ["yml", "otd"] }, shippedAt: { lt: hours(24 * 40) } }] },
      select: { order: { select: { number: true } } },
    }),
    db.order.findMany({ where: { status: "NEEDS_ATTENTION" }, select: { number: true } }),
  ]);
  return {
    paidNotOrdered: paidNotOrdered.map((o) => o.number),
    noTracking: noTracking.map((s) => `${s.order.number} (${s.supplier})`),
    longInTransit: longInTransit.map((s) => s.order.number),
    attention: attention.map((o) => o.number),
  };
}
