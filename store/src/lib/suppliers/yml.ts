import { XMLParser } from "fast-xml-parser";
import { env } from "../env";
import { sendEmail } from "../notify/email";
import { trackNovaPoshta } from "../novaposhta";
import { SupplierError, type SupplierAdapter, type SupplierProduct, type SupplierVariant } from "./types";

/**
 * Местный поставщик с фидом в формате YML/XML (Prom.ua / Rozetka).
 * Товар у поставщика на складе в Украине → доставка Новой Почтой за 1–4 дня.
 *
 * Автозаказ: большинство украинских дроп-поставщиков принимают заказы по email
 * или через личный кабинет. Мы автоматически отправляем поставщику письмо с заказом,
 * а трек-номер (ТТН) вы вводите в админке одной кнопкой (или поставщик присылает — см. DEPLOY.md).
 * Дальше Нова Пошта отслеживается автоматически.
 * Если у вашего поставщика есть API заказов — реализуйте createOrder здесь.
 */

interface RawOffer {
  "@_id": string;
  "@_available"?: string;
  "@_group_id"?: string;
  name?: string;
  name_ua?: string;
  model?: string;
  vendor?: string;
  description?: string;
  description_ua?: string;
  price?: string | number;
  price_drop?: string | number;
  price_opt?: string | number;
  priceopt?: string | number;
  drop_price?: string | number;
  price_rrc?: string | number;
  rrc?: string | number;
  currencyId?: string;
  categoryId?: string | number;
  picture?: string[];
  stock_quantity?: string | number;
  quantity_in_stock?: string | number;
  param?: Array<{ "@_name": string; "#text"?: string | number }>;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  isArray: (name) => ["offer", "picture", "param", "category"].includes(name),
  parseTagValue: false,
});

let cache: { at: number; products: Map<string, SupplierProduct>; raw: RawOffer[] } | null = null;
const CACHE_MS = 10 * 60 * 1000;

