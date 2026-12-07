import type { ProductStatus } from "@prisma/client";
import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { evaluateMargin, formatUah } from "@/lib/pricing";
import { getFxRate, pricingRules } from "@/lib/settings";
import { approveProduct, rejectProduct } from "../actions";

export const dynamic = "force-dynamic";
const STATUSES: ProductStatus[] = ["MODERATION", "ACTIVE", "INACTIVE", "REJECTED"];

export default async function Products({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; msg?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const status = STATUSES.includes(sp.status as ProductStatus) ? (sp.status as ProductStatus) : undefined;
  const products = await db.product.findMany({
    where: { ...(status ? { status } : {}), ...(sp.q ? { title: { contains: sp.q, mode: "insensitive" } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { variants: true, category: true },
  });
  const usd = await getFxRate();
  const margin = (p: (typeof products)[number]) => {
    const rate = p.costCurrency === "USD" ? usd : 1;
    const ms = p.variants
      .filter((v) => v.price > 0)
      .map((v) => evaluateMargin(v.price, Math.round((Number(v.cost) + Number(p.shippingCost)) * rate * 100), pricingRules(p.supplier)).marginPercent);
    return ms.length ? `${Math.round(Math.min(...ms))}%` : "—";
  };
  return (
    <>
      <h1>Товары {status && `· ${status}`}</h1>
      {sp.msg && <p className="error">{sp.msg}</p>}
      <div className="chips">
        <a className={`chip ${!status ? "active" : ""}`} href="/admin/products">Все</a>
        {STATUSES.map((s) => <a key={s} className={`chip ${status === s ? "active" : ""}`} href={`/admin/products?status=${s}`}>{s}</a>)}
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th></th><th>Товар</th><th>Причина / заметка</th><th className="num">Цена от</th><th className="num">Маржа</th><th>Доставка</th><th></th></tr></thead>
        <tbody>
          {products.map((p) => {
            const active = p.variants.filter((v) => v.active);
            return (
              <tr key={p.id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <td><img src={p.images[0]} alt="" width={56} height={56} style={{ objectFit: "cover", borderRadius: 8 }} /></td>
                <td style={{ maxWidth: 320 }}>
                  <a href={`/admin/products/${p.id}`}><b>{p.title}</b></a>
                  <div className="small muted">{p.originalTitle}</div>
                  <div className="small muted">{p.supplier} · {p.category?.name ?? "без категории"} · вариантов {active.length}/{p.variants.length}{p.brand ? ` · бренд: ${p.brand}` : ""}</div>
                </td>
                <td className="small" style={{ whiteSpace: "pre-line", maxWidth: 280 }}>{p.moderationNote}</td>
                <td className="num">{formatUah(p.priceFrom)}</td>
                <td className="num">{margin(p)}</td>
                <td className="small">{p.deliveryDaysMin}–{p.deliveryDaysMax} дн.</td>
                <td>
                  {p.status === "MODERATION" && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <form action={approveProduct}><input type="hidden" name="id" value={p.id} /><button className="btn small">✓ Опубликовать</button></form>
                      <form action={rejectProduct}><input type="hidden" name="id" value={p.id} /><button className="btn small danger">✕</button></form>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </>
  );
}
