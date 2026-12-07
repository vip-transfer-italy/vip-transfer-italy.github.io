import { db } from "../db";
import { env } from "../env";
import { formatUah } from "../pricing";
import { sendTelegram, tgEscape } from "../telegram";
import { enabledSuppliers } from "../suppliers";
import { findStuck } from "./fulfillment";

const PAID_STATUSES = ["PAID", "SUPPLIER_ORDERED", "SHIPPED", "DELIVERED", "NEEDS_ATTENTION"] as const;

export interface Stats {
  orders: number;
  revenue: number;   // копейки
  cost: number;      // копейки (факт у поставщика, иначе расчётная)
  fees: number;      // комиссия эквайринга + налог
  profit: number;
  avgCheck: number;
  pendingPayment: number;
  /** Списано поставщиками за доставку туда-обратно при отказах (наложка) */
  returnFees: number;
}

export async function getStats(from: Date, to: Date): Promise<Stats> {
  const orders = await db.order.findMany({
    where: { paidAt: { gte: from, lt: to }, status: { in: [...PAID_STATUSES] } },
    include: { shipments: { select: { cost: true } } },
  });
  const feePct = env().PAYMENT_FEE_PERCENT + env().TAX_PERCENT;
  let revenue = 0, cost = 0, fees = 0;
  for (const o of orders) {
    const paid = o.paidAmount ?? o.total;
    revenue += paid;
    const actual = o.shipments.every((s) => s.cost != null) && o.shipments.length ? o.shipments.reduce((s, x) => s + (x.cost ?? 0), 0) : null;
    cost += actual ?? o.costTotal;
    fees += Math.round((paid * feePct) / 100);
  }
  const returnAgg = await db.supplierOrder.aggregate({ where: { updatedAt: { gte: from, lt: to }, returnFee: { not: null } }, _sum: { returnFee: true } });
  const returnFees = returnAgg._sum.returnFee ?? 0;
  const pendingPayment = await db.order.count({ where: { createdAt: { gte: from, lt: to }, status: "PENDING_PAYMENT" } });
  return {
    orders: orders.length,
    revenue,
    cost,
    fees,
    profit: revenue - cost - fees - returnFees,
    returnFees,
    avgCheck: orders.length ? Math.round(revenue / orders.length) : 0,
    pendingPayment,
  };
}

/** Начало суток по Киеву */
export function kyivDayStart(d = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const utcMidnight = new Date(`${parts}T00:00:00Z`);
  const offsetMin = (new Date(utcMidnight.toLocaleString("en-US", { timeZone: "Europe/Kyiv" })).getTime() - new Date(utcMidnight.toLocaleString("en-US", { timeZone: "UTC" })).getTime()) / 60000;
  return new Date(utcMidnight.getTime() - offsetMin * 60000);
}

export async function buildDailyReport(): Promise<string> {
  const today = kyivDayStart();
  const yesterday = new Date(today.getTime() - 24 * 3600_000);
  const monthAgo = new Date(today.getTime() - 30 * 24 * 3600_000);
  const [d, m, errors, moderation, active, deactivated, stuck] = await Promise.all([
    getStats(yesterday, today),
    getStats(monthAgo, today),
    db.actionLog.count({ where: { level: "error", resolved: false, createdAt: { gte: yesterday } } }),
    db.product.count({ where: { status: "MODERATION" } }),
    db.product.count({ where: { status: "ACTIVE" } }),
    db.actionLog.count({ where: { action: "sync.status", createdAt: { gte: yesterday }, message: { contains: "→ INACTIVE" } } }),
    findStuck(),
  ]);
  const codInTransit = await db.order.aggregate({
    where: { paymentMethod: "cod", paidAt: null, status: { in: ["PAID", "SUPPLIER_ORDERED", "SHIPPED"] } },
    _count: true,
    _sum: { total: true },
  });

  const balances: string[] = [];
  for (const s of enabledSuppliers()) {
    const b = await s.getBalance?.().catch(() => null);
    if (b) balances.push(`${tgEscape(s.displayName)}: ${b.amount.toFixed(2)} ${b.currency}${b.amount < 50 ? " ⚠️ пополните" : ""}`);
  }

  const line = (label: string, items: string[]) => (items.length ? `\n• ${label}: ${tgEscape(items.slice(0, 15).join(", "))}` : "");
  const stuckText =
    line("оплачены, но не заказаны у поставщика", stuck.paidNotOrdered) +
    line("нет трек-номера слишком долго", stuck.noTracking) +
    line("долго в пути", stuck.longInTransit) +
    line("требуют внимания", stuck.attention);

  const date = yesterday.toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv" });
  return [
    `📊 <b>${tgEscape(env().SHOP_NAME)} — отчёт за ${date}</b>`,
    ``,
    `Заказов оплачено: <b>${d.orders}</b> (не оплачено: ${d.pendingPayment})`,
    `Выручка: <b>${formatUah(d.revenue)}</b>`,
    `Себестоимость: ${formatUah(d.cost)} · комиссия и налог: ${formatUah(d.fees)}${d.returnFees ? ` · отказы (доставка туда-обратно): ${formatUah(d.returnFees)}` : ""}`,
    `Прибыль: <b>${formatUah(d.profit)}</b>${d.revenue ? ` (${Math.round((d.profit / d.revenue) * 100)}%)` : ""}`,
    `Средний чек: ${formatUah(d.avgCheck)}`,
    ``,
    codInTransit._count ? `Наложка в пути: ${codInTransit._count} на ${formatUah(codInTransit._sum.total ?? 0)} (в выручку — после получения)` : "",
    `За 30 дней: ${m.orders} заказов · выручка ${formatUah(m.revenue)} · прибыль ${formatUah(m.profit)}`,
    ``,
    `Товаров в продаже: ${active} · на модерации: ${moderation}${moderation ? " 👀" : ""} · снято за сутки: ${deactivated}`,
    `Ошибок за сутки: ${errors}${errors ? " ❗ см. админку → Журнал" : " ✅"}`,
    balances.length ? `Баланс у поставщиков:\n${balances.join("\n")}` : "",
    stuckText ? `\n⚠️ <b>Проблемные заказы</b>${stuckText}` : "",
    ``,
    `${env().PUBLIC_SITE_URL}/admin`,
  ]
    .filter((x) => x !== "")
    .join("\n");
}

export async function sendDailyReport() {
  const text = await buildDailyReport();
  const ok = await sendTelegram(text);
  return { sent: ok };
}
