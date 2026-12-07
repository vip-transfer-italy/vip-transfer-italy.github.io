import { env } from "../env";
import { SupplierError, type SupplierAdapter, type SupplierOrderStatus, type SupplierProduct } from "./types";
import { parseYml } from "./yml";

/**
 * OTD (otd.com.ua) — украинский дроп-поставщик товаров для дома.
 * Документация: https://otd.com.ua/api-docs
 *
 * - Товары: GET /products (страницами по id), цены в UAH: price — наша дроп-цена, rrp — РРЦ.
 * - Заказ: POST /orders, external_id = наш номер заказа (повтор не создаёт дубль).
 *   Наложенный платёж (cod): клиент платит sale_price на почте, разница — наш заработок на балансе OTD.
 *   Предоплата (prepaid): списание с нашего баланса в OTD (для заказов, оплаченных картой на сайте).
 * - Статус и ТТН: GET /orders/ext:<номер>.
 * Лимит API — 120 запросов в минуту.
 */

interface OtdProduct {
  id: number;
  sku: string;
  name: string;
  category?: { id: number; name: string } | null;
  price: number;
  rrp?: number | null;
  currency?: string;
  available: boolean;
  stock?: number | null;
  images?: string[];
  url?: string;
  description?: string | null;
}

interface OtdOrder {
  id: number;
  external_id?: string;
  status: "new" | "accepted" | "shipped" | "delivered" | "returned" | "canceled" | string;
  carrier?: "NP" | "UP" | string;
  ttn?: string | null;
  carrier_status?: string | null;
  items_total?: number | null;
  return_fee?: number | null;
}

const CACHE_MS = 10 * 60 * 1000;
let cache: { at: number; products: Map<string, SupplierProduct> } | null = null;
let descriptions: { at: number; byKey: Map<string, string> } | null = null;

/** Для тестов */
export function resetOtdCache() {
  cache = null;
  descriptions = null;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const e = env();
  if (!e.OTD_API_KEY) throw new SupplierError("OTD_API_KEY не задан в .env (кабинет OTD → Интеграции → API)", false);
  let res: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await fetch(`${e.OTD_API_BASE.replace(/\/$/, "")}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${e.OTD_API_KEY}`, accept: "application/json", "content-type": "application/json", ...init.headers },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      if (attempt === 2) throw new SupplierError(`OTD недоступен: ${(err as Error).message}`, true);
      continue;
    }
    // лимит 120 запросов в минуту — подождать и повторить
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, Number(res!.headers.get("retry-after") ?? 30) * 1000));
      continue;
    }
    break;
  }
  const text = await res!.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: text.slice(0, 300) };
  }
  if (res!.status === 401 || res!.status === 403) throw new SupplierError("OTD: неверный OTD_API_KEY или нет доступа к API", false);
  if (res!.status >= 500 || res!.status === 429) throw new SupplierError(`OTD: HTTP ${res!.status}`, true);
  return { status: res!.status, body: body as T };
}

function categoryFilter(): string[] {
  return env().OTD_CATEGORY_IDS.split(",").map((s) => s.trim()).filter(Boolean);
}

/** Описания товаров есть в XML-выгрузке OTD (в API их может не быть) — подтягиваем, если указан OTD_FEED_URL */
async function loadDescriptions(): Promise<Map<string, string>> {
  const url = env().OTD_FEED_URL;
  if (!url) return new Map();
  if (descriptions && Date.now() - descriptions.at < CACHE_MS * 6) return descriptions.byKey;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { raw } = parseYml(await res.text());
    const byKey = new Map<string, string>();
    for (const o of raw) {
      const d = String(o.description_ua ?? o.description ?? "");
      if (!d) continue;
      byKey.set(String(o["@_id"]), d);
      const code = (o as unknown as { vendorCode?: string }).vendorCode;
      if (code) byKey.set(String(code), d);
    }
    descriptions = { at: Date.now(), byKey };
  } catch {
    // без описаний товар всё равно импортируется: текст напишет ИИ по названию, или вы — при модерации
    descriptions = { at: Date.now(), byKey: descriptions?.byKey ?? new Map() };
  }
  return descriptions.byKey;
}

