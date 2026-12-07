import type { Metadata } from "next";
import crypto from "node:crypto";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatUah } from "@/lib/pricing";
import { PurchaseTracker } from "@/components/PurchaseTracker";

export const metadata: Metadata = { title: "Статус замовлення", robots: { index: false } };

const LABELS: Record<string, [string, string]> = {
  PENDING_PAYMENT: ["Очікуємо оплату", "warn"],
  PAID: ["Оплачено, передаємо постачальнику", ""],
  SUPPLIER_ORDERED: ["Комплектується до відправки", ""],
  SHIPPED: ["Відправлено", ""],
  DELIVERED: ["Доставлено", ""],
  CANCELLED: ["Скасовано (не оплачено)", "grey"],
  REFUNDED: ["Кошти повернено", "grey"],
  NEEDS_ATTENTION: ["Обробляється менеджером", "warn"],
};

export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string; from?: string }> }) {
  const { id } = await params;
  const { t, from } = await searchParams;
  const o = await db.order.findUnique({ where: { id }, include: { items: true, shipments: true } });
  if (!o || !t || t.length !== o.accessToken.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(o.accessToken))) notFound();
  let [label, tone] = LABELS[o.status] ?? [o.status, ""];
  if (o.paymentMethod === "cod" && o.status === "PAID") label = "Прийнято, оплата при отриманні";
  const paid = !["PENDING_PAYMENT", "CANCELLED"].includes(o.status);
  return (
    <div className="container prose">
      {o.status === "PENDING_PAYMENT" && from === "pay" && <meta httpEquiv="refresh" content="5" />}
      <h1>Замовлення {o.number}</h1>
      <p><span className={`status ${tone}`}>{label}</span></p>
      {o.status === "PENDING_PAYMENT" && from === "pay" && (
        <p className="muted">Очікуємо підтвердження від платіжної системи — сторінка оновиться автоматично. Якщо оплата не пройшла, оформіть замовлення ще раз.</p>
      )}
      {from === "cod" && <p>Дякуємо! Замовлення прийнято. Оплата — при отриманні на Новій Пошті. Номер ТТН надішлемо на {o.email}.</p>}
      {paid && (from === "pay" || from === "cod") && <PurchaseTracker orderNumber={o.number} value={o.total / 100} />}
      <div className="panel">
        {o.items.map((i) => (
          <div className="row" key={i.id}>
            <span>{i.title} ({i.variantName}) × {i.quantity}</span>
            <b>{formatUah(i.unitPrice * i.quantity)}</b>
          </div>
        ))}
        <div className="row total"><span>Разом</span><span>{formatUah(o.total)}</span></div>
      </div>
      {o.shipments.some((s) => s.trackingNumber) && (
        <>
          <h2>Відстеження</h2>
          {o.shipments.filter((s) => s.trackingNumber).map((s) => (
            <p key={s.id}>
              {s.carrier ?? "Трек-номер"}: <b>{s.trackingNumber}</b>{" "}
              {s.trackingUrl && <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer">Відстежити →</a>}
            </p>
          ))}
        </>
      )}
      <h2>Доставка</h2>
      <p>{o.customerName}, {o.phone}<br />{o.region}, {o.city}, {o.address}{o.postalCode ? `, ${o.postalCode}` : ""}</p>
      <p className="muted small">Збережіть посилання на цю сторінку — тут видно актуальний статус. Ми також надсилаємо оновлення на {o.email}.</p>
    </div>
  );
}
