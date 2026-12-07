import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { env } from "./env";
import type { PricingRules } from "./pricing";
import { log, errMessage } from "./logger";

export async function getSetting<T>(key: string): Promise<T | null> {
  const row = await db.setting.findUnique({ where: { key } });
  return (row?.value as T) ?? null;
}

export async function setSetting(key: string, value: unknown) {
  const v = value as Prisma.InputJsonValue;
  await db.setting.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
}

/** Правила цены для конкретного поставщика */
export function pricingRules(supplier: string = "cj"): PricingRules {
  const e = env();
  return {
    markup: supplier === "yml" ? e.YML_MARKUP : supplier === "otd" ? e.OTD_MARKUP : e.PRICE_MARKUP,
    fixedFeeUah: e.PRICE_FIXED_FEE_UAH,
    paymentFeePercent: e.PAYMENT_FEE_PERCENT,
    taxPercent: e.TAX_PERCENT,
    minMarginPercent: e.MIN_MARGIN_PERCENT,
  };
}

interface FxSetting {
  rate: number;     // официальный курс НБУ
  date: string;
  fetchedAt: string;
}

/**
 * Обновляет курс USD→UAH из открытого API НБУ.
 * При сбое оставляет предыдущий и пишет предупреждение.
 */
export async function refreshFxRate(): Promise<number | null> {
  try {
    const res = await fetch(
      "https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=USD&json",
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Array<{ rate: number; exchangedate: string }>;
    const rate = data[0]?.rate;
    if (!(rate > 10 && rate < 200)) throw new Error(`Подозрительный курс: ${rate}`);
    await setSetting("fx.usd_uah", { rate, date: data[0].exchangedate, fetchedAt: new Date().toISOString() } satisfies FxSetting);
    await log.info({ action: "fx.refresh", message: `Курс НБУ USD→UAH: ${rate}` });
    return rate;
  } catch (err) {
    await log.warn({ action: "fx.refresh", message: `Не удалось обновить курс НБУ: ${errMessage(err)}`, alert: true });
    return null;
  }
}

/** Курс для расчёта цен: курс НБУ + буфер на колебания */
export async function getFxRate(): Promise<number> {
  const e = env();
  const saved = await getSetting<FxSetting>("fx.usd_uah");
  const base = saved?.rate ?? e.FX_USD_UAH_FALLBACK;
  return Math.round(base * (1 + e.FX_BUFFER_PERCENT / 100) * 10000) / 10000;
}

/** Курс для валюты закупки: UAH → 1, USD → курс с буфером */
export async function rateFor(currency: string): Promise<number> {
  if (currency === "UAH") return 1;
  if (currency === "USD") return getFxRate();
  throw new Error(`Неподдерживаемая валюта закупки: ${currency}`);
}
