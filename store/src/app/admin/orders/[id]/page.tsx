import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { formatUah } from "@/lib/pricing";
import { retryOrder, setOrderStatus, setTracking } from "../../actions";

export const dynamic = "force-dynamic";

export default async function OrderDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const { msg } = await searchParams;
  const o = await db.order.findUnique({
    where: { id },
    include: { items: { include: { variant: { include: { product: { select: { id: true, supplierProductId: true } } } } } }, shipments: true, notifications: true },
  });
  if (!o) notFound();
  const logs = await db.actionLog.findMany({ where: { entityId: { in: [o.number, o.id] } }, orderBy: { createdAt: "desc" }, take: 50 });
  const fee = Math.round((o.total * (env().PAYMENT_FEE_PERCENT + env().TAX_PERCENT)) / 100);
  const actualCost = o.shipments.every((s) => s.cost != null) ? o.shipments.reduce((s, x) => s + (x.cost ?? 0), 0) : null;
  const canRetry = o.shipments.some((s) => s.status === "FAILED" || s.status === "PENDING") && o.paidAt;
  return (
    <>
      <h1>Заказ {o.number} <span className="status">{o.status}</span></h1>
      {msg && <p className="error">{msg}</p>}
      <div className="layout-2" style={{ paddingTop: 0 }}>
        <div>
          <div className="panel">
            <h2>Товары</h2>
            <div className="table-wrap"><table>
              <thead><tr><th>Товар</th><th>Арт. поставщика</th><th className="num">Кол.</th><th className="num">Цена</th><th className="num">Себест.</th></tr></thead>
              <tbody>{o.items.map((i) => (
                <tr key={i.id}>
                  <td><a href={`/admin/products/${i.variant.product.id}`}>{i.title}</a><div className="small muted">{i.variantName}</div></td>
                  <td className="small">{i.variant.supplierVariantId}</td>
                  <td className="num">{i.quantity}</td>
                  <td className="num">{formatUah(i.unitPrice * i.quantity)}</td>
                  <td className="num">{formatUah(i.unitCost * i.quantity)}</td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="row"><span>Оплачено</span><b>{o.paidAmount != null ? formatUah(o.paidAmount) : "—"} {o.paymentStatus ? `(${o.paymentStatus})` : ""}</b></div>
            <div className="row"><span>Себестоимость {actualCost != null ? "(факт)" : "(расчёт)"}</span><span>{formatUah(actualCost ?? o.costTotal)}</span></div>
            <div className="row"><span>Комиссия эквайринга + налог</span><span>{formatUah(fee)}</span></div>
            <div className="row total"><span>Прибыль</span><span>{formatUah(o.total - (actualCost ?? o.costTotal) - fee)}</span></div>
          </div>

          <div className="panel" style={{ marginTop: 16 }}>
            <h2>Заказы у поставщиков</h2>
            {o.shipments.map((s) => (
              <div key={s.id} style={{ borderBottom: "1px solid var(--line)", padding: "10px 0" }}>
                <p><b>{s.supplier}</b> · <span className={`status ${s.status === "FAILED" ? "bad" : ""}`}>{s.status}</span> · попыток: {s.attempts}{s.supplierOrderId ? ` · ID: ${s.supplierOrderId}` : ""}</p>
                {s.lastError && <p className="error small">{s.lastError}</p>}
                {s.trackingNumber ? (
                  <p>Трек: <b>{s.trackingNumber}</b> {s.trackingUrl && <a href={s.trackingUrl} target="_blank" rel="noreferrer">отследить</a>}</p>
                ) : (
                  <form action={setTracking} className="inline-form">
                    <input type="hidden" name="soId" value={s.id} /><input type="hidden" name="orderId" value={o.id} />
                    <input name="ttn" placeholder="ТТН / трек-номер" required />
                    <input name="carrier" placeholder="Перевозчик" defaultValue={s.supplier === "yml" || s.supplier === "otd" ? "Нова Пошта" : ""} />
                    <button className="btn small">Сохранить и уведомить клиента</button>
                  </form>
                )}
              </div>
            ))}
            {canRetry && (
              <form action={retryOrder} style={{ marginTop: 12 }}>
                <input type="hidden" name="id" value={o.id} />
                <button className="btn">🔁 Повторить автозаказ</button>
              </form>
            )}
          </div>

          <h2 style={{ marginTop: 20 }}>Журнал заказа</h2>
          <div className="table-wrap"><table><tbody>
            {logs.map((l) => (
              <tr key={l.id}><td className="small muted">{l.createdAt.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })}</td><td><span className={`status ${l.level === "error" ? "bad" : l.level === "warn" ? "warn" : "grey"}`}>{l.level}</span></td><td>{l.action}</td><td>{l.message}</td></tr>
            ))}
          </tbody></table></div>
        </div>
        <aside className="panel">
          <h2>Клиент</h2>
          <p>{o.customerName}<br /><a href={`tel:${o.phone}`}>{o.phone}</a><br /><a href={`mailto:${o.email}`}>{o.email}</a></p>
          <p>{o.region}, {o.city}<br />{o.address}<br />{o.postalCode}</p>
          {o.comment && <p className="muted">«{o.comment}»</p>}
          <h2>Уведомления</h2>
          {o.notifications.map((n) => <div key={n.id} className="small">{n.kind} / {n.channel}: <b>{n.status}</b></div>)}
          <h2>Изменить статус вручную</h2>
          <form action={setOrderStatus} className="inline-form">
            <input type="hidden" name="id" value={o.id} />
            <select name="status" defaultValue={o.status}>
              {["PAID", "SUPPLIER_ORDERED", "SHIPPED", "DELIVERED", "NEEDS_ATTENTION", "CANCELLED", "REFUNDED"].map((s) => <option key={s}>{s}</option>)}
            </select>
            <button className="btn secondary small">OK</button>
          </form>
          <p className="small muted">Ссылка клиента: <a href={`/order/${o.id}?t=${o.accessToken}`}>статус заказа</a></p>
        </aside>
      </div>
    </>
  );
}
