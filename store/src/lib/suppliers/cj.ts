import { env } from "../env";
import { getSetting, setSetting } from "../settings";
import {
  SupplierError,
  parseDays,
  type SupplierAdapter,
  type SupplierOrderStatus,
  type SupplierProduct,
} from "./types";

/**
 * Адаптер CJ Dropshipping API v2.
 *
 * ВАЖНО: пути и имена полей написаны по документации CJ API 2.0
 * (https://developers.cjdropshipping.com). Перед запуском в production
 * сверьте их с актуальной документацией — CJ периодически меняет API.
 * Все обращения к CJ собраны только в этом файле.
 */

interface CjResponse<T> {
  code: number;
  result: boolean;
  message: string;
  data: T;
}

const MIN_INTERVAL_MS = 1100; // CJ ограничивает частоту запросов (~1 запрос/сек)
let lastCall = 0;

async function throttle() {
  const wait = lastCall + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
}

interface TokenSetting {
  token: string;
  expiresAt: string;
}

async function getToken(force = false): Promise<string> {
  const e = env();
  if (!e.CJ_API_KEY) throw new SupplierError("CJ_API_KEY не задан в .env", false);
  if (!force) {
    const saved = await getSetting<TokenSetting>("cj.token");
    if (saved && new Date(saved.expiresAt).getTime() - Date.now() > 60 * 60 * 1000) return saved.token;
  }
  await throttle();
  const res = await fetch(`${e.CJ_API_BASE}/authentication/getAccessToken`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ apiKey: e.CJ_API_KEY }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json()) as CjResponse<{ accessToken: string; accessTokenExpiryDate: string }>;
  if (!body.result || !body.data?.accessToken) throw new SupplierError(`CJ auth: ${body.message}`, false);
  await setSetting("cj.token", { token: body.data.accessToken, expiresAt: body.data.accessTokenExpiryDate } satisfies TokenSetting);
  return body.data.accessToken;
}

async function cj<T>(method: "GET" | "POST", path: string, params?: Record<string, unknown>, retried = false): Promise<T> {
  const e = env();
  const token = await getToken();
  let url = `${e.CJ_API_BASE}/${path}`;
  const init: RequestInit = {
    method,
    headers: { "CJ-Access-Token": token, "content-type": "application/json" },
    signal: AbortSignal.timeout(30_000),
  };
  if (method === "GET" && params) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    url += `?${qs}`;
  } else if (params) {
    init.body = JSON.stringify(params);
  }
  await throttle();
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new SupplierError(`CJ ${path}: сеть недоступна (${(err as Error).message})`, true);
  }
  if (res.status === 401 && !retried) {
    await getToken(true);
    return cj<T>(method, path, params, true);
  }
  if (res.status === 429 || res.status >= 500) throw new SupplierError(`CJ ${path}: HTTP ${res.status}`, true);
  const body = (await res.json()) as CjResponse<T>;
  if (!body.result) throw new SupplierError(`CJ ${path}: ${body.message} (code ${body.code})`, body.code >= 500);
  return body.data;
}

interface CjVariant {
  vid: string;
  variantNameEn?: string;
  variantKey?: string;
  variantSku?: string;
  variantImage?: string;
  variantSellPrice: number | string;
}

interface CjProductDetail {
  pid: string;
  productNameEn: string;
  description?: string;
  productImage?: string;
  productImageSet?: string[];
  categoryName?: string;
  variants?: CjVariant[];
}

async function variantStock(vid: string): Promise<number> {
  try {
    const data = await cj<Array<{ storageNum?: number; totalInventoryNum?: number }>>("GET", "product/stock/queryByVid", { vid });
    return (data ?? []).reduce((s, w) => s + Number(w.totalInventoryNum ?? w.storageNum ?? 0), 0);
  } catch {
    return 0; // неизвестно — считаем, что нет (безопаснее, чем продать отсутствующее)
  }
}

async function cheapestShipping(vid: string): Promise<SupplierProduct["shipping"]> {
  const e = env();
  try {
    const data = await cj<Array<{ logisticName: string; logisticPrice: number | string; logisticAging: string }>>(
      "POST",
      "logistic/freightCalculate",
      { startCountryCode: e.CJ_FROM_COUNTRY, endCountryCode: e.SHIP_TO_COUNTRY, products: [{ quantity: 1, vid }] },
    );
    const options = (data ?? [])
      .map((o) => ({ name: o.logisticName, cost: Number(o.logisticPrice), days: parseDays(o.logisticAging) }))
      .filter((o) => o.days && Number.isFinite(o.cost))
      // предпочитаем укладывающиеся в лимит срока, среди них — самый дешёвый
      .sort((a, b) => {
        const fitA = a.days![1] <= e.IMPORT_MAX_DELIVERY_DAYS ? 0 : 1;
        const fitB = b.days![1] <= e.IMPORT_MAX_DELIVERY_DAYS ? 0 : 1;
        return fitA - fitB || a.cost - b.cost;
      });
    const best = options[0];
    if (!best) return null;
    return { cost: best.cost, daysMin: best.days![0], daysMax: best.days![1], logisticName: best.name };
  } catch (err) {
    if (err instanceof SupplierError && !err.retryable) return null;
    throw err;
  }
}

