import { NextResponse } from "next/server";
import { env } from "@/lib/env";

/** returnUrl: WayForPay делает POST сюда после оплаты — переводим клиента на страницу заказа */
async function handle(req: Request) {
  const url = new URL(req.url);
  const o = url.searchParams.get("o") ?? "";
  const t = url.searchParams.get("t") ?? "";
  const safe = /^[a-z0-9]+$/i;
  const target = safe.test(o) && safe.test(t) ? `/order/${o}?t=${t}&from=pay` : "/";
  return NextResponse.redirect(new URL(target, env().PUBLIC_SITE_URL), 303);
}
export const POST = handle;
export const GET = handle;