const num = (v: unknown) => {
  const n = Number(String(v ?? "").replace(",", ".").replace(/\s/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const NO_BRAND = /^(без бренд[ау]?|no ?name|noname|китай|china|ноунейм|-|n\/a)$/i;

function variantName(o: RawOffer): string {
  const interesting = (o.param ?? []).filter((p) => /колір|цвет|color|розмір|размер|size|об'?єм|объем/i.test(p["@_name"]));
  if (interesting.length) return interesting.map((p) => String(p["#text"] ?? "").trim()).filter(Boolean).join(" / ");
  return "Стандарт";
}

export function parseYml(xml: string, categoryFilter: string[] = []): { products: Map<string, SupplierProduct>; raw: RawOffer[] } {
  const doc = parser.parse(xml);
  const offers: RawOffer[] = doc?.yml_catalog?.shop?.offers?.offer ?? [];
  const e = env();
  const groups = new Map<string, RawOffer[]>();
  for (const o of offers) {
    if (categoryFilter.length && !categoryFilter.includes(String(o.categoryId ?? ""))) continue;
    const key = o["@_group_id"] ? `g${o["@_group_id"]}` : String(o["@_id"]);
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const products = new Map<string, SupplierProduct>();
  for (const [id, group] of groups) {
    const first = group[0];
    const currency = (first.currencyId ?? "UAH").toUpperCase() === "USD" ? "USD" : "UAH";
    const variants: SupplierVariant[] = group.flatMap((o) => {
      const drop = num(o.price_drop) ?? num(o.price_opt) ?? num(o.priceopt) ?? num(o.drop_price);
      const rrcExplicit = num(o.price_rrc) ?? num(o.rrc);
      const cost = drop ?? num(o.price);
      if (!cost) return [];
      // если дроп-цена указана отдельно, то <price> — это РРЦ
      const rrp = rrcExplicit ?? (drop ? num(o.price) : undefined);
      const available = o["@_available"] !== "false";
      const qty = num(o.stock_quantity) ?? num(o.quantity_in_stock);
      return [{
        id: String(o["@_id"]),
        name: group.length > 1 ? variantName(o) : "Стандарт",
        image: o.picture?.[0],
        cost,
        rrp,
        stock: available ? Math.floor(qty ?? 10) : 0,
      }];
    });
    if (!variants.length) continue;
    const brand = first.vendor?.trim();
    products.set(id, {
      id,
      title: String(first.name_ua ?? first.name ?? first.model ?? "").replace(/\s+/g, " ").trim(),
      description: String(first.description_ua ?? first.description ?? ""),
      images: [...new Set(group.flatMap((o) => o.picture ?? []))].slice(0, 10),
      currency,
      brand: brand && !NO_BRAND.test(brand) ? brand : null,
      rating: null,
      reviewsCount: null,
      variants,
      shipping: {
        cost: e.YML_SHIPPING_COST_UAH,
        daysMin: e.YML_DELIVERY_DAYS_MIN,
        daysMax: e.YML_DELIVERY_DAYS_MAX,
        logisticName: "Нова Пошта",
      },
    });
  }
  return { products, raw: offers };
}

async function loadFeed(force = false) {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache;
  const e = env();
  if (!e.YML_FEED_URL) throw new SupplierError("YML_FEED_URL не задан в .env", false);
  let res: Response;
  try {
    res = await fetch(e.YML_FEED_URL, { signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    throw new SupplierError(`Фид поставщика недоступен: ${(err as Error).message}`, true);
  }
  if (!res.ok) throw new SupplierError(`Фид поставщика: HTTP ${res.status}`, true);
  const xml = await res.text();
  const cats = e.YML_CATEGORY_IDS.split(",").map((s) => s.trim()).filter(Boolean);
  const parsed = parseYml(xml, cats);
  // Защита от «пустого» фида: если поставщик отдал пустой/битый файл,
  // не снимаем весь каталог с продажи — это ошибка, а не отсутствие товаров.
  if (parsed.products.size === 0) throw new SupplierError("Фид поставщика пуст или повреждён", true);
  cache = { at: Date.now(), ...parsed };
  return cache;
}

function orderEmail(input: Parameters<SupplierAdapter["createOrder"]>[0]): string {
  const a = input.address;
  const lines = input.items.map((i) => `• Артикул ${i.variantId} — ${i.title} (${i.variantName}) × ${i.quantity}`);
  return [
    `Новий дроп-заказ № ${input.orderNumber}`,
    "",
    "Товари:",
    ...lines,
    "",
    "Отримувач:",
    `${a.name}, тел. ${a.phone}`,
    `${a.region}, ${a.city}`,
    `${a.address}${a.postalCode ? `, індекс ${a.postalCode}` : ""}`,
    "",
    input.cashOnDeliveryUah
      ? `Оплата: НАКЛАДЕНИЙ ПЛАТІЖ на суму ${input.cashOnDeliveryUah} грн (покупець платить при отриманні).`
      : "Оплата: замовлення ОПЛАЧЕНЕ покупцем (не накладений платіж).",
    input.comment ? `Коментар клієнта: ${input.comment}` : "",
    "",
    `Будь ласка, надішліть ТТН у відповідь на цей лист із номером ${input.orderNumber} у темі.`,
  ].join("\n");
}

export const ymlSupplier: SupplierAdapter = {
  id: "yml",
  get displayName() {
    return env().YML_SUPPLIER_NAME;
  },
  autoOrder: true,

  async search(q) {
    const { products } = await loadFeed();
    const kw = q.keyword?.toLowerCase();
    const list = [...products.values()].filter((p) => !kw || p.title.toLowerCase().includes(kw));
    return list.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((p) => ({ id: p.id, title: p.title }));
  },

  async getProduct(id) {
    const { products } = await loadFeed();
    return structuredClone(products.get(id) ?? null);
  },

  async getProductsBulk(ids) {
    const { products } = await loadFeed(true);
    return new Map(ids.map((id) => [id, structuredClone(products.get(id) ?? null)]));
  },

  async createOrder(input) {
    const e = env();
    if (!e.YML_ORDER_EMAIL) throw new SupplierError("YML_ORDER_EMAIL не задан — некуда отправить заказ поставщику", false);
    const ok = await sendEmail({
      to: e.YML_ORDER_EMAIL,
      subject: `Заказ ${input.orderNumber} — ${e.SHOP_NAME}`,
      text: orderEmail(input),
      replyTo: e.SELLER_EMAIL,
    });
    if (!ok) throw new SupplierError("Не удалось отправить заказ поставщику по email (SMTP)", true);
    return { supplierOrderId: `EMAIL-${input.orderNumber}` };
  },

  async getOrderStatus(_id, trackingNumber) {
    if (!trackingNumber) return { state: "processing" };
    const np = await trackNovaPoshta(trackingNumber);
    return {
      state: np.state,
      trackingNumber,
      carrier: "Нова Пошта",
      trackingUrl: `https://novaposhta.ua/tracking/?cargo_number=${encodeURIComponent(trackingNumber)}`,
      raw: np.raw,
    };
  },
};
