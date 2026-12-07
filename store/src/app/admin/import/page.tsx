import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getSupplier } from "@/lib/suppliers";
import { manualImport, runJobNow } from "../actions";

export const dynamic = "force-dynamic";

const JOBS: Array<[string, string]> = [
  ["sync", "Синхронизировать цены и наличие"],
  ["import", "Запустить автоимпорт"],
  ["fulfillment", "Обработать оплаченные заказы"],
  ["tracking", "Проверить трек-номера"],
  ["report", "Отправить отчёт в Telegram"],
  ["fx", "Обновить курс НБУ"],
];

export default async function Import({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await requireAdmin();
  const { msg } = await searchParams;
  const e = env();
  const jobs = e.SUPPLIERS.includes("otd") ? [...JOBS, ["starter", "Импортировать стартовый набор OTD (зима)"] as [string, string]] : JOBS;
  const categories = await db.category.findMany({ orderBy: { sortOrder: "asc" } });
  return (
    <>
      <h1>Импорт и задачи</h1>
      {msg && <div className="panel" style={{ marginBottom: 14 }}>{msg}</div>}
      <div className="layout-2" style={{ paddingTop: 0 }}>
        <form action={manualImport} className="panel">
          <h2>Ручной импорт товара</h2>
          <p className="small muted">Товар проходит те же проверки (маржа, наличие, срок доставки), текст переписывается автоматически.</p>
          <label>Поставщик</label>
          <select name="supplier">{e.SUPPLIERS.map((s) => <option key={s} value={s}>{getSupplier(s).displayName}</option>)}</select>
          <label>ID или ссылки на товары — можно несколько, каждый с новой строки</label>
          <textarea name="ref" required rows={4} placeholder={"https://otd.com.ua/product/2842957\n2843139\nили g123 для группы в YML"} />
          <label>Категория</label>
          <select name="categoryId"><option value="">—</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <button className="btn" style={{ marginTop: 12 }}>Импортировать</button>
        </form>
        <div className="panel">
          <h2>Запустить сейчас</h2>
          <p className="small muted">Всё это работает автоматически по расписанию. Кнопки — для ручного запуска.</p>
          {jobs.map(([job, label]) => (
            <form key={job} action={runJobNow} style={{ marginBottom: 8 }}>
              <input type="hidden" name="job" value={job} />
              <button className="btn secondary block">{label}</button>
            </form>
          ))}
          <h2 style={{ marginTop: 18 }}>Фиды для рекламы</h2>
          <p className="small">Google Merchant / Meta: <code>{e.PUBLIC_SITE_URL}/feeds/google.xml{e.FEED_KEY ? "?key=…" : ""}</code></p>
          <p className="small">Prom / Rozetka / Hotline: <code>{e.PUBLIC_SITE_URL}/feeds/yml.xml{e.FEED_KEY ? "?key=…" : ""}</code></p>
        </div>
      </div>
    </>
  );
}
