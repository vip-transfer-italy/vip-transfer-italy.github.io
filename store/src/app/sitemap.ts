import type { MetadataRoute } from "next";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { visibleWhere } from "@/lib/catalog-queries";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = env().PUBLIC_SITE_URL;
  const [products, categories] = await Promise.all([
    db.product.findMany({ where: visibleWhere, select: { slug: true, updatedAt: true } }),
    db.category.findMany({ select: { slug: true } }),
  ]);
  return [
    { url: `${base}/`, changeFrequency: "daily", priority: 1 },
    { url: `${base}/catalog`, changeFrequency: "daily", priority: 0.9 },
    ...categories.map((c) => ({ url: `${base}/catalog?category=${c.slug}`, changeFrequency: "daily" as const, priority: 0.8 })),
    ...products.map((p) => ({ url: `${base}/product/${p.slug}`, lastModified: p.updatedAt, changeFrequency: "daily" as const, priority: 0.7 })),
    ...["delivery", "returns", "terms", "privacy", "contacts"].map((s) => ({ url: `${base}/${s}`, changeFrequency: "yearly" as const, priority: 0.3 })),
  ];
}
