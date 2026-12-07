import { describe, expect, it } from "vitest";
import { evaluateCandidate, planSync, type ImportFilters } from "@/lib/services/rules";
import type { SupplierProduct } from "@/lib/suppliers/types";

const rules = { markup: 2.2, fixedFeeUah: 49, paymentFeePercent: 2.5, minMarginPercent: 20 };
const filters: ImportFilters = {
  minRating: 4.5, minReviews: 20, maxDeliveryDays: 25, maxCost: 40, processingDays: 3, autoPublish: true, requireRating: true, useRrp: false,
};

function product(over: Partial<SupplierProduct> = {}): SupplierProduct {
  return {
    id: "P1", title: "Organizer", description: "desc", images: ["https://img/1.jpg"], currency: "USD", brand: null,
    rating: 4.8, reviewsCount: 100,
    variants: [{ id: "V1", name: "Grey", cost: 5, stock: 10 }, { id: "V2", name: "Beige", cost: 6, stock: 0 }],
    shipping: { cost: 2, daysMin: 8, daysMax: 15 },
    ...over,
  };
}

describe("автоимпорт: критерии отбора", () => {
  it("публикует подходящий товар, продаёт только варианты в наличии", () => {
    const d = evaluateCandidate(product(), 40, rules, filters);
    expect(d.action).toBe("publish");
    if (d.action !== "skip") expect(d.sellable.map((s) => s.variant.id)).toEqual(["V1"]);
  });

  it("пропускает по рейтингу, отзывам, сроку доставки, наличию", () => {
    expect(evaluateCandidate(product({ rating: 4.0 }), 40, rules, filters).action).toBe("skip");
    expect(evaluateCandidate(product({ reviewsCount: 3 }), 40, rules, filters).action).toBe("skip");
    expect(evaluateCandidate(product({ shipping: { cost: 2, daysMin: 20, daysMax: 30 } }), 40, rules, filters).action).toBe("skip");
    expect(evaluateCandidate(product({ shipping: null }), 40, rules, filters).action).toBe("skip");
    expect(evaluateCandidate(product({ variants: [{ id: "V1", name: "x", cost: 5, stock: 0 }] }), 40, rules, filters).action).toBe("skip");
  });

  it("пропускает при марже ниже минимальной", () => {
    const d = evaluateCandidate(product(), 40, { ...rules, markup: 1.05, fixedFeeUah: 0 }, filters);
    expect(d.action).toBe("skip");
    expect(d.reasons.join()).toMatch(/маржа/);
  });

  it("отправляет на модерацию бренды и товары без рейтинга", () => {
    expect(evaluateCandidate(product({ brand: "Nike" }), 40, rules, filters).action).toBe("moderation");
    expect(evaluateCandidate(product({ rating: null, reviewsCount: null }), 40, rules, filters).action).toBe("moderation");
    expect(evaluateCandidate(product(), 40, rules, { ...filters, autoPublish: false }).action).toBe("moderation");
  });

  it("продаёт по РРЦ поставщика, если включено", () => {
    const p = product({ currency: "UAH", rating: null, reviewsCount: null, variants: [{ id: "V1", name: "x", cost: 300, rrp: 499, stock: 5 }], shipping: { cost: 0, daysMin: 1, daysMax: 3 } });
    const d = evaluateCandidate(p, 1, { ...rules, markup: 1.35, fixedFeeUah: 0 }, { ...filters, requireRating: false, useRrp: true, processingDays: 0 });
    expect(d.action).toBe("publish");
    if (d.action !== "skip") expect(d.sellable[0].price.price).toBe(49_900);
  });
});

describe("синхронизация цен и наличия", () => {
  const current = [
    { id: "a", supplierVariantId: "V1", price: 59_900, stock: 10, active: true, cost: 5 },
    { id: "b", supplierVariantId: "V2", price: 62_900, stock: 0, active: false, cost: 6 },
  ];
  const opts = { maxDeliveryDays: 25, processingDays: 3, useRrp: false };

  it("снимает с продажи товар, удалённый у поставщика", () => {
    const plan = planSync("ACTIVE", current, null, 40, rules, opts);
    expect(plan.productStatus).toBe("INACTIVE");
    expect(plan.variantUpdates.every((v) => !v.active && v.stock === 0)).toBe(true);
  });

  it("пересчитывает цену при изменении закупки и предупреждает о скачке", () => {
    const fresh = product({ variants: [{ id: "V1", name: "Grey", cost: 9, stock: 10 }, { id: "V2", name: "Beige", cost: 6, stock: 5 }] });
    const plan = planSync("ACTIVE", current, fresh, 40, rules, opts);
    const a = plan.variantUpdates.find((v) => v.id === "a")!;
    expect(a.price).toBe(101_900); // (9+2)×40×2.2+49 = 1017 → 1019
    expect(a.active).toBe(true);
    expect(plan.variantUpdates.find((v) => v.id === "b")!.active).toBe(true); // снова в наличии
    expect(plan.warnings.length).toBe(1);
    expect(plan.productStatus).toBeNull();
  });

  it("снимает товар, если нет в наличии ни одного варианта", () => {
    const fresh = product({ variants: [{ id: "V1", name: "Grey", cost: 5, stock: 0 }, { id: "V2", name: "Beige", cost: 6, stock: 0 }] });
    const plan = planSync("ACTIVE", current, fresh, 40, rules, opts);
    expect(plan.productStatus).toBe("INACTIVE");
    expect(plan.note).toMatch(/наличии/);
  });

  it("возвращает в продажу автоматически снятый товар", () => {
    const plan = planSync("INACTIVE", current, product(), 40, rules, opts);
    expect(plan.productStatus).toBe("ACTIVE");
  });

  it("не трогает статус товаров на модерации и отклонённых", () => {
    expect(planSync("MODERATION", current, null, 40, rules, opts).productStatus).toBeNull();
    expect(planSync("REJECTED", current, product(), 40, rules, opts).productStatus).toBeNull();
  });

  it("снимает с продажи, если доставка стала слишком долгой", () => {
    const plan = planSync("ACTIVE", current, product({ shipping: { cost: 2, daysMin: 25, daysMax: 40 } }), 40, rules, opts);
    expect(plan.productStatus).toBe("INACTIVE");
  });
});
