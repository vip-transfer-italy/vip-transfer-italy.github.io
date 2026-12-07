import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { formatUah } from "@/lib/pricing";
import type { OrderStatus } from "@prisma/client";

export const dynamic = "force-dynamic";
const STATUSES: OrderStatus[] = ["PENDING_PAYMENT", "PAID", "SUPPLIER_ORDERED", "SHIPPED", "DELIVERED", "NEEDS_ATTENTION", "CANCELLED", "REFUNDED"];

export default async function Orders({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const status = STATUSES.includes(sp.status as OrderStatus) ? (sp.status as OrderStatus) : undefined;
  const q = sp.q?.trim();
  const orders = await db.order.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(q ? { OR: [{ number: { contains: q } }, { email: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }, { customerName: { contains: q, mode: "insensitive" } }] } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { shipments: { select: { supplier: true, status: true, trackingNumber: true } } },
  });
  return (
    <>
      <h1>Заказы</h1>
      <form style={{ display: "flex", gap: 8, maxWidth: 600, marginBottom: 12 }}>
        <input name="q" defaultValue={q} placeholder="Номер, email, телефон, имя" />
        <select name="status" defaultValue={status ?? ""}><option value="">Все статусы</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
        <button className="btn secondary">Найти</button>
      </form>
      <div className="table-wrap"><table>
        <thead><tr><th>№</th><th>Дата</th><th>Клиент</th><th>Статус</th><th>Поставщики</th><th className="num">Сумма</th><th className="num">Прибыль (расч.)</th></tr></thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td><a href={`/admin/orders/${o.id}`}>{o.number}</a></td>
              <td className="small">{o.createdAt.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })}</td>
              <td>{o.customerName}<div className="small muted">{o.city}</div></td>
              <td><span className={`status ${o.status === "NEEDS_ATTENTION" ? "bad" : o.status === "PENDING_PAYMENT" ? "warn" : ["CANCELLED", "REFUNDED"].includes(o.status) ? "grey" : ""}`}>{o.status}</span></td>
              <td className="small">{o.shipments.map((s) => `${s.supplier}: ${s.status}${s.trackingNumber ? ` (${s.trackingNumber})` : ""}`).join(", ")}</td>
              <td className="num">{formatUah(o.total)}</td>
              <td className="num">{formatUah(o.total - o.costTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </>
  );
}
