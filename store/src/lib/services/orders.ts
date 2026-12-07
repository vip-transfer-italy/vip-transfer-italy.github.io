import crypto from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { env, paymentMethods } from "../env";
import { log } from "../logger";
import { rateFor } from "../settings";
import { notifyCustomer } from "../notify/customer";
import {
  buildCallbackResponse,
  buildPurchaseForm,
  parseAmount,
  verifyCallbackSignature,
  WAYFORPAY_URL,
  type WfpCallback,
  type WfpConfig,
} from "../payments/wayforpay";

export function normalizePhone(raw: string): string | null {
  const d = raw.replace(/\D/g, "");
  if (/^380\d{9}$/.test(d)) return `+${d}`;
  if (/^0\d{9}$/.test(d)) return `+38${d}`;
  return null;
}

export const CheckoutSchema = z.object({
  items: z
    .array(z.object({ variantId: z.string().min(1).max(40), quantity: z.number().int().min(1).max(10) }))
    .min(1, "Кошик порожній")
    .max(20),
  customerName: z.string().trim().min(3, "Вкажіть ім'я та прізвище").max(100),
  email: z.string().trim().toLowerCase().email("Некоректний email").max(120),
  phone: z.string().transform((v, ctx) => {
    const p = normalizePhone(v);
    if (!p) ctx.addIssue({ code: "custom", message: "Телефон у форматі +380XXXXXXXXX" });
    return p ?? "";
  }),
  region: z.string().trim().min(2, "Вкажіть область").max(100),
  city: z.string().trim().min(2, "Вкажіть місто").max(100),
  address: z.string().trim().min(3, "Вкажіть адресу або відділення Нової Пошти").max(200),
  postalCode: z.string().trim().max(10).default(""),
  comment: z.string().trim().max(500).optional(),
  paymentMethod: z.enum(["card", "cod"]).default("card"),
  acceptTerms: z.literal(true, { message: "Потрібно погодитися з умовами" }),
});

export type CheckoutInput = z.infer<typeof CheckoutSchema>;

export class CheckoutError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

function wfpConfig(): WfpConfig {
  const e = env();
  return { merchantAccount: e.WAYFORPAY_MERCHANT_ACCOUNT, secretKey: e.WAYFORPAY_SECRET_KEY, merchantDomainName: e.WAYFORPAY_MERCHANT_DOMAIN };
}

function newOrderNumber(): string {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `${ymd}-${crypto.randomInt(1000, 9999)}`;
}

/**
 * Создание заказа. Цены, наличие и доступность берутся ТОЛЬКО из БД —
 * данным из браузера не доверяем.
 */
