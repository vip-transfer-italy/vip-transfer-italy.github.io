import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";

const Body = z.object({ variantIds: z.array(z.string().max(40)).max(30) });

/** Актуальные данные по позициям корзины (цены — только с сервера) */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const vs = await db.variant.findMany({
    where: { id: { in: parsed.data.variantIds } },
    include: { product: { select: { title: true, slug: true, images: true, status: true, deliveryDaysMin: true, deliveryDaysMax: true, supplier: true, shippingPaidByBuyer: true } } },
  });
  return NextResponse.json({
    items: vs.map((v) => ({
      variantId: v.id,
      title: v.product.title,
      slug: v.product.slug,
      variantName: v.name,
      image: v.image ?? v.product.images[0],
      price: v.price,
      stock: v.stock,
      available: v.active && v.stock > 0 && v.product.status === "ACTIVE" && v.price > 0,
      deliveryDaysMin: v.product.deliveryDaysMin,
      deliveryDaysMax: v.product.deliveryDaysMax,
      international: v.product.supplier === "cj",
      shippingPaidByBuyer: v.product.shippingPaidByBuyer,
    })),
  });
}
