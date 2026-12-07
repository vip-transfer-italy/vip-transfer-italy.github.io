import type { Prisma } from "@prisma/client";
import { db } from "./db";

export const PAGE_SIZE = 24;

export const cardSelect = {
  slug: true,
  title: true,
  images: true,
  priceFrom: true,
  deliveryDaysMin: true,
  deliveryDaysMax: true,
  _count: { select: { variants: { where: { active: true } } } },
} satisfies Prisma.ProductSelect;

export function toCard<T extends { _count: { variants: number } }>(p: T) {
  return { ...p, variantsCount: p._count.variants };
}

/** На витрине — только активные товары, у которых есть хотя бы один продаваемый вариант */
export const visibleWhere: Prisma.ProductWhereInput = {
  status: "ACTIVE",
  variants: { some: { active: true, stock: { gt: 0 } } },
};

export async function listProducts(opts: { category?: string; sort?: string; page?: number; q?: string }) {
  const where: Prisma.ProductWhereInput = { ...visibleWhere };
  if (opts.category) where.category = { slug: opts.category };
  if (opts.q) where.title = { contains: opts.q, mode: "insensitive" };
  const orderBy: Prisma.ProductOrderByWithRelationInput =
    opts.sort === "price_asc" ? { priceFrom: "asc" } : opts.sort === "price_desc" ? { priceFrom: "desc" } : opts.sort === "fast" ? { deliveryDaysMax: "asc" } : { createdAt: "desc" };
  const page = Math.max(1, opts.page ?? 1);
  const [items, total] = await Promise.all([
    db.product.findMany({ where, orderBy, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: cardSelect }),
    db.product.count({ where }),
  ]);
  return { items: items.map(toCard), total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}
