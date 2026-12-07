import { feedAuthorized, googleFeed } from "@/lib/feeds";

export const dynamic = "force-dynamic";

/** Фид для Google Merchant Center и каталога Meta: /feeds/google.xml?key=FEED_KEY */
export async function GET(req: Request) {
  if (!feedAuthorized(req)) return new Response("forbidden", { status: 403 });
  return new Response(await googleFeed(), { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=1800" } });
}
