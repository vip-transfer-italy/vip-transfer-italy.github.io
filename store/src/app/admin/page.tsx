import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { formatUah } from "@/lib/pricing";
import { getStats, kyivDayStart } from "@/lib/services/reports";
import { findStuck } from "@/lib/services/fulfillment";

export const dynamic = "force-dynamic";

function Kpis({ title, s }: { title: string; s: Awaited<ReturnType<typeof getStats>> }) {
  return (
    <>
      <h2>{title}</h2>
      <div className="kpis">
        <div className="kpi"><div className="v">{s.orders}</div><div className="l">оплаченных заказов</div></div>
        <div className="kpi"><div className="v">{formatUah(s.revenue)}</div><div className="l">выручка</div></div>
        <div className="kpi"><div className="v">{formatUah(s.profit)}</div><div className="l">прибыль{s.revenue ? ` (${Math.round((s.profit / s.revenue) * 100)}%)` : ""}</div></div>
        <div className="kpi"><div className="v">{formatUah(s.avgCheck)}</div><div className="l">средний чек</div></div>
        <div className="kpi"><div className="v">{s.pendingPayment}</div><div className="l">не оплачено</div></div>
      </div>
    </>
  );
}

export default async function Dashboard() {
  await requireAdmin();
  const today = kyivDayStart();
  const now = new Date(Date.now() + 60_000);
  const [d, w, m, moderation, active, inactive, errors, stuck] = await Promise.all([
    getStats(today, now),
    getStats(new Date(today.getTime() - 6 * 86400_000), now),
    getStats(new Date(today.getTime() - 29 * 86400_000), now),
    db.product.count({ where: { status: "MODERATION" } }),
    db.product.count({ where: { status: "ACTIVE" } }),
    db.product.count({ where: { status: "INACTIVE" } }),
    db.actionLog.findMany({ where: { level: "error", resolved: false }, orderBy: { createdAt: "desc" }, take: 8 }),
    findStuck(),
  ]);
  const problems = [...stuck.attention, ...stuck.paidNotOrdered];
  return (
    <>
      <h1>Дашборд</h1>
      {(problems.length > 0 || errors.length > 0 || moderation > 0) && (
        <div className="panel" style={{ marginBottom: 18, borderLeft: "4px solid var(--warn)" }}>
          {problems.length > 0 && <p>❗ Заказы требуют внимания: {problems.join(", ")} — <a href="/admin/orders?status=NEEDS_ATTENTION">открыть</a></p>}
          {stuck.noTracking.length > 0 && <p>⏳ Долго без трек-номера: {stuck.noTracking.join(", ")}</p>}
          {moderation > 0 && <p>👀 Товаров на модерации: {moderation} — <a href="/admin/products?status=MODERATION">проверить</a></p>}
          {errors.length > 0 && <p>🔴 Непросмотренных ошибок: {errors.length} — <a href="/admin/logs?level=error">журнал</a></p>}
        </div>
      )}
      <Kpis title="Сегодня" s={d} />
      <Kpis title="7 дней" s={w} />
      <Kpis title="30 дней" s={m} />
      <h2>Каталог</h2>
      <div className="kpis">
        <div className="kpi"><div className="v">{active}</div><div className="l">в продаже</div></div>
        <div className="kpi"><div className="v">{moderation}</div><div className="l">на модерации</div></div>
        <div className="kpi"><div className="v">{inactive}</div><div className="l">снято автоматически</div></div>
      </div>
      {errors.length > 0 && (
        <>
          <h2>Последние ошибки</h2>
          <div className="table-wrap"><table><tbody>
            {errors.map((e) => (
              <tr key={e.id}><td className="small muted">{e.createdAt.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })}</td><td>{e.action}</td><td>{e.entityId}</td><td>{e.message}</td></tr>
            ))}
          </tbody></table></div>
        </>
      )}
    </>
  );
}
