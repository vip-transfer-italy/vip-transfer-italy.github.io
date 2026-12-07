import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { mockState } from "@/lib/suppliers/mock";
import { CheckoutSchema, createOrder, handlePaymentCallback } from "@/lib/services/orders";
import { MAX_ATTEMPTS, runFulfillment, runTracking } from "@/lib/services/fulfillment";
import { checkout, importMock, paymentCallback } from "./helpers";

async function paidOrder() {
  const p = await importMock();
  const { order } = await createOrder(CheckoutSchema.parse(checkout(p.variants[0].id)));
  await handlePaymentCallback(paymentCallback(order.number, order.total / 100));
  return order;
}

describe("автозаказ у поставщика", () => {
  it("после оплаты создаёт заказ у поставщика", async () => {
    const o = await paidOrder();
    await runFulfillment();
    const so = await db.supplierOrder.findFirstOrThrow({ where: { orderId: o.id } });
    expect(so.status).toBe("ORDERED");
    expect(so.supplierOrderId).toBeTruthy();
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("SUPPLIER_ORDERED");
  });

  it("не создаёт заказ у поставщика для неоплаченного заказа", async () => {
    const p = await importMock();
    await createOrder(CheckoutSchema.parse(checkout(p.variants[0].id)));
    expect((await runFulfillment()).processed).toBe(0);
    expect(mockState.orders.size).toBe(0);
  });

  it("временная ошибка → повтор позже + тревога, без молчаливых сбоев", async () => {
    const o = await paidOrder();
    mockState.failNextOrder = { message: "CJ timeout", retryable: true };
    await runFulfillment();
    const so = await db.supplierOrder.findFirstOrThrow({ where: { orderId: o.id } });
    expect(so.status).toBe("PENDING");
    expect(so.attempts).toBe(1);
    expect(so.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(await db.actionLog.count({ where: { action: "fulfillment.retry", level: "error" } })).toBe(1);
    // следующая попытка по расписанию — успешна
    await db.supplierOrder.update({ where: { id: so.id }, data: { nextAttemptAt: new Date() } });
    await runFulfillment();
    expect((await db.supplierOrder.findUniqueOrThrow({ where: { id: so.id } })).status).toBe("ORDERED");
  });

  it("неустранимая ошибка → FAILED, заказ NEEDS_ATTENTION, тревога владельцу", async () => {
    const o = await paidOrder();
    mockState.failNextOrder = { message: "Insufficient balance", retryable: false };
    await runFulfillment();
    expect((await db.supplierOrder.findFirstOrThrow({ where: { orderId: o.id } })).status).toBe("FAILED");
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("NEEDS_ATTENTION");
    expect(await db.actionLog.count({ where: { action: "fulfillment.failed", level: "error" } })).toBe(1);
  });

  it(`после ${MAX_ATTEMPTS} неудачных попыток сдаётся и зовёт владельца`, async () => {
    const o = await paidOrder();
    const so = await db.supplierOrder.findFirstOrThrow({ where: { orderId: o.id } });
    await db.supplierOrder.update({ where: { id: so.id }, data: { attempts: MAX_ATTEMPTS - 1 } });
    mockState.failNextOrder = { message: "timeout", retryable: true };
    await runFulfillment();
    expect((await db.supplierOrder.findUniqueOrThrow({ where: { id: so.id } })).status).toBe("FAILED");
  });

  it("трек-номер → SHIPPED + уведомление клиенту, доставка → DELIVERED", async () => {
    const o = await paidOrder();
    await runFulfillment();
    const so = await db.supplierOrder.findFirstOrThrow({ where: { orderId: o.id } });
    mockState.orders.get(so.supplierOrderId!)!.tracking = "LP00123456789CN";
    await runTracking();
    const shipped = await db.supplierOrder.findUniqueOrThrow({ where: { id: so.id } });
    expect(shipped.status).toBe("SHIPPED");
    expect(shipped.trackingNumber).toBe("LP00123456789CN");
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("SHIPPED");
    expect(await db.notification.count({ where: { orderId: o.id, kind: `shipped:${so.id}`, channel: "email" } })).toBe(1);

    mockState.orders.get(so.supplierOrderId!)!.delivered = true;
    await runTracking();
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("DELIVERED");
    expect(await db.notification.count({ where: { orderId: o.id, kind: "delivered" } })).toBeGreaterThan(0);
  });
});
