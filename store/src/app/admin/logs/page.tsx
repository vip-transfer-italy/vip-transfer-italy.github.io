import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { resolveLog } from "../actions";

export const dynamic = "force-dynamic";

export default async function Logs({ searchParams }: { searchParams: Promise<{ level?: string; action?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const level = ["info", "warn", "error"].includes(sp.level ?? "") ? sp.level : undefined;
  const logs = await db.actionLog.findMany({
    where: { ...(level ? { level } : {}), ...(sp.action ? { action: { startsWith: sp.action } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  return (
    <>
      <h1>Журнал автоматических действий</h1>
      <div className="chips">
        <a className={`chip ${!level ? "active" : ""}`} href="/admin/logs">Все</a>
        {["error", "warn", "info"].map((l) => <a key={l} className={`chip ${level === l ? "active" : ""}`} href={`/admin/logs?level=${l}`}>{l}</a>)}
        {level === "error" && <form action={resolveLog}><input type="hidden" name="id" value="all" /><button className="btn secondary small">Отметить все просмотренными</button></form>}
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>Время</th><th>Уровень</th><th>Действие</th><th>Объект</th><th>Сообщение</th><th></th></tr></thead>
        <tbody>{logs.map((l) => (
          <tr key={l.id} style={{ opacity: l.resolved ? 0.5 : 1 }}>
            <td className="small muted">{l.createdAt.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })}</td>
            <td><span className={`status ${l.level === "error" ? "bad" : l.level === "warn" ? "warn" : "grey"}`}>{l.level}</span></td>
            <td className="small">{l.action}</td>
            <td className="small">{l.entity === "order" ? <a href={`/admin/orders?q=${l.entityId}`}>{l.entityId}</a> : l.entity === "product" ? <a href={`/admin/products/${l.entityId}`}>товар</a> : l.entityId}</td>
            <td>{l.message}</td>
            <td>{l.level === "error" && !l.resolved && <form action={resolveLog}><input type="hidden" name="id" value={l.id} /><button className="btn secondary small">✓</button></form>}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
