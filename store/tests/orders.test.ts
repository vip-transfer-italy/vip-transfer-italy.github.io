import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { CheckoutError, CheckoutSchema, createOrder, handlePaymentCallback, normalizePhone } from "@/lib/services/orders";
import { checkout, importMock, paymentCallback } from "./helpers";

describe("создание заказа", () => {
  it("берёт цену из БД, а не из браузера, и создаёт заказ у нужного поставщика", async () => {
    const p = await importMock();
    const v = p.variants[0];
    const input = CheckoutSchema.parse({ ...checkout(v.id, 2), price: 1 }); // лишнее поле игнорируется
    const { order, payment } = await createOrder(input);
    expect(order.total).toBe(v.price * 2);
    expect(order.status).toBe("PENDING_PAYMENT");
    expect(payment!.fields.amount).toBe(String((v.price * 2) / 100));
    expect(payment!.fields.orderReference).toBe(order.number);
    const so = await db.supplierOrder.findMany({ where: { orderId: order.id } });
    expect(so).toHaveLength(1);
    expect(so[0].supplier).toBe("mock");
    expect(order.costTotal).toBeGreaterThan(0);
    expect(order.costTotal).toBeLessThan(order.total);
  });

  it("не даёт купить снятый с продажи товар или больше, чем есть", async () => {
    const p = await importMock();
    await db.variant.update({ where: { id: p.variants[0].id }, data: { active: false } });
    await expect(createOrder(CheckoutSchema.parse(checkout(p.variants[0].id)))).rejects.toBeInstanceOf(CheckoutError);
    await db.variant.update({ where: { id: p.variants[1].id }, data: { stock: 1 } });
    await expect(createOrder(CheckoutSchema.parse(checkout(p.variants[1].id, 3)))).rejects.toThrow(/доступно лише 1/);
  });

  it("валидирует телефон и согласие с условиями", () => {
    expect(normalizePhone("067 123 45 67")).toBe("+380671234567");
    expect(normalizePhone("123")).toBeNull();
    expect(CheckoutSchema.safeParse({ ...checkout("x"), phone: "12" }).success).toBe(false);
    expect(CheckoutSchema.safeParse({ ...checkout("x"), acceptTerms: false }).success).toBe(false);
  });
});

describe("обработка оплаты WayForPay", () => {
  async function newOrder() {
    const p = await importMock();
    return (await createOrder(CheckoutSchema.parse(checkout(p.variants[0].id)))).order;
  }

  it("Approved с правильной суммой → PAID, письмо клиенту, ответ accept", async () => {
    const o = await newOrder();
    const r = await handlePaymentCallback(paymentCallback(o.number, o.total / 100));
    expect(r.httpStatus).toBe(200);
    expect((r.body as { status: string }).status).toBe("accept");
    const after = await db.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(after.status).toBe("PAID");
    expect(after.paidAmount).toBe(o.total);
    const n = await db.notification.findMany({ where: { orderId: o.id, kind: "order_confirmed" } });
    expect(n.find((x) => x.channel === "email")).toBeTruthy(); // SMTP не настроен → failed, но попытка зафиксирована
  });

  it("повторный callback не ломает заказ (идемпотентность)", async () => {
    const o = await newOrder();
    const cb = paymentCallback(o.number, o.total / 100);
    await handlePaymentCallback(cb);
    await db.order.update({ where: { id: o.id }, data: { status: "SUPPLIER_ORDERED" } });
    await handlePaymentCallback(cb);
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("SUPPLIER_ORDERED");
  });

  it("сумма не совпала → NEEDS_ATTENTION и тревога, автозаказ не запускается", async () => {
    const o = await newOrder();
    await handlePaymentCallback(paymentCallback(o.number, 1));
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("NEEDS_ATTENTION");
    const alert = await db.actionLog.findFirst({ where: { action: "payment.mismatch", level: "error" } });
    expect(alert?.message).toMatch(/не совпадает/);
  });

  it("неверная подпись → 400 и тревога, заказ не меняется", async () => {
    const o = await newOrder();
    const cb = { ...paymentCallback(o.number, o.total / 100), merchantSignature: "0".repeat(32) };
    const r = await handlePaymentCallback(cb);
    expect(r.httpStatus).toBe(400);
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("PENDING_PAYMENT");
    expect(await db.actionLog.count({ where: { action: "payment.callback", level: "error" } })).toBe(1);
  });

  it("Declined не меняет статус заказа", async () => {
    const o = await newOrder();
    await handlePaymentCallback(paymentCallback(o.number, o.total / 100, { transactionStatus: "Declined", reasonCode: 1101 }));
    const after = await db.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(after.status).toBe("PENDING_PAYMENT");
    expect(after.paymentStatus).toBe("Declined");
  });
});

describe("наложенный платёж", () => {
  it("заказ сразу подтверждён и уходит поставщику с суммой наложки, выручка — после доставки", async () => {
    const { runFulfillment, runTracking } = await import("@/lib/services/fulfillment");
    const { mockState } = await import("@/lib/suppliers/mock");
    const p = await importMock();
    const { order, payment, redirect } = await createOrder(CheckoutSchema.parse({ ...checkout(p.variants[0].id), paymentMethod: "cod" }));
    expect(payment).toBeNull();
    expect(redirect).toContain(`/order/${order.id}`);
    expect(order.status).toBe("PAID");
    expect(order.paidAt).toBeNull();
    expect(await db.actionLog.count({ where: { action: "order.cod" } })).toBe(1);

    await runFulfillment();
    const so = await db.supplierOrder.findFirstOrThrow({ where: { orderId: order.id } });
    expect(so.status).toBe("ORDERED");
    mockState.orders.get(so.supplierOrderId!)!.tracking = "20450000000000";
    mockState.orders.get(so.supplierOrderId!)!.delivered = true;
    await runTracking();
    await runTracking();
    const after = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.status).toBe("DELIVERED");
    expect(after.paidAmount).toBe(order.total);
    expect(after.paidAt).not.toBeNull();
  });

  it("отклоняет наложку сверх лимита", async () => {
    const p = await importMock();
    await db.variant.update({ where: { id: p.variants[0].id }, data: { price: 400_000 } });
    await expect(createOrder(CheckoutSchema.parse({ ...checkout(p.variants[0].id), paymentMethod: "cod" }))).rejects.toThrow(/до 3000 грн/);
  });

  it("не даёт наложку при выключенной опции", async () => {
    const { resetEnvCache } = await import("@/lib/env");
    process.env.COD_ENABLED = "false";
    resetEnvCache();
    try {
      const p = await importMock();
      await expect(createOrder(CheckoutSchema.parse({ ...checkout(p.variants[0].id), paymentMethod: "cod" }))).rejects.toThrow(/недоступна|лише/);
    } finally {
      delete process.env.COD_ENABLED;
      resetEnvCache();
    }
  });
});
