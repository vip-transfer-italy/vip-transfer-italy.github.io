import { formatUah } from "@/lib/pricing";

export interface CardProduct {
  slug: string;
  title: string;
  images: string[];
  priceFrom: number;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  variantsCount?: number;
}

export function ProductCard({ p, priority = false }: { p: CardProduct; priority?: boolean }) {
  return (
    <a href={`/product/${p.slug}`} className="card">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={p.images[0]} alt={p.title} width={400} height={400} loading={priority ? "eager" : "lazy"} decoding="async" />
      <div className="card-body">
        <div className="card-title">{p.title}</div>
        <div className="small muted">Доставка {p.deliveryDaysMin}–{p.deliveryDaysMax} дн.</div>
        <div className="price">
          {p.variantsCount && p.variantsCount > 1 ? "від " : ""}
          {formatUah(p.priceFrom)}
        </div>
      </div>
    </a>
  );
}
