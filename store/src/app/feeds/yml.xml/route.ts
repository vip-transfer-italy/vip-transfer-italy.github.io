import { feedAuthorized, ymlFeed } from "@/lib/feeds";

export const dynamic = "force-dynamic";

/** YML-фид для Prom.ua / Rozetka / Hotline: /feeds/yml.xml?key=FEED_KEY */
export async function GET(req: Request) {
  if (!feedAuthorized(req)) return new Response("forbidden", { status: 403 });
  return new Response(await ymlFeed(), { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=1800" } });
}