export async function createOrder(input: CheckoutInput) {
  const merged = new Map<string, number>();
  for (const i of input.items) merged.set(i.variantId, (merged.get(i.variantId) ?? 0) + i.quantity);

  const variants = await db.variant.findMany({
    where: { id: { in: [...merged.keys()] } },
    include: { product: true },
  });
  const byId = new Map(variants.map((v) => [v.id, v]));

  const lines: Array<{ v: (typeof variants)[number]; quantity: number; unitCost: number }> = [];
  for (const [variantId, quantity] of merged) {
    const v = byId.get(variantId);
    if (!v || !v.active || v.product.status !== "ACTIVE" || v.price <= 0) {
      throw new CheckoutError(`Товар ${v ? `«${v.product.title}»` : ""} більше недоступний. Оновіть кошик.`, 409);
    }
    if (v.stock < quantity) throw new CheckoutError(`«${v.product.title}»: доступно лише ${v.stock} шт.`, 409);
    const rate = await rateFor(v.product.costCurrency);
    const unitCost = Math.round((Number(v.cost) + Number(v.product.shippingCost)) * rate * 100);
    lines.push({ v, quantity, unitCost });
  }

  if (lines.some((l) => l.v.product.supplier === "cj") && !/^\d{5}$/.test(input.postalCode)) {
    throw new CheckoutError("Для міжнародної доставки потрібен поштовий індекс (5 цифр)");
  }

  const itemsTotal = lines.reduce((s, l) => s + l.v.price * l.quantity, 0);
  const costTotal = lines.reduce((s, l) => s + l.unitCost * l.quantity, 0);
  const fxRate = await rateFor("USD");
  const suppliers = [...new Set(lines.map((l) => l.v.product.supplier))];

  const methods = paymentMethods(suppliers);
  const cod = input.paymentMethod === "cod";
  if (cod && !methods.cod) throw new CheckoutError("Оплата при отриманні доступна лише для товарів зі складу в Україні");
  if (!cod && !methods.card) throw new CheckoutError("Онлайн-оплата тимчасово недоступна. Оберіть оплату при отриманні.");
  if (cod && itemsTotal > env().COD_MAX_TOTAL_UAH * 100) {
    throw new CheckoutError(`Оплата при отриманні доступна для замовлень до ${env().COD_MAX_TOTAL_UAH} грн`);
  }

  let order;
  for (let attempt = 0; ; attempt++) {
    try {
      order = await db.$transaction(async (tx) => {
        const o = await tx.order.create({
          data: {
            number: newOrderNumber(),
            accessToken: crypto.randomBytes(24).toString("hex"),
            customerName: input.customerName,
            email: input.email,
            phone: input.phone,
            region: input.region,
            city: input.city,
            address: input.address,
            postalCode: input.postalCode,
            comment: input.comment || null,
            // наложка: заказ сразу подтверждён и уходит поставщику, деньги — при получении
            ...(cod ? { status: "PAID" as const, paymentMethod: "cod", paymentProvider: "cod" } : {}),
            itemsTotal,
            shippingTotal: 0,
            shippingPaidByBuyer: lines.some((l) => l.v.product.shippingPaidByBuyer),
            total: itemsTotal,
            costTotal,
            fxRate,
          },
        });
        for (const supplier of suppliers) {
          const hold = cod ? env().COD_HOLD_MINUTES : 0;
          const so = await tx.supplierOrder.create({
            data: { orderId: o.id, supplier, ...(hold > 0 ? { nextAttemptAt: new Date(Date.now() + hold * 60_000) } : {}) },
          });
          for (const l of lines.filter((x) => x.v.product.supplier === supplier)) {
            await tx.orderItem.create({
              data: {
                orderId: o.id,
                supplierOrderId: so.id,
                variantId: l.v.id,
                title: l.v.product.title,
                variantName: l.v.name,
                quantity: l.quantity,
                unitPrice: l.v.price,
                unitCost: l.unitCost,
              },
            });
          }
        }
        return o;
      });
      break;
    } catch (err) {
      // коллизия номера заказа — пробуем ещё раз
      if (attempt < 5 && (err as { code?: string }).code === "P2002") continue;
      throw err;
    }
  }

  if (cod) {
    await log.info({
      action: "order.cod",
      entity: "order",
      entityId: order.number,
      message:
        `💰 Новый заказ ${order.number} с оплатой при получении: ${itemsTotal / 100} грн\n` +
        `${input.customerName}, ${input.phone}, ${input.city}\n` +
        lines.map((l) => `• ${l.v.product.title.slice(0, 60)} × ${l.quantity}`).join("\n") +
        (env().COD_HOLD_MINUTES > 0
          ? `\nУйдёт поставщику через ${env().COD_HOLD_MINUTES} мин. Позвоните/напишите клиенту в Viber для подтверждения; фейк — админка → заказ → статус CANCELLED.`
          : "\nПередан в автозаказ."),
      alert: true,
    });
    await notifyCustomer(order.id, "order_confirmed").catch((err) =>
      log.error({ action: "notify.customer", entity: "order", entityId: order.number, message: String(err) }),
    );
    return { order, payment: null, redirect: `/order/${order.id}?t=${order.accessToken}&from=cod` };
  }

  await log.info({ action: "order.created", entity: "order", entityId: order.number, message: `Новый заказ на ${itemsTotal / 100} грн, ждём оплату` });

  const e = env();
  const [firstName, ...rest] = input.customerName.split(/\s+/);
  const fields = buildPurchaseForm(wfpConfig(), {
    orderReference: order.number,
    orderDate: Math.floor(order.createdAt.getTime() / 1000),
    amountKop: order.total,
    currency: order.currency,
    items: lines.map((l) => ({ name: `${l.v.product.title} (${l.v.name})`, count: l.quantity, priceKop: l.v.price })),
    returnUrl: `${e.PUBLIC_SITE_URL}/api/payments/wayforpay/return?o=${order.id}&t=${order.accessToken}`,
    serviceUrl: `${e.PUBLIC_SITE_URL}/api/payments/wayforpay/callback`,
    client: { firstName, lastName: rest.join(" ") || firstName, email: input.email, phone: input.phone },
  });

  return { order, payment: { action: WAYFORPAY_URL, fields }, redirect: null };
}