async function reviews(pid: string): Promise<{ rating: number | null; count: number | null }> {
  try {
    const data = await cj<{ total?: number | string; list?: Array<{ score?: number | string }> }>("GET", "product/productComments", {
      pid,
      pageNum: 1,
      pageSize: 50,
    });
    const list = data?.list ?? [];
    const count = Number(data?.total ?? list.length);
    if (!list.length) return { rating: null, count };
    const avg = list.reduce((s, c) => s + Number(c.score ?? 0), 0) / list.length;
    return { rating: Math.round(avg * 100) / 100, count };
  } catch {
    return { rating: null, count: null }; // неизвестно → товар уйдёт на модерацию
  }
}

function mapCjStatus(s: string | undefined): SupplierOrderStatus["state"] {
  const v = (s ?? "").toUpperCase();
  if (["CANCELLED", "CANCEL", "CLOSED"].includes(v)) return "cancelled";
  if (v === "DELIVERED" || v === "COMPLETED") return "delivered";
  if (v === "SHIPPED") return "shipped";
  if (!v) return "unknown";
  return "processing";
}

export const cjSupplier: SupplierAdapter = {
  id: "cj",
  displayName: "CJ Dropshipping",
  autoOrder: true,

  async search(q) {
    const data = await cj<{ list?: Array<{ pid: string; productNameEn: string }> }>("GET", "product/list", {
      pageNum: q.page,
      pageSize: q.pageSize,
      productNameEn: q.keyword,
      categoryId: q.categoryId,
    });
    return (data?.list ?? []).map((p) => ({ id: p.pid, title: p.productNameEn }));
  },

  async getProduct(id) {
    let d: CjProductDetail | null;
    try {
      d = await cj<CjProductDetail | null>("GET", "product/query", { pid: id });
    } catch (err) {
      // товар удалён / не найден — не ретраим, считаем отсутствующим
      if (err instanceof SupplierError && !err.retryable) return null;
      throw err;
    }
    if (!d?.pid) return null;
    const variants = [];
    for (const v of d.variants ?? []) {
      variants.push({
        id: v.vid,
        name: v.variantKey || v.variantNameEn || "Стандарт",
        sku: v.variantSku,
        image: v.variantImage,
        cost: Number(v.variantSellPrice),
        stock: await variantStock(v.vid),
      });
    }
    const firstVid = variants[0]?.id;
    const shipping = firstVid ? await cheapestShipping(firstVid) : null;
    const r = await reviews(id);
    const images = (d.productImageSet?.length ? d.productImageSet : [d.productImage]).filter(Boolean) as string[];
    return {
      id: d.pid,
      title: d.productNameEn,
      description: d.description ?? "",
      images,
      currency: "USD",
      brand: null,
      categoryName: d.categoryName,
      rating: r.rating,
      reviewsCount: r.count,
      variants,
      shipping,
    };
  },

  async createOrder(input) {
    const e = env();
    let data: { orderId: string; orderAmount?: number | string };
    try {
      data = await cj("POST", "shopping/order/createOrderV2", {
        orderNumber: input.orderNumber,
        shippingCountryCode: input.address.countryCode,
        shippingCountry: input.address.countryCode === "UA" ? "Ukraine" : input.address.countryCode,
        shippingProvince: input.address.region,
        shippingCity: input.address.city,
        shippingAddress: input.address.address,
        shippingZip: input.address.postalCode,
        shippingCustomerName: input.address.name,
        shippingPhone: input.address.phone,
        email: input.address.email,
        logisticName: input.logisticName ?? undefined,
        fromCountryCode: e.CJ_FROM_COUNTRY,
        remark: input.comment ?? undefined,
        products: input.items.map((i) => ({ vid: i.variantId, quantity: i.quantity })),
      });
    } catch (err) {
      // повторное создание с тем же orderNumber — ищем уже созданный заказ (идемпотентность)
      if (err instanceof SupplierError && /exist|duplicate|repeat/i.test(err.message)) {
        const list = await cj<{ list?: Array<{ orderId: string; orderNum: string }> }>("GET", "shopping/order/list", {
          pageNum: 1,
          pageSize: 10,
          orderNum: input.orderNumber,
        });
        const found = list?.list?.find((o) => o.orderNum === input.orderNumber);
        if (found) data = { orderId: found.orderId };
        else throw err;
      } else throw err;
    }
    // Оплата заказа с баланса CJ. Без этого CJ не отправит товар.
    try {
      await cj("POST", "shopping/pay/payBalance", { orderId: data.orderId });
    } catch (err) {
      const msg = (err as Error).message;
      throw new SupplierError(
        `Заказ ${data.orderId} создан в CJ, но не оплачен: ${msg}. Пополните баланс CJ — повтор будет автоматически.`,
        true,
      );
    }
    return { supplierOrderId: data.orderId, cost: data.orderAmount ? Number(data.orderAmount) : undefined, currency: "USD" };
  },

  async getOrderStatus(orderId) {
    const d = await cj<{ orderStatus?: string; trackNumber?: string; logisticName?: string }>(
      "GET",
      "shopping/order/getOrderDetail",
      { orderId },
    );
    const tracking = d?.trackNumber || undefined;
    let state = mapCjStatus(d?.orderStatus);
    if (tracking && state === "processing") state = "shipped";
    return {
      state,
      trackingNumber: tracking,
      carrier: d?.logisticName,
      trackingUrl: tracking ? `https://www.17track.net/uk/track?nums=${encodeURIComponent(tracking)}` : undefined,
      raw: d?.orderStatus,
    };
  },

  async getBalance() {
    try {
      const d = await cj<{ amount?: number | string }>("GET", "shopping/pay/getBalance");
      return { amount: Number(d?.amount ?? 0), currency: "USD" };
    } catch {
      return null;
    }
  },
};
