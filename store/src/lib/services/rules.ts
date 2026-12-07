/**
 * Чистые функции принятия решений (без БД и сети) — их легко тестировать.
 */
import { computePrice, evaluateMargin, type PriceResult, type PricingRules } from "../pricing";
import type { SupplierProduct, SupplierVariant } from "../suppliers/types";

export interface ImportFilters {
  minRating: number;
  minReviews: number;
  maxDeliveryDays: number; // включая дни обработки
  maxCost: number;         // в валюте поставщика (для USD)
  processingDays: number;
  autoPublish: boolean;
  /** требовать рейтинг/отзывы (для CJ — да; у местных поставщиков их нет) */
  requireRating: boolean;
  useRrp: boolean;
}

export function priceVariant(
  v: Pick<SupplierVariant, "cost" | "rrp">,
  shippingCost: number,
  fxRate: number,
  rules: PricingRules,
  useRrp: boolean,
): PriceResult {
  const base = computePrice({ cost: v.cost, shipping: shippingCost, fxRate }, rules);
  if (useRrp && v.rrp && v.rrp > 0) {
    // Продаём по РРЦ поставщика, но проверяем маржу по нашим правилам
    const price = Math.round(v.rrp * fxRate * 100);
    return { price, landedCost: base.landedCost, ...evaluateMargin(price, base.landedCost, rules) };
  }
  return base;
}

export type ImportDecision =
  | { action: "skip"; reasons: string[] }
  | { action: "moderation" | "publish"; reasons: string[]; sellable: Array<{ variant: SupplierVariant; price: PriceResult }> };

export function evaluateCandidate(p: SupplierProduct, fxRate: number, rules: PricingRules, f: ImportFilters): ImportDecision {
  const skip: string[] = [];
  const review: string[] = [];

  if (!p.shipping) skip.push("нет доставки в Украину");
  else if (p.shipping.daysMax + f.processingDays > f.maxDeliveryDays)
    skip.push(`срок доставки ${p.shipping.daysMax + f.processingDays} дн. > ${f.maxDeliveryDays}`);

  if (!p.images.length) skip.push("нет фото");
  if (!p.title.trim()) skip.push("нет названия");

  if (p.rating != null && p.rating < f.minRating) skip.push(`рейтинг ${p.rating} < ${f.minRating}`);
  if (p.reviewsCount != null && p.reviewsCount < f.minReviews) skip.push(`отзывов ${p.reviewsCount} < ${f.minReviews}`);
  if (f.requireRating && (p.rating == null || p.reviewsCount == null)) review.push("рейтинг/отзывы неизвестны");

  const inStock = p.variants.filter((v) => v.stock > 0);
  if (!inStock.length) skip.push("нет в наличии");

  const cheapest = Math.min(...p.variants.map((v) => v.cost));
  if (p.currency === "USD" && cheapest > f.maxCost) skip.push(`закупка $${cheapest} > $${f.maxCost}`);

  const shippingCost = p.shipping?.cost ?? 0;
  const sellable = inStock
    .map((variant) => ({ variant, price: priceVariant(variant, shippingCost, fxRate, rules, f.useRrp) }))
    .filter((x) => x.price.ok);
  if (inStock.length && !sellable.length) skip.push(`маржа ниже ${rules.minMarginPercent}%`);

  if (skip.length) return { action: "skip", reasons: skip };

  if (p.brand) review.push(`бренд «${p.brand}» — проверьте, что это не подделка и есть право продажи`);
  if (!f.autoPublish) review.push("новый товар (ручная модерация включена)");

  return { action: review.length ? "moderation" : "publish", reasons: review, sellable };
}

export interface CurrentVariant {
  id: string;
  supplierVariantId: string;
  price: number;
  stock: number;
  active: boolean;
  cost: number;
}

export interface SyncPlan {
  productStatus: "ACTIVE" | "INACTIVE" | null; // null — не менять
  note: string | null;
  variantUpdates: Array<{ id: string; cost: number; price: number; stock: number; active: boolean }>;
  warnings: string[];
  shipping: { cost: number; daysMin: number; daysMax: number; logisticName?: string; paidByBuyer?: boolean } | null;
}

/**
 * Решение о синхронизации одного товара.
 * status: текущий статус товара. MODERATION/REJECTED не трогаем (только обновляем данные).
 */
export function planSync(
  status: "MODERATION" | "ACTIVE" | "INACTIVE" | "REJECTED",
  current: CurrentVariant[],
  fresh: SupplierProduct | null,
  fxRate: number,
  rules: PricingRules,
  opts: { maxDeliveryDays: number; processingDays: number; useRrp: boolean; priceJumpWarnPercent?: number },
): SyncPlan {
  const touchStatus = status === "ACTIVE" || status === "INACTIVE";
  if (!fresh) {
    return {
      productStatus: touchStatus ? "INACTIVE" : null,
      note: "Товар удалён у поставщика",
      variantUpdates: current.map((v) => ({ ...v, stock: 0, active: false })),
      warnings: [],
      shipping: null,
    };
  }
  const warnings: string[] = [];
  const jump = opts.priceJumpWarnPercent ?? 30;
  const shippingOk = fresh.shipping && fresh.shipping.daysMax + opts.processingDays <= opts.maxDeliveryDays;
  const shippingCost = fresh.shipping?.cost ?? 0;
  const byId = new Map(fresh.variants.map((v) => [v.id, v]));

  const variantUpdates = current.map((cv) => {
    const fv = byId.get(cv.supplierVariantId);
    if (!fv) return { id: cv.id, cost: cv.cost, price: cv.price, stock: 0, active: false };
    const pr = priceVariant(fv, shippingCost, fxRate, rules, opts.useRrp);
    if (cv.price > 0 && Math.abs(pr.price - cv.price) / cv.price * 100 > jump) {
      warnings.push(`цена варианта ${cv.supplierVariantId} изменилась ${(cv.price / 100).toFixed(0)} → ${(pr.price / 100).toFixed(0)} грн`);
    }
    return { id: cv.id, cost: fv.cost, price: pr.price, stock: fv.stock, active: fv.stock > 0 && pr.ok && !!shippingOk };
  });

  const anyActive = variantUpdates.some((v) => v.active);
  let productStatus: SyncPlan["productStatus"] = null;
  let note: string | null = null;
  if (touchStatus) {
    if (!anyActive) {
      productStatus = "INACTIVE";
      note = !shippingOk
        ? "Доставка недоступна или слишком долгая"
        : variantUpdates.every((v) => v.stock === 0)
          ? "Нет в наличии у поставщика"
          : `Маржа ниже ${rules.minMarginPercent}% после изменения цены поставщика`;
    } else if (status === "INACTIVE") {
      productStatus = "ACTIVE";
      note = null;
    }
  }
  return {
    productStatus,
    note,
    variantUpdates,
    warnings,
    shipping: fresh.shipping
      ? { cost: fresh.shipping.cost, daysMin: fresh.shipping.daysMin, daysMax: fresh.shipping.daysMax, logisticName: fresh.shipping.logisticName, paidByBuyer: fresh.shipping.paidByBuyer }
      : null,
  };
}
