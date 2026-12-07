import { db } from "./db";
import { env } from "./env";
import { visibleWhere } from "./catalog-queries";

export function xmlEscape(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function feedAuthorized(req: Request): boolean {
  const key = env().FEED_KEY;
  if (!key) return true;
  return new URL(req.url).searchParams.get("key") === key;
}

export async function feedProducts() {
  return db.product.findMany({
    where: visibleWhere,
    include: { variants: { where: { active: true, stock: { gt: 0 } }, orderBy: { price: "asc" } }, category: true },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Google Merchant Center (RSS 2.0). Этот же фид подходит для каталога Meta (Facebook/Instagram).
 * Один item на вариант, объединённые через item_group_id.
 */
export async function googleFeed(): Promise<string> {
  const e = env();
  const products = await feedProducts();
  const items = products.flatMap((p) =>
    p.variants.map((v) => {
      const multi = p.variants.length > 1;
      const fields: Array<[string, string | number | undefined | null]> = [
        ["g:id", v.id],
        ["g:title", multi ? `${p.title} — ${v.name}` : p.title],
        ["g:description", p.description.slice(0, 4900)],
        ["g:link", `${e.PUBLIC_SITE_URL}/product/${p.slug}`],
        ["g:image_link", v.image ?? p.images[0]],
        ["g:availability", "in_stock"],
        ["g:price", `${(v.price / 100).toFixed(2)} UAH`],
        ["g:condition", "new"],
        ["g:identifier_exists", p.brand ? "yes" : "no"],
        ["g:brand", p.brand],
        ["g:product_type", p.category?.name],
        ["g:item_group_id", multi ? p.id : null],
        ["g:shipping", null],
        ["g:min_handling_time", 0],
        ["g:max_handling_time", Math.max(1, p.deliveryDaysMax - p.deliveryDaysMin)],
      ];
      const add = p.images.slice(1, 10).map((img) => `<g:additional_image_link>${xmlEscape(img)}</g:additional_image_link>`).join("");
      const ship = `<g:shipping><g:country>UA</g:country><g:price>0.00 UAH</g:price><g:min_transit_time>${p.deliveryDaysMin}</g:min_transit_time><g:max_transit_time>${p.deliveryDaysMax}</g:max_transit_time></g:shipping>`;
      const body = fields
        .filter(([k, val]) => val !== undefined && val !== null && k !== "g:shipping")
        .map(([k, val]) => `<${k}>${xmlEscape(String(val))}</${k}>`)
        .join("");
      return `<item>${body}${add}${ship}</item>`;
    }),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>
<title>${xmlEscape(e.SHOP_NAME)}</title><link>${xmlEscape(e.PUBLIC_SITE_URL)}</link><description>Товари для дому</description>
${items.join("\n")}
</channel></rss>`;
}

/** YML для Prom.ua / Rozetka / Hotline */
export async function ymlFeed(): Promise<string> {
  const e = env();
  const [products, categories] = await Promise.all([feedProducts(), db.category.findMany()]);
  const catIndex = new Map(categories.map((c, i) => [c.id, i + 1]));
  const offers = products.flatMap((p) =>
    p.variants.map((v) => {
      const params = p.variants.length > 1 ? `<param name="Варіант">${xmlEscape(v.name)}</param>` : "";
      return `<offer id="${xmlEscape(v.id)}" available="true"${p.variants.length > 1 ? ` group_id="${xmlEscape(p.id)}"` : ""}>
<url>${xmlEscape(`${e.PUBLIC_SITE_URL}/product/${p.slug}`)}</url>
<price>${(v.price / 100).toFixed(2)}</price><currencyId>UAH</currencyId>
${p.categoryId ? `<categoryId>${catIndex.get(p.categoryId)}</categoryId>` : ""}
${[v.image, ...p.images].filter(Boolean).slice(0, 10).map((i) => `<picture>${xmlEscape(i!)}</picture>`).join("")}
<name>${xmlEscape(p.title)}${p.variants.length > 1 ? ` (${xmlEscape(v.name)})` : ""}</name>
${p.brand ? `<vendor>${xmlEscape(p.brand)}</vendor>` : ""}
<description><![CDATA[${p.description.replace(/]]>/g, "")}]]></description>
<stock_quantity>${v.stock}</stock_quantity>${params}
</offer>`;
    }),
  );
  const date = new Date().toISOString().slice(0, 16).replace("T", " ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<yml_catalog date="${date}"><shop>
<name>${xmlEscape(e.SHOP_NAME)}</name><company>${xmlEscape(e.SELLER_LEGAL_NAME)}</company><url>${xmlEscape(e.PUBLIC_SITE_URL)}</url>
<currencies><currency id="UAH" rate="1"/></currencies>
<categories>${categories.map((c) => `<category id="${catIndex.get(c.id)}">${xmlEscape(c.name)}</category>`).join("")}</categories>
<offers>
${offers.join("\n")}
</offers>
</shop></yml_catalog>`;
}
