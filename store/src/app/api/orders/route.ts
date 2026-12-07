import { NextResponse } from "next/server";
import { CheckoutError, CheckoutSchema, createOrder } from "@/lib/services/orders";
import { log, errMessage } from "@/lib/logger";

// Простейшая защита от флуда: не более 10 заказов с одного IP за 10 минут
const hits = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 10;
}

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (limited(ip)) return NextResponse.json({ error: "Забагато спроб. Спробуйте за кілька хвилин." }, { status: 429 });

  const parsed = CheckoutSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Перевірте дані форми", fields: parsed.error.issues.map((i) => i.path.join(".")) }, { status: 400 });
  }
  try {
    const { order, payment, redirect } = await createOrder(parsed.data);
    return NextResponse.json({ orderId: order.id, number: order.number, payment, redirect });
  } catch (err) {
    if (err instanceof CheckoutError) return NextResponse.json({ error: err.message }, { status: err.status });
    await log.error({ action: "order.create", message: `Ошибка оформления заказа: ${errMessage(err)}` });
    return NextResponse.json({ error: "Не вдалося створити замовлення. Спробуйте ще раз або зв'яжіться з нами." }, { status: 500 });
  }
}
