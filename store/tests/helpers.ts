import { db } from "@/lib/db";
import { hmacMd5 } from "@/lib/payments/wayforpay";
import type { WfpCallback } from "@/lib/payments/wayforpay";
import { importProduct } from "@/lib/services/catalog";

/** Импорт товара mock-поставщика (проходит весь реальный конвейер импорта) */
export async function importMock(id = "MOCK-2") {
  const r = await importProduct("mock", id, { manual: true });
  if (r.status !== "created") throw new Error(`import failed: ${JSON.stringify(r)}`);
  // без ANTHROPIC_API_KEY товар уходит на модерацию — одобряем как владелец
  await db.product.update({ where: { id: r.productId }, data: { status: "ACTIVE" } });
  return db.product.findUniqueOrThrow({ where: { id: r.productId }, include: { variants: { orderBy: { supplierVariantId: "asc" } } } });
}

export function checkout(variantId: string, quantity = 1) {
  return {
    items: [{ variantId, quantity }],
    customerName: "Олена Коваленко",
    email: "olena@example.com",
    phone: "+380671234567",
    region: "Київська",
    city: "Київ",
    address: "вул. Хрещатик, 1, кв. 2",
    postalCode: "01001",
    acceptTerms: true as const,
  };
}

export function paymentCallback(orderReference: string, amount: number | string, over: Partial<WfpCallback> = {}): WfpCallback {
  const cb = {
    merchantAccount: process.env.WAYFORPAY_MERCHANT_ACCOUNT!,
    orderReference,
    amount,
    currency: "UAH",
    authCode: "123456",
    cardPan: "41****1111",
    transactionStatus: "Approved",
    reasonCode: 1100,
    ...over,
  };
  const s = [cb.merchantAccount, cb.orderReference, cb.amount, cb.currency, cb.authCode, cb.cardPan, cb.transactionStatus, cb.reasonCode].join(";");
  return { ...cb, merchantSignature: hmacMd5(s, process.env.WAYFORPAY_SECRET_KEY!) } as WfpCallback;
}
