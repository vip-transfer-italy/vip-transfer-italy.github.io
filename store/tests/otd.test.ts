import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { importList, importProduct, normalizeRef, runSync } from "@/lib/services/catalog";
import { CheckoutSchema, createOrder } from "@/lib/services/orders";
import { runFulfillment, runTracking } from "@/lib/services/fulfillment";
import { mapOtdStatus, resetOtdCache } from "@/lib/suppliers/otd";
import { checkout } from "./helpers";

/** Поддельный API OTD: товары, заказы, статусы — по документации otd.com.ua/api-docs */
function fakeOtd() {
  const state = {
    products: [
      { id: 1234, sku: "OTD-1234", name: "Нічник Місяць 3D", category: { id: 12, name: "Нічники" }, price: 289, rrp: 459, currency: "UAH", available: true, stock: 10, images: ["https://otd.com.ua/img/1.webp"] },
      { id: 1300, sku: "OTD-1300", name: "Органайзер для кухні", category: { id: 5, name: "Кухня" }, price: 150, rrp: 249, currency: "UAH", available: true, stock: 3, images: [] },
    ],
    orders: new Map<number, Record<string, unknown>>(),
    posts: [] as Array<Record<string, unknown>>,
    auth: [] as string[],
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    state.auth.push(String((init?.headers as Record<string, string>)?.authorization ?? ""));
    if (u.pathname === "/api/v1/products") {
      const after = Number(u.searchParams.get("after"));
      // две страницы по одному товару — проверяем пагинацию по next_after
      const items = state.products.filter((p) => p.id > after).slice(0, 1);
      return json(200, { items, next_after: items.length && items[0].id !== state.products.at(-1)!.id ? items[0].id : null });
    }
    if (u.pathname === "/api/v1/orders" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      state.posts.push(body);
      const existing = [...state.orders.values()].find((o) => o.external_id === body.external_id);
      if (existing) return json(200, existing);
      const id = 5000 + state.orders.size + 1;
      const o = { id, external_id: body.external_id, status: "new", carrier: "NP", ttn: null, items_total: 289 * body.items[0].qty, return_fee: null };
      state.orders.set(id, o);
      return json(201, o);
    }
    const m = u.pathname.match(/^\/api\/v1\/orders\/(\d+)$/);
    if (m) {
      const o = state.orders.get(Number(m[1]));
      return o ? json(200, o) : json(404, { error: "not found" });
    }
    return json(404, { error: "unknown" });
  });
  return { state, fetchMock };
}

