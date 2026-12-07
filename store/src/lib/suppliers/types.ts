/**
 * Общий интерфейс поставщика. Магазин работает с любым поставщиком,
 * реализующим этот интерфейс: CJ Dropshipping, местный поставщик с YML-фидом, mock.
 */
export interface SupplierVariant {
  id: string;
  name: string;
  sku?: string;
  image?: string;
  cost: number;   // закупочная цена в currency
  stock: number;  // 0 — нет в наличии
  /** Рекомендованная розничная цена поставщика (РРЦ) в currency, если есть */
  rrp?: number;
}

export interface SupplierShipping {
  cost: number;          // в currency
  daysMin: number;
  daysMax: number;
  logisticName?: string;
  /** Доставку оплачивает покупатель при получении (по тарифам перевозчика) */
  paidByBuyer?: boolean;
}

export interface SupplierProduct {
  id: string;
  title: string;
  description: string;   // исходный текст поставщика (может быть HTML)
  images: string[];
  currency: "USD" | "UAH";
  brand?: string | null;
  categoryName?: string;
  rating?: number | null;       // null — поставщик не даёт рейтинг
  reviewsCount?: number | null;
  variants: SupplierVariant[];
  shipping: SupplierShipping | null; // null — доставка в нашу страну невозможна
}

export interface SupplierSearchQuery {
  keyword?: string;
  categoryId?: string;
  page: number;
  pageSize: number;
}

export interface ShippingAddress {
  name: string;
  phone: string;
  email: string;
  region: string;
  city: string;
  address: string;
  postalCode: string;
  countryCode: string;
}

export interface CreateSupplierOrderInput {
  orderNumber: string;           // наш номер — для идемпотентности
  address: ShippingAddress;
  logisticName?: string | null;
  items: Array<{ variantId: string; productId: string; quantity: number; title: string; variantName: string; unitPriceUah?: number }>;
  comment?: string | null;
  /** Наложенный платёж: сумма в гривнах, которую перевозчик берёт с клиента */
  cashOnDeliveryUah?: number | null;
}

export interface SupplierOrderResult {
  supplierOrderId: string;
  /** Фактическая стоимость у поставщика (если известна) в валюте поставщика */
  cost?: number;
  currency?: "USD" | "UAH";
}

export type SupplierOrderState = "processing" | "shipped" | "delivered" | "cancelled" | "unknown";

export interface SupplierOrderStatus {
  state: SupplierOrderState;
  trackingNumber?: string;
  carrier?: string;
  trackingUrl?: string;
  raw?: string;
  /** Списано поставщиком за доставку туда-обратно при отказе, в UAH */
  returnFee?: number;
}

export interface SupplierAdapter {
  readonly id: "cj" | "yml" | "otd" | "mock";
  readonly displayName: string;
  /** Может ли поставщик принять заказ без участия человека */
  readonly autoOrder: boolean;

  search(query: SupplierSearchQuery): Promise<Array<{ id: string; title: string }>>;
  /** null — товар удалён у поставщика */
  getProduct(id: string): Promise<SupplierProduct | null>;
  /** Массовая выгрузка для синхронизации (если поставщик умеет — например, фид целиком) */
  getProductsBulk?(ids: string[]): Promise<Map<string, SupplierProduct | null>>;

  createOrder(input: CreateSupplierOrderInput): Promise<SupplierOrderResult>;
  getOrderStatus(supplierOrderId: string, trackingNumber?: string | null): Promise<SupplierOrderStatus>;
  /** Баланс счёта у поставщика (для отчёта), если поддерживается */
  getBalance?(): Promise<{ amount: number; currency: string } | null>;
}

export class SupplierError extends Error {
  constructor(
    message: string,
    /** retryable=false — повторять бессмысленно (например, нет денег на балансе) */
    public readonly retryable: boolean = true,
  ) {
    super(message);
    this.name = "SupplierError";
  }
}

export function stripHtml(html: string): string {
  return html
    .replace(/<\s*(br|\/p|\/li|\/div|\/h\d)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/** "12-20" | "12~20" | "15" → [min, max] */
export function parseDays(s: string | number | undefined | null): [number, number] | null {
  if (s === undefined || s === null) return null;
  const nums = String(s).match(/\d+/g)?.map(Number) ?? [];
  if (nums.length === 0) return null;
  return [Math.min(...nums), Math.max(...nums)];
}