export function mapOtdProduct(p: OtdProduct, description = ""): SupplierProduct {
  const e = env();
  const stock = p.available ? Math.max(0, Math.floor(p.stock ?? 10)) : 0;
  return {
    id: String(p.id),
    title: p.name.replace(/\s+/g, " ").trim(),
    description: p.description || description,
    images: (p.images ?? []).slice(0, 10),
    currency: "UAH",
    brand: null,
    categoryName: p.category?.name,
    rating: null,
    reviewsCount: null,
    variants: [{ id: p.sku, sku: p.sku, name: "Стандарт", image: p.images?.[0], cost: Number(p.price), rrp: p.rrp ? Number(p.rrp) : undefined, stock }],
    shipping: {
      // доставку оплачивает покупатель на почте (OTD_BUYER_PAYS_SHIPPING=true), иначе её стоимость закладывается в цену
      cost: e.OTD_BUYER_PAYS_SHIPPING ? 0 : e.OTD_SHIPPING_COST_UAH,
      daysMin: e.OTD_DELIVERY_DAYS_MIN,
      daysMax: e.OTD_DELIVERY_DAYS_MAX,
      logisticName: e.OTD_CARRIER === "UP" ? "Укрпошта" : "Нова Пошта",
      paidByBuyer: e.OTD_BUYER_PAYS_SHIPPING,
    },
  };
}

async function loadAll(force = false): Promise<Map<string, SupplierProduct>> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.products;
  const cats = categoryFilter();
  const desc = await loadDescriptions();
  const products = new Map<string, SupplierProduct>();
  let after: number | null = 0;
  for (let page = 0; after !== null && page < 200; page++) {
    // без available=1: для синхронизации нужно видеть и товары «нет в наличии», чтобы снять их с продажи
    type Page = { items?: OtdProduct[]; next_after?: number | null; error?: string };
    const { status, body }: { status: number; body: Page } = await api<Page>(`/products?after=${after}&limit=1000`);
    if (status !== 200 || !Array.isArray(body.items)) throw new SupplierError(`OTD /products: ${body.error ?? `HTTP ${status}`}`, true);
    for (const p of body.items) {
      if (cats.length && !cats.includes(String(p.category?.id ?? ""))) continue;
      if (!(Number(p.price) > 0) || !p.sku) continue;
      products.set(String(p.id), mapOtdProduct(p, desc.get(String(p.id)) ?? desc.get(p.sku) ?? ""));
    }
    after = body.next_after ?? null;
  }
  // защита: пустой ответ — это сбой, а не «все товары пропали»
  if (products.size === 0) throw new SupplierError("OTD вернул пустой каталог — синхронизация пропущена", true);
  cache = { at: Date.now(), products };
  return products;
}