export type CallbackResult = { httpStatus: number; body: unknown };

/**
 * Обработка серверного уведомления WayForPay.
 * Любое несоответствие → тревога в Telegram, без молчаливых сбоев.
 */
export async function handlePaymentCallback(cb: WfpCallback, raw?: string): Promise<CallbackResult> {
  const cfg = wfpConfig();
  const ref = String(cb.orderReference ?? "");

  if (cb.merchantAccount !== cfg.merchantAccount || !verifyCallbackSignature(cfg, cb, raw)) {
    await log.error({ action: "payment.callback", entity: "order", entityId: ref, message: "Неверная подпись или merchantAccount в callback WayForPay — возможна подделка", meta: { cb: { ...cb, merchantSignature: "***" } } });
    return { httpStatus: 400, body: { error: "bad signature" } };
  }

  const order = await db.order.findUnique({ where: { number: ref } });
  if (!order) {
    await log.error({ action: "payment.callback", entity: "order", entityId: ref, message: `Оплата ${cb.amount} ${cb.currency} по неизвестному заказу` });
    return { httpStatus: 200, body: buildCallbackResponse(cfg, ref) };
  }

  const status = cb.transactionStatus;
  const amount = parseAmount(cb.amount);
  await log.info({ action: "payment.callback", entity: "order", entityId: order.number, message: `WayForPay: ${status} ${cb.amount} ${cb.currency}${cb.reason ? ` (${cb.reason})` : ""}` });

  if (status === "Approved") {
    if (["PAID", "SUPPLIER_ORDERED", "SHIPPED", "DELIVERED"].includes(order.status)) {
      return { httpStatus: 200, body: buildCallbackResponse(cfg, ref) }; // повторный callback
    }
    const mismatch = amount !== order.total || cb.currency !== order.currency;
    if (mismatch) {
      await db.order.update({
        where: { id: order.id },
        data: { status: "NEEDS_ATTENTION", paymentStatus: status, paidAmount: Number.isFinite(amount) ? amount : null, paidAt: new Date() },
      });
      await log.error({
        action: "payment.mismatch",
        entity: "order",
        entityId: order.number,
        message: `Сумма оплаты не совпадает: получено ${cb.amount} ${cb.currency}, ожидалось ${order.total / 100} ${order.currency}. Автозаказ НЕ создан — проверьте вручную.`,
      });
      return { httpStatus: 200, body: buildCallbackResponse(cfg, ref) };
    }
    const wasCancelled = order.status === "CANCELLED";
    await db.order.update({
      where: { id: order.id },
      data: { status: "PAID", paymentStatus: status, paidAmount: amount, paidAt: new Date() },
    });
    if (wasCancelled) {
      await log.warn({ action: "payment.late", entity: "order", entityId: order.number, message: "Оплата пришла после автоотмены заказа — заказ восстановлен, проверьте наличие", alert: true });
    }
    await log.info({ action: "order.paid", entity: "order", entityId: order.number, message: `💰 Оплачен заказ ${order.total / 100} грн — передан в автозаказ`, alert: true });
    await notifyCustomer(order.id, "order_confirmed").catch((err) =>
      log.error({ action: "notify.customer", entity: "order", entityId: order.number, message: String(err) }),
    );
  } else if (status === "Refunded" || status === "Voided") {
    await db.order.update({ where: { id: order.id }, data: { status: "REFUNDED", paymentStatus: status } });
    await log.warn({ action: "payment.refunded", entity: "order", entityId: order.number, message: `Возврат платежа (${status}). Если заказ у поставщика уже создан — отмените его вручную.`, alert: true });
  } else {
    await db.order.update({ where: { id: order.id }, data: { paymentStatus: status } });
  }
  return { httpStatus: 200, body: buildCallbackResponse(cfg, ref) };
}

/** Отмена неоплаченных заказов старше N часов */
export async function cancelStaleOrders(hours = 24) {
  const r = await db.order.updateMany({
    where: { status: "PENDING_PAYMENT", createdAt: { lt: new Date(Date.now() - hours * 3600_000) } },
    data: { status: "CANCELLED" },
  });
  if (r.count) await log.info({ action: "order.cancel_stale", message: `Отменено неоплаченных заказов: ${r.count}` });
  return r.count;
}
