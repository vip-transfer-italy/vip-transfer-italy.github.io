import { describe, expect, it } from "vitest";
import { computePrice, evaluateMargin, roundToNine } from "@/lib/pricing";

const rules = { markup: 2.2, fixedFeeUah: 49, paymentFeePercent: 2.5, minMarginPercent: 20 };

describe("roundToNine", () => {
  it("округляет вверх до ...9 грн", () => {
    expect(roundToNine(14_010)).toBe(14_900);
    expect(roundToNine(14_900)).toBe(14_900);
    expect(roundToNine(15_000)).toBe(15_900);
    expect(roundToNine(100)).toBe(900);
  });
});

describe("computePrice", () => {
  it("считает цену по формуле (закупка+доставка)×курс×наценка+фикс", () => {
    // (5 + 2.5) × 40 = 300 грн себестоимость; 300×2.2 + 49 = 709 → 709
    const r = computePrice({ cost: 5, shipping: 2.5, fxRate: 40 }, rules);
    expect(r.landedCost).toBe(30_000);
    expect(r.price).toBe(70_900);
    expect(r.ok).toBe(true);
    // маржа = (709 − 300 − 2.5%) / 709
    expect(r.marginPercent).toBeCloseTo(((70_900 - 30_000 - 1_773) / 70_900) * 100, 5);
  });

  it("для гривневого поставщика курс = 1", () => {
    const r = computePrice({ cost: 200, shipping: 0, fxRate: 1 }, { ...rules, markup: 1.35, fixedFeeUah: 0 });
    expect(r.price).toBe(27_900); // 200 × 1.35 = 270 → округление до 279
  });

  it("помечает товар как неприбыльный при низкой марже", () => {
    const m = evaluateMargin(10_000, 9_000, rules);
    expect(m.ok).toBe(false);
  });

  it("отвергает некорректные входные данные", () => {
    expect(() => computePrice({ cost: 1, shipping: 0, fxRate: 0 }, rules)).toThrow();
    expect(() => computePrice({ cost: -1, shipping: 0, fxRate: 40 }, rules)).toThrow();
  });
});

describe("налог ФОП", () => {
  it("учитывается в марже вместе с комиссией эквайринга", () => {
    const withTax = evaluateMargin(100_000, 50_000, { ...rules, taxPercent: 5 });
    expect(withTax.paymentFee).toBe(7_500); // 2.5% + 5%
    expect(withTax.marginPercent).toBeCloseTo(42.5);
  });
});
