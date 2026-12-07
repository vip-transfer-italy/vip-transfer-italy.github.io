import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { evaluateMargin, formatUah } from "@/lib/pricing";
import { pricingRules, rateFor } from "@/lib/settings";
import { approveProduct, rejectProduct, saveProduct, setProductStatus } from "../../actions";

export const dynamic = "force-dynamic";

export default async function ProductEdit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; saved?: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;
  const p = await db.product.findUnique({ where: { id }, include: { variants: true } });
  if (!p) notFound();
  const categories = await db.category.findMany({ orderBy: { sortOrder: "asc" } });
  const rate = await rateFor(p.costCurrency);
  const rules = pricingRules(p.supplier);
  return (
    <>
      <h1>{p.title} <span className="status">{p.status}</span></h1>
      {sp.msg && <p className="error">{sp.msg}</p>}
      {sp.saved && <p className="status">Сохранено</p>}
      {p.moderationNote && <div className="panel" style={{ whiteSpace: "pre-line", borderLeft: "4px solid var(--warn)", marginBottom: 14 }}>{p.moderationNote}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {p.status === "MODERATION" && <>
          <form action={approveProduct}><input type="hidden" name="id" value={p.id} /><button className="btn">✓ Опубликовать</button></form>
          <form action={rejectProduct}><input type="hidden" name="id" value={p.id} /><button className="btn danger">✕ Отклонить</button></form>
        </>}
        <form action={setProductStatus} className="inline-form">
          <input type="hidden" name="id" value={p.id} />
          <select name="status" defaultValue={p.status}>{["ACTIVE", "INACTIVE", "MODERATION", "REJECTED"].map((s) => <option key={s}>{s}</option>)}</select>
          <button className="btn secondary small">Сменить статус</button>
        </form>
        {p.status === "ACTIVE" && <a className="btn secondary small" href={`/product/${p.slug}`} target="_blank">Открыть на сайте</a>}
      </div>
      <div className="layout-2" style={{ paddingTop: 0 }}>
        <form action={saveProduct} className="panel">
          <input type="hidden" name="id" value={p.id} />
          <label>Название</label><input name="title" defaultValue={p.title} required />
          <label>Категория</label>
          <select name="categoryId" defaultValue={p.categoryId ?? ""}><option value="">—</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <label>Характеристики (по одной в строке)</label><textarea name="bullets" rows={5} defaultValue={p.bullets.join("\n")} />
          <label>Описание</label><textarea name="description" rows={10} defaultValue={p.description} required />
          <label>SEO title</label><input name="seoTitle" defaultValue={p.seoTitle ?? ""} />
          <label>SEO description</label><textarea name="seoDescription" rows={2} defaultValue={p.seoDescription ?? ""} />
          <button className="btn" style={{ marginTop: 12 }}>Сохранить</button>
        </form>
        <aside>
          <div className="panel">
            <h2>Варианты и цены</h2>
            <p className="small muted">Цена пересчитывается автоматически при каждой синхронизации. Закупка в {p.costCurrency}, доставка {Number(p.shippingCost)} {p.costCurrency}.</p>
            <div className="table-wrap"><table>
              <thead><tr><th>Вариант</th><th className="num">Закупка</th><th className="num">Цена</th><th className="num">Маржа</th><th className="num">Склад</th></tr></thead>
              <tbody>{p.variants.map((v) => {
                const landed = Math.round((Number(v.cost) + Number(p.shippingCost)) * rate * 100);
                const m = v.price > 0 ? evaluateMargin(v.price, landed, rules) : null;
                return (
                  <tr key={v.id} style={{ opacity: v.active ? 1 : 0.5 }}>
                    <td>{v.name}<div className="small muted">{v.supplierVariantId}</div></td>
                    <td className="num">{Number(v.cost)}</td>
                    <td className="num">{v.price ? formatUah(v.price) : "—"}</td>
                    <td className="num">{m ? `${Math.round(m.marginPercent)}%` : "—"}</td>
                    <td className="num">{v.stock}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          </div>
          <div className="panel" style={{ marginTop: 14 }}>
            <h2>Оригинал поставщика</h2>
            <p className="small"><b>{p.originalTitle}</b></p>
            <p className="small muted" style={{ maxHeight: 240, overflow: "auto" }}>{p.originalDescription.replace(/<[^>]+>/g, " ").slice(0, 3000)}</p>
            <p className="small">Поставщик: {p.supplier} · ID {p.supplierProductId}{p.rating ? ` · рейтинг ${Number(p.rating)} (${p.reviewsCount})` : ""}</p>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {p.images.map((i) => <img key={i} src={i} alt="" width={70} height={70} style={{ objectFit: "cover", borderRadius: 6 }} />)}
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}