describe("поставщик OTD (API)", () => {
  let otd: ReturnType<typeof fakeOtd>;
  const saved = { ...process.env };

  beforeEach(() => {
    Object.assign(process.env, { SUPPLIERS: "otd", OTD_API_KEY: "otd_test", OTD_API_BASE: "https://otd.test/api/v1", OTD_CATEGORY_IDS: "", OTD_FEED_URL: "" });
    resetEnvCache();
    resetOtdCache();
    otd = fakeOtd();
    vi.stubGlobal("fetch", otd.fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...saved };
    resetEnvCache();
  });

  async function importActive(id = "1234") {
    const r = await importProduct("otd", id, { manual: true });
    expect(r.status).toBe("created");
    const p = await db.product.update({ where: { id: (r as { productId: string }).productId }, data: { status: "ACTIVE" }, include: { variants: true } });
    return p;
  }

  it("импортирует товар по РРЦ, помечает доставку «оплачивает покупатель»", async () => {
    const p = await importActive();
    expect(p.supplier).toBe("otd");
    expect(p.shippingPaidByBuyer).toBe(true);
    expect(p.costCurrency).toBe("UAH");
    expect(p.variants[0]).toMatchObject({ supplierVariantId: "OTD-1234", stock: 10 });
    expect(Number(p.variants[0].cost)).toBe(289);
    expect(p.variants[0].price).toBe(459_00);
    expect(otd.state.auth.every((a) => a === "Bearer otd_test")).toBe(true);
  });

  it("наложка: заказ уходит в OTD с payment=cod и sale_price, повтор не создаёт дубль, ТТН приходит клиенту", async () => {
    const p = await importActive();
    const { order } = await createOrder(CheckoutSchema.parse({ ...checkout(p.variants[0].id, 2), address: "№ 5", paymentMethod: "cod" }));
    expect(order.status).toBe("PAID");
    expect(order.shippingPaidByBuyer).toBe(true);

    await runFulfillment();
    expect(otd.state.posts).toHaveLength(1);
    expect(otd.state.posts[0]).toMatchObject({
      external_id: order.number,
      payment: "cod",
      carrier: "NP",
      branch: "Відділення №5",
      recipient: { name: "Олена Коваленко", phone: "+380671234567" },
      items: [{ sku: "OTD-1234", qty: 2, sale_price: 459 }],
    });
    const so = await db.supplierOrder.findFirstOrThrow({ where: { orderId: order.id } });
    expect(so.status).toBe("ORDERED");
    expect(so.cost).toBe(578_00); // items_total из ответа OTD

    // OTD отправил посылку
    const remote = otd.state.orders.get(Number(so.supplierOrderId))!;
    Object.assign(remote, { status: "shipped", ttn: "20450000000011", carrier_status: "Прямує до відділення" });
    await runTracking();
    const shipped = await db.supplierOrder.findUniqueOrThrow({ where: { id: so.id } });
    expect(shipped).toMatchObject({ status: "SHIPPED", trackingNumber: "20450000000011", carrier: "Нова Пошта" });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("SHIPPED");

    // покупатель забрал — деньги по наложке считаются полученными
    remote.status = "delivered";
    await runTracking();
    const done = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(done.status).toBe("DELIVERED");
    expect(done.paidAt).not.toBeNull();
  });

  it("отказ от посылки: заказ требует внимания, стоимость возврата учитывается", async () => {
    const p = await importActive();
    const { order } = await createOrder(CheckoutSchema.parse({ ...checkout(p.variants[0].id), paymentMethod: "cod" }));
    await runFulfillment();
    const so = await db.supplierOrder.findFirstOrThrow({ where: { orderId: order.id } });
    Object.assign(otd.state.orders.get(Number(so.supplierOrderId))!, { status: "returned", ttn: "20450000000099", return_fee: 140 });
    await runTracking();
    const after = await db.supplierOrder.findUniqueOrThrow({ where: { id: so.id } });
    expect(after.status).toBe("CANCELLED");
    expect(after.returnFee).toBe(140_00);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("NEEDS_ATTENTION");
  });

  it("ошибка данных (422) не повторяется бесконечно — сразу тревога", async () => {
    const p = await importActive();
    const { order } = await createOrder(CheckoutSchema.parse({ ...checkout(p.variants[0].id), paymentMethod: "cod" }));
    otd.fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ error: "Товару немає в наявності" }), { status: 422 }));
    await runFulfillment();
    const so = await db.supplierOrder.findFirstOrThrow({ where: { orderId: order.id } });
    expect(so.status).toBe("FAILED");
    expect(so.lastError).toMatch(/немає в наявності/);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("NEEDS_ATTENTION");
  });

  it("синхронизация снимает товар, которого нет в наличии, и не трогает каталог при сбое API", async () => {
    const p = await importActive();
    otd.state.products[0].available = false;
    resetOtdCache();
    await runSync();
    expect((await db.variant.findFirstOrThrow({ where: { productId: p.id } })).stock).toBe(0);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("INACTIVE");

    otd.state.products[0].available = true;
    otd.fetchMock.mockImplementation(async () => new Response("oops", { status: 502 }));
    resetOtdCache();
    await runSync();
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("INACTIVE"); // не изменился из-за сбоя
  });

  it("импорт списка: ссылки OTD, категория по ключевым словам, несуществующий id не ломает остальные", async () => {
    await db.category.create({ data: { slug: "osvitlennia", name: "Освітлення", keywords: ["нічник"] } });
    expect(normalizeRef("otd", "https://otd.com.ua/product/1234?x=1")).toBe("1234");
    const r = await importList("otd", ["https://otd.com.ua/product/1234", "999999", "1300"]);
    expect(r).toMatchObject({ created: 1, rejected: 1, notFound: 1, errors: 0 }); // 1300 без фото — не проходит проверку
    const p = await db.product.findFirstOrThrow({ where: { supplierProductId: "1234" }, include: { category: true } });
    expect(p.category?.slug).toBe("osvitlennia");
    expect((await importList("otd", ["1234"])).exists).toBe(1);
  });

  it("COD_HOLD_MINUTES: заказ ждёт подтверждения, отменённый не уходит поставщику", async () => {
    process.env.COD_HOLD_MINUTES = "30";
    resetEnvCache();
    const p = await importActive();
    const { order } = await createOrder(CheckoutSchema.parse({ ...checkout(p.variants[0].id), paymentMethod: "cod" }));
    await runFulfillment();
    expect(otd.state.posts).toHaveLength(0);
    await db.order.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
    await db.supplierOrder.updateMany({ where: { orderId: order.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await runFulfillment();
    expect(otd.state.posts).toHaveLength(0);
  });

  it("статусы OTD → наши статусы", () => {
    expect(mapOtdStatus({ id: 1, status: "new" }).state).toBe("processing");
    expect(mapOtdStatus({ id: 1, status: "accepted", ttn: "123", carrier: "UP" })).toMatchObject({ state: "shipped", carrier: "Укрпошта" });
    expect(mapOtdStatus({ id: 1, status: "canceled" }).state).toBe("cancelled");
  });
});
