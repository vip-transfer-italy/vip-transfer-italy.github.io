import type { SupplierAdapter, SupplierProduct } from "./types";

/**
 * Тестовый поставщик ТОЛЬКО для локальной разработки и автотестов.
 * В production запрещён (см. env.ts). Эти товары не продаются.
 */
const items: SupplierProduct[] = Array.from({ length: 12 }, (_, i) => {
  const n = i + 1;
  return {
    id: `MOCK-${n}`,
    title: `Silicone kitchen organizer set ${n}`,
    description: `<p>Durable silicone organizer, size ${10 + n} cm. Dishwasher safe.</p>`,
    images: [`https://placehold.co/800x800/e8e4dc/333?text=Mock+${n}`],
    currency: "USD",
    brand: null,
    rating: n % 4 === 0 ? 4.1 : 4.7,
    reviewsCount: n * 15,
    categoryName: "Kitchen",
    variants: [
      { id: `MOCK-${n}-A`, name: "Grey", cost: 3 + n * 0.5, stock: n === 7 ? 0 : 100 },
      { id: `MOCK-${n}-B`, name: "Beige", cost: 3.2 + n * 0.5, stock: 50 },
    ],
    shipping: { cost: 2.5, daysMin: 10, daysMax: n % 5 === 0 ? 35 : 18, logisticName: "Mock Post" },
  };
});

export const mockState = {
  products: new Map(items.map((p) => [p.id, structuredClone(p)])),
  orders: new Map<string, { number: string; tracking?: string; delivered?: boolean }>(),
  failNextOrder: null as null | { message: string; retryable: boolean },
  reset() {
    this.products = new Map(items.map((p) => [p.id, structuredClone(p)]));
    this.orders.clear();
    this.failNextOrder = null;
  },
};

export const mockSupplier: SupplierAdapter = {
  id: "mock",
  displayName: "Mock (dev)",
  autoOrder: true,
  async search(q) {
    const all = [...mockState.products.values()];
    return all.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((p) => ({ id: p.id, title: p.title }));
  },
  async getProduct(id) {
    const p = mockState.products.get(id);
    return p ? structuredClone(p) : null;
  },
  async createOrder(input) {
    if (mockState.failNextOrder) {
      const f = mockState.failNextOrder;
      mockState.failNextOrder = null;
      const { SupplierError } = await import("./types");
      throw new SupplierError(f.message, f.retryable);
    }
    const existing = [...mockState.orders.entries()].find(([, o]) => o.number === input.orderNumber);
    if (existing) return { supplierOrderId: existing[0] };
    const id = `MO-${mockState.orders.size + 1}`;
    mockState.orders.set(id, { number: input.orderNumber });
    return { supplierOrderId: id, cost: 10, currency: "USD" };
  },
  async getOrderStatus(id) {
    const o = mockState.orders.get(id);
    if (!o) return { state: "unknown" };
    if (o.delivered) return { state: "delivered", trackingNumber: o.tracking };
    if (o.tracking) return { state: "shipped", trackingNumber: o.tracking, carrier: "Mock Post" };
    return { state: "processing" };
  },
  async getBalance() {
    return { amount: 100, currency: "USD" };
  },
};
