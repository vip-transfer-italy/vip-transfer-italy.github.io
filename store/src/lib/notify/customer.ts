import type { Order, OrderItem } from "@prisma/client";
import { db } from "../db";
import { env } from "../env";
import { log } from "../logger";
import { formatUah } from "../pricing";
import { sendEmail } from "./email";
import { sendSms } from "./sms";

import type { SupplierOrder } from "@prisma/client";

/** shipped:<id заказа у поставщика> — у заказа может быть несколько посылок */
export type NotificationKind = "order_confirmed" | `shipped:${string}` | "delivered";

type OrderWithItems = Order & { items: OrderItem[]; shipments: SupplierOrder[] };

function orderUrl(o: Order) {
  return `${env().PUBLIC_SITE_URL}/order/${o.id}?t=${o.accessToken}`;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function buildMessage(kind: NotificationKind, o: OrderWithItems): { subject: string; text: string; sms: string } {
  const e = env();
  if (kind.startsWith("shipped:")) {
    const sh = o.shipments.find((s) => s.id === kind.slice("shipped:".length));
    if (!sh?.trackingNumber) throw new Error("Нет трек-номера для уведомления об отправке");
    const multi = o.shipments.length > 1;
    const its = o.items.filter((i) => i.supplierOrderId === sh.id).map((i) => `• ${i.title} (${i.variantName}) × ${i.quantity}`).join("\n");
    return {
      subject: `Замовлення ${o.number} відправлено — трек-номер`,
      text:
        `Вітаємо, ${o.customerName}!\n\n${multi ? "Частину вашого замовлення" : "Ваше замовлення"} ${o.number} відправлено.\n${multi ? `${its}\n` : ""}` +
        `Трек-номер: ${sh.trackingNumber}${sh.carrier ? ` (${sh.carrier})` : ""}\n` +
        (sh.trackingUrl ? `Відстежити: ${sh.trackingUrl}\n` : "") +
        `\n\nСтатус замовлення: ${orderUrl(o)}\nПитання? ${e.SELLER_EMAIL}, ${e.SELLER_PHONE}\n${e.SHOP_NAME}`,
      sms: `${e.SHOP_NAME}: замовлення ${o.number} відправлено. ТТН ${sh.trackingNumber}`,
    };
  }
  const items = o.items.map((i) => `• ${i.title} (${i.variantName}) × ${i.quantity} — ${formatUah(i.unitPrice * i.quantity)}`).join("\n");
  const footer = `\n\nСтатус замовлення: ${orderUrl(o)}\nПитання? ${e.SELLER_EMAIL}, ${e.SELLER_PHONE}\n${e.SHOP_NAME}`;
  switch (kind as "order_confirmed" | "delivered") {
    case "order_confirmed":
      if (o.paymentMethod === "cod") {
        return {
          subject: `Замовлення ${o.number} прийнято`,
          text:
            `Вітаємо, ${o.customerName}!\n\nДякуємо за замовлення ${o.number}.\n\n${items}\n\n` +
            `Оплата: при отриманні на Новій Пошті — ${formatUah(o.total)} за товари` +
            (o.shippingPaidByBuyer ? ` + доставка і комісія за переказ за тарифами перевізника.\n` : ` (перевізник може стягнути свою комісію за переказ).\n`) +
            `Доставка: ${o.region}, ${o.city}, ${o.address}.\nНадішлемо номер ТТН, щойно посилку буде відправлено.` +
            footer,
          sms: `${e.SHOP_NAME}: замовлення ${o.number} прийнято, оплата при отриманні. ТТН надішлемо після відправки.`,
        };
      }
      return {
        subject: `Замовлення ${o.number} оплачено`,
        text:
          `Вітаємо, ${o.customerName}!\n\nДякуємо за замовлення ${o.number}. Оплату ${formatUah(o.total)} отримано.\n\n${items}\n\n` +
          `Доставка: ${o.region}, ${o.city}, ${o.address}.${o.shippingPaidByBuyer ? " Вартість доставки сплачується при отриманні за тарифами перевізника." : ""}\nМи надішлемо трек-номер, щойно посилку буде відправлено.` +
          footer,
        sms: `${e.SHOP_NAME}: замовлення ${o.number} оплачено. Трек-номер надішлемо після відправки.`,
      };
    case "delivered":
      return {
        subject: `Замовлення ${o.number} доставлено`,
        text:
          `Вітаємо, ${o.customerName}!\n\nЗа даними перевізника, замовлення ${o.number} доставлено. ` +
          `Якщо щось не так — просто відповідайте на цей лист, ми допоможемо. ` +
          `Повернення протягом 14 днів: ${e.PUBLIC_SITE_URL}/returns` +
          footer,
        sms: `${e.SHOP_NAME}: замовлення ${o.number} доставлено. Дякуємо!`,
      };
  }
}

/**
 * Отправить уведомление клиенту. Идемпотентно: одно уведомление каждого типа
 * по каждому каналу (уникальный индекс в Notification). Ошибки — в лог и Telegram.
 */
export async function notifyCustomer(orderId: string, kind: NotificationKind): Promise<void> {
  const o = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, shipments: true } });
  const msg = buildMessage(kind, o);

  const channels: Array<["email" | "sms", () => Promise<boolean | null>]> = [
    [
      "email",
      () =>
        sendEmail({
          to: o.email,
          subject: msg.subject,
          text: msg.text,
          html: `<div style="font-family:sans-serif;white-space:pre-line">${escapeHtml(msg.text)}</div>`,
        }),
    ],
    ["sms", () => sendSms(o.phone, msg.sms)],
  ];

  for (const [channel, send] of channels) {
    const already = await db.notification.findUnique({ where: { orderId_kind_channel: { orderId, kind, channel } } });
    if (already?.status === "sent" || already?.status === "skipped") continue;
    const result = await send();
    const status = result === null ? "skipped" : result ? "sent" : "failed";
    await db.notification.upsert({
      where: { orderId_kind_channel: { orderId, kind, channel } },
      create: { orderId, kind, channel, status },
      update: { status },
    });
    if (status === "failed") {
      await log.error({
        action: "notify.customer",
        entity: "order",
        entityId: o.number,
        message: `Не удалось отправить ${channel} «${kind}» клиенту ${channel === "email" ? o.email : o.phone}`,
      });
    } else if (status === "sent") {
      await log.info({ action: "notify.customer", entity: "order", entityId: o.number, message: `${channel} «${kind}» отправлен` });
    }
  }
}
