import type { Metadata } from "next";
import { db } from "@/lib/db";
import { listProducts } from "@/lib/catalog-queries";
import { ProductCard } from "@/components/ProductCard";

type SP = Promise<{ category?: string; sort?: string; page?: string; q?: string }>;

export async function generateMetadata({ searchParams }: { searchParams: SP }): Promise<Metadata> {
  const { category, page } = await searchParams;
  const cat = category ? await db.category.findUnique({ where: { slug: category } }) : null;
  const title = cat ? cat.name : "Каталог";
  return {
    title,
    description: cat ? `${cat.name}: практичні товари для дому з доставкою по Україні.` : "Каталог товарів для дому.",
    alternates: { canonical: cat ? `/catalog?category=${cat.slug}` : "/catalog" },
    robots: page && page !== "1" ? { index: false, follow: true } : undefined,
  };
}

export default async function Catalog({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const [categories, res] = await Promise.all([
    db.category.findMany({ orderBy: { sortOrder: "asc" } }),
    listProducts({ category: sp.category, sort: sp.sort, page: Number(sp.page) || 1, q: sp.q?.slice(0, 80) }),
  ]);
  const current = categories.find((c) => c.slug === sp.category);
  const link = (o: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const merged = { category: sp.category, sort: sp.sort, q: sp.q, ...o };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
    return `/catalog${q.size ? `?${q}` : ""}`;
  };
  return (
    <div className="container" style={{ paddingTop: 24 }}>
      <h1>{current?.name ?? "Каталог"}</h1>
      <form action="/catalog" style={{ display: "flex", gap: 8, maxWidth: 520 }}>
        {sp.category && <input type="hidden" name="category" value={sp.category} />}
        <input name="q" defaultValue={sp.q} placeholder="Пошук товарів…" aria-label="Пошук" />
        <button className="btn secondary">Знайти</button>
      </form>
      <div className="chips">
        <a className={`chip ${!sp.category ? "active" : ""}`} href={link({ category: undefined, page: undefined })}>Усі</a>
        {categories.map((c) => (
          <a key={c.id} className={`chip ${sp.category === c.slug ? "active" : ""}`} href={link({ category: c.slug, page: undefined })}>{c.name}</a>
        ))}
      </div>
      <div className="chips small">
        <span className="muted">Сортування:</span>
        <a className={`chip ${!sp.sort ? "active" : ""}`} href={link({ sort: undefined })}>Нові</a>
        <a className={`chip ${sp.sort === "price_asc" ? "active" : ""}`} href={link({ sort: "price_asc" })}>Дешевші</a>
        <a className={`chip ${sp.sort === "price_desc" ? "active" : ""}`} href={link({ sort: "price_desc" })}>Дорожчі</a>
        <a className={`chip ${sp.sort === "fast" ? "active" : ""}`} href={link({ sort: "fast" })}>Швидка доставка</a>
      </div>
      {res.items.length ? (
        <div className="grid">{res.items.map((p, i) => <ProductCard key={p.slug} p={p} priority={i < 4} />)}</div>
      ) : (
        <p className="muted">Нічого не знайдено.</p>
      )}
      {res.pages > 1 && (
        <nav className="pagination">
          {Array.from({ length: res.pages }, (_, i) => i + 1).map((n) => (
            <a key={n} className={`chip ${n === res.page ? "active" : ""}`} href={link({ page: String(n) })}>{n}</a>
          ))}
        </nav>
      )}
    </div>
  );
}