/** "Відділення №5" | "№5" | "5" → "Відділення №5"; поштомат/адрес — как есть */
function branchText(address: string): string {
  const a = address.trim();
  const m = a.match(/^(?:№|N|#)?\s*(\d+)$/i);
  return m ? `Відділення №${m[1]}` : a;
}

export function mapOtdStatus(o: OtdOrder): SupplierOrderStatus {
  const ttn = o.ttn?.trim() || undefined;
  const isUp = o.carrier === "UP";
  const tracking = ttn
    ? {
        trackingNumber: ttn,
        carrier: isUp ? "Укрпошта" : "Нова Пошта",
        trackingUrl: isUp
          ? `https://track.ukrposhta.ua/tracking_UA.html?barcode=${encodeURIComponent(ttn)}`
          : `https://novaposhta.ua/tracking/?cargo_number=${encodeURIComponent(ttn)}`,
      }
    : {};
  const raw = [o.status, o.carrier_status].filter(Boolean).join(": ");
  switch (o.status) {
    case "new":
    case "accepted":
      return { state: ttn ? "shipped" : "processing", ...tracking, raw };
    case "shipped":
      return { state: "shipped", ...tracking, raw };
    case "delivered":
      return { state: "delivered", ...tracking, raw };
    case "returned":
      return { state: "cancelled", ...tracking, raw: `повернення${o.carrier_status ? `: ${o.carrier_status}` : ""}`, returnFee: o.return_fee ?? undefined };
    case "canceled":
      return { state: "cancelled", ...tracking, raw: `скасовано OTD${o.carrier_status ? `: ${o.carrier_status}` : ""}` };
    default:
      return { state: "unknown", ...tracking, raw };
  }
}

export const otdSupplier: SupplierAdapter = {
  id: "otd",
  displayName: "OTD",
  autoOrder: true,

  async search(q) {
    const products = await loadAll();
    const kw = q.keyword?.toLowerCase();
    const list = [...products.values()].filter((p) => p.variants.some((v) => v.stock > 0) && (!kw || p.title.toLowerCase().includes(kw)));
    return list.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((p) => ({ id: p.id, title: `${p.title}${p.categoryName ? ` (${p.categoryName})` : ""}` }));
  },

  async getProduct(id) {
    const products = await loadAll();
    return structuredClone(products.get(id) ?? null);
  },

  async getProductsBulk(ids) {
    const products = await loadAll(true);
    return new Map(ids.map((id) => [id, structuredClone(products.get(id) ?? null)]));
  },

  async createOrder(input) {
    const e = env();
    const cod = input.cashOnDeliveryUah != null && input.cashOnDeliveryUah > 0;
    const a = input.address;
    const body = {
      external_id: input.orderNumber,
      recipient: { name: a.name, phone: a.phone },
      carrier: e.OTD_CARRIER,
      city: [a.city, a.region && !a.city.includes(a.region) ? `(${a.region})` : ""].filter(Boolean).join(" "),
      branch: e.OTD_CARRIER === "UP" ? `${a.name}, ${a.postalCode}, ${a.address}` : branchText(a.address),
      payment: cod ? "cod" : "prepaid",
      items: input.items.map((i) => ({
        sku: i.variantId,
        qty: i.quantity,
        ...(cod ? { sale_price: Math.round((i.unitPriceUah ?? 0) * 100) / 100 } : {}),
      })),
      comment: [input.comment, `Замовлення ${e.SHOP_NAME} ${input.orderNumber}`].filter(Boolean).join(" · "),
    };
    if (cod && body.items.some((i) => !(Number((i as { sale_price?: number }).sale_price) > 0))) {
      throw new SupplierError("OTD: для наложенного платежа нужна цена продажи каждой позиции", false);
    }
    const { status, body: res } = await api<OtdOrder & { error?: string }>("/orders", { method: "POST", body: JSON.stringify(body) });
    if (status === 201 || status === 200) {
      if (!res?.id) throw new SupplierError("OTD: ответ без id заказа", true);
      return { supplierOrderId: String(res.id), cost: res.items_total ?? undefined, currency: "UAH" };
    }
    // 422 — ошибка в данных (нет товара, неверный адрес, мало денег на балансе): повтор не поможет
    if (status === 422 || status === 400 || status === 404) throw new SupplierError(`OTD отклонил заказ: ${res?.error ?? `HTTP ${status}`}`, false);
    throw new SupplierError(`OTD: HTTP ${status} ${res?.error ?? ""}`.trim(), true);
  },

  async getOrderStatus(supplierOrderId) {
    const { status, body } = await api<OtdOrder & { error?: string }>(`/orders/${encodeURIComponent(supplierOrderId)}`);
    if (status !== 200) throw new SupplierError(`OTD статус заказа ${supplierOrderId}: ${body?.error ?? `HTTP ${status}`}`, true);
    return mapOtdStatus(body);
  },
};
