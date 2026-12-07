import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { env, isLocalSupplier } from "@/lib/env";
import { BuyBox } from "@/components/BuyBox";
import { ProductCard } from "@/components/ProductCard";
import { cardSelect, toCard, visibleWhere } from "@/lib/catalog-queries";

type P = Promise<{ slug: string }>;

async function load(slug: string) {
  return db.product.findFirst({
    where: { slug, status: "ACTIVE" },
    include: { variants: { orderBy: { price: "asc" } }, category: true },
  });
}

export async function generateMetadata({ params }: { params: P }): Promise<Metadata> {
  const p = await load((await params).slug);
  if (!p) return { title: "Товар не знайдено", robots: { index: false } };
  return {
    title: p.seoTitle || p.title,
    description: p.seoDescription || p.description.slice(0, 155),
    alternates: { canonical: `/product/${p.slug}` },
    openGraph: { title: p.title, images: p.images.slice(0, 1), type: "website" },
  };
}

function deliveryWindow(min: number, max: number) {
  const f = new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "long", timeZone: "Europe/Kyiv" });
  const d = (n: number) => f.format(new Date(Date.now() + n * 86400_000));
  return `${d(min)} — ${d(max)}`;
}

export default async function ProductPage({ params }: { params: P }) {
  const p = await load((await params).slug);
  if (!p) notFound();
  const e = env();
  const variants = p.variants
    .filter((v) => v.price > 0)
    .map((v) => ({ id: v.id, name: v.name, price: v.price, image: v.image, available: v.active && v.stock > 0 }));
  if (!variants.length) notFound();
  const available = variants.some((v) => v.available);
  const local = isLocalSupplier(p.supplier);

  const related = p.categoryId
    ? await db.product.findMany({ where: { ...visibleWhere, categoryId: p.categoryId, id: { not: p.id } }, take: 4, orderBy: { createdAt: "desc" }, select: cardSelect })
    : [];

  // Структурированные данные для Google: только реальные данные, без выдуманных отзывов/рейтингов
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.title,
    image: p.images,
    description: p.description.slice(0, 500),
    sku: p.id,
    ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "UAH",
      lowPrice: (Math.min(...variants.map((v) => v.price)) / 100).toFixed(2),
      highPrice: (Math.max(...variants.map((v) => v.price)) / 100).toFixed(2),
      offerCount: variants.length,
      availability: available ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      url: `${e.PUBLIC_SITE_URL}/product/${p.slug}`,
      shippingDetails: {
        "@type": "OfferShippingDetails",
        ...(p.shippingPaidByBuyer ? {} : { shippingRate: { "@type": "MonetaryAmount", value: "0", currency: "UAH" } }),
        shippingDestination: { "@type": "DefinedRegion", addressCountry: "UA" },
        deliveryTime: {
          "@type": "ShippingDeliveryTime",
          transitTime: { "@type": "QuantitativeValue", minValue: p.deliveryDaysMin, maxValue: p.deliveryDaysMax, unitCode: "DAY" },
        },
      },
      hasMerchantReturnPolicy: {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "UA",
        returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
        merchantReturnDays: 14,
      },
    },
  };

  return (
    <div className="container">
      <nav className="small muted" style={{ paddingTop: 16 }}>
        <a href="/catalog">Каталог</a>
        {p.category && <> / <a href={`/catalog?category=${p.category.slug}`}>{p.category.name}</a></>}
      </nav>
      <div className="product">
        <BuyBox title={p.title} images={p.images} variants={variants} />
      </div>
      <div className="product" style={{ paddingTop: 0 }}>
        <div>
          {p.bullets.length > 0 && (
            <>
              <h2>Характеристики</h2>
              <ul className="bullets">{p.bullets.map((b) => <li key={b}>{b}</li>)}</ul>
            </>
          )}
          <h2>Опис</h2>
          <div className="description">{p.description}</div>
        </div>
        <div>
          <div className="info-box">
            <p><b>🚚 Доставка: {p.deliveryDaysMin}–{p.deliveryDaysMax} днів</b></p>
            <p className="muted">
              Орієнтовно {deliveryWindow(p.deliveryDaysMin, p.deliveryDaysMax)}.{" "}
              {local ? "Відправка Новою Поштою зі складу в Україні." : "Міжнародна доставка зі складу постачальника, трек-номер для відстеження."}
            </p>
            <p>
              {p.shippingPaidByBuyer
                ? `Доставку оплачуєте при отриманні за тарифами ${p.logisticName ?? "перевізника"} (зазвичай 70–120 грн).`
                : "Вартість доставки вже включена в ціну."}
            </p>
          </div>
          <div className="info-box">
            <p>
              <b>💳 Оплата</b>{" "}
              {[
                e.WAYFORPAY_MERCHANT_ACCOUNT ? "карткою Visa/Mastercard, Apple Pay, Google Pay" : null,
                local && e.COD_ENABLED ? "при отриманні на Новій Пошті" : null,
              ].filter(Boolean).join(" або ")}.
            </p>
            <p><b>↩️ Повернення</b> протягом 14 днів. <a href="/returns">Умови</a></p>
          </div>
        </div>
      </div>
      {related.length > 0 && (
        <section>
          <h2>Схожі товари</h2>
          <div className="grid">{related.map((r) => <ProductCard key={r.slug} p={toCard(r)} />)}</div>
        </section>
      )}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
    </div>
  );
}
