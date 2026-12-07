import { describe, expect, it } from "vitest";
import { parseYml } from "@/lib/suppliers/yml";

const feed = `<?xml version="1.0" encoding="UTF-8"?>
<yml_catalog date="2026-12-01 10:00"><shop><categories><category id="5">Кухня</category></categories><offers>
<offer id="101" available="true" group_id="77"><name>Органайзер для кухні сірий</name><vendor>Без бренду</vendor>
  <price>499</price><price_drop>300</price_drop><currencyId>UAH</currencyId><categoryId>5</categoryId>
  <picture>https://img/1.jpg</picture><param name="Колір">Сірий</param><stock_quantity>7</stock_quantity>
  <description><![CDATA[<p>Опис</p>]]></description></offer>
<offer id="102" available="false" group_id="77"><name>Органайзер для кухні білий</name>
  <price>499</price><price_drop>300</price_drop><currencyId>UAH</currencyId><categoryId>5</categoryId>
  <picture>https://img/2.jpg</picture><param name="Колір">Білий</param></offer>
<offer id="200" available="true"><name>Ваза Nike</name><vendor>Nike</vendor><price>250</price><currencyId>UAH</currencyId><categoryId>9</categoryId><picture>https://img/3.jpg</picture></offer>
</offers></shop></yml_catalog>`;

describe("YML-фид местного поставщика", () => {
  it("группирует варианты, берёт дроп-цену как закупку и <price> как РРЦ", () => {
    const { products } = parseYml(feed);
    const g = products.get("g77")!;
    expect(g.variants).toHaveLength(2);
    expect(g.variants[0]).toMatchObject({ id: "101", name: "Сірий", cost: 300, rrp: 499, stock: 7 });
    expect(g.variants[1].stock).toBe(0); // available=false
    expect(g.brand).toBeNull(); // «Без бренду» — не бренд
    expect(g.currency).toBe("UAH");
  });

  it("распознаёт бренд и фильтрует по категориям", () => {
    expect(parseYml(feed).products.get("200")!.brand).toBe("Nike");
    expect(parseYml(feed, ["5"]).products.has("200")).toBe(false);
  });
});
