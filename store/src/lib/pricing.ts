/**
 * Ценообразование. Все суммы в гривнах храним в копейках (целые числа),
 * чтобы не было ошибок округления float.
 *
 * Формула:
 *   себестоимость (грн) = (закупка + доставка) × курс (для UAH-поставщиков курс = 1)
 *   сырая цена          = себестоимость × наценка + фикс. надбавка
 *   розничная цена      = сырая цена, округлённая ВВЕРХ до ...9 грн
 *   маржа               = (цена − себестоимость − комиссия эквайринга − налог) / цена
 * Товар продаётся только если маржа ≥ минимальной.
 */
export interface PricingRules {
  markup: number;            // например 2.2
  fixedFeeUah: number;       // например 49
  paymentFeePercent: number; // например 2.5
  /** Налог с оборота (ФОП 3 группа — 5%) */
  taxPercent?: number;
  minMarginPercent: number;  // например 30
}

export interface PriceInput {
  cost: number;          // закупка в валюте поставщика
  shipping: number;      // доставка в валюте поставщика
  fxRate: number;        // UAH за единицу валюты (1 для UAH)
}

export interface PriceResult {
  price: number;        // копейки
  landedCost: number;   // копейки
  paymentFee: number;   // копейки: комиссия эквайринга + налог
  profit: number;       // копейки
  marginPercent: number;
  ok: boolean;          // маржа не ниже минимальной
}

export function toKop(uah: number): number {
  return Math.round(uah * 100);
}

export function formatUah(kop: number): string {
  const uah = kop / 100;
  return (
    new Intl.NumberFormat("uk-UA", {
      minimumFractionDigits: Number.isInteger(uah) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(uah) + " ₴"
  );
}

/** Округление вверх до цены вида ...9 грн (149, 259, 1 009). */
export function roundToNine(kop: number): number {
  const uah = Math.ceil(kop / 100);
  const rounded = Math.ceil((uah + 1) / 10) * 10 - 1;
  return rounded * 100;
}

export function evaluateMargin(price: number, landedCost: number, rules: PricingRules) {
  const paymentFee = Math.round((price * (rules.paymentFeePercent + (rules.taxPercent ?? 0))) / 100);
  const profit = price - landedCost - paymentFee;
  const marginPercent = price > 0 ? (profit / price) * 100 : -100;
  return { paymentFee, profit, marginPercent, ok: marginPercent >= rules.minMarginPercent };
}

export function computePrice(input: PriceInput, rules: PricingRules): PriceResult {
  if (!(input.fxRate > 0)) throw new Error("Некорректный курс валют");
  if (input.cost < 0 || input.shipping < 0) throw new Error("Отрицательная себестоимость");
  const landedCost = toKop((input.cost + input.shipping) * input.fxRate);
  const raw = landedCost * rules.markup + toKop(rules.fixedFeeUah);
  const price = roundToNine(raw);
  const m = evaluateMargin(price, landedCost, rules);
  return { price, landedCost, ...m };
}
