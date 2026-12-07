import { NextResponse } from "next/server";
import { parseCallbackBody } from "@/lib/payments/wayforpay";
import { handlePaymentCallback } from "@/lib/services/orders";
import { log, errMessage } from "@/lib/logger";

/** serviceUrl: серверное уведомление WayForPay о статусе оплаты */
export async function POST(req: Request) {
  const raw = await req.text();
  try {
    const cb = parseCallbackBody(raw);
    const r = await handlePaymentCallback(cb, raw);
    return NextResponse.json(r.body, { status: r.httpStatus });
  } catch (err) {
    // 500 → WayForPay повторит callback позже; владелец получает тревогу
    await log.error({ action: "payment.callback", message: `Сбой обработки callback: ${errMessage(err)}`, meta: { raw: raw.slice(0, 2000) } });
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
