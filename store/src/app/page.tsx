import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { ProductCard } from "@/components/ProductCard";
import { cardSelect, toCard, visibleWhere } from "@/lib/catalog-queries";

export default async function Home() {
  const e = env();
  const [categories, latest, fast] = await Promise.all([
    db.category.findMany({ orderBy: { sortOrder: "asc" }, where: { products: { some: visibleWhere } } }),
    db.product.findMany({ where: visibleWhere, orderBy: { createdAt: "desc" }, take: 8, select: cardSelect }),
    db.product.findMany({ where: { ...visibleWhere, deliveryDaysMax: { lte: 5 } }, orderBy: { createdAt: "desc" }, take: 8, select: cardSelect }),
  ]);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "OnlineStore",
    name: e.SHOP_NAME,
    url: e.PUBLIC_SITE_URL,
    email: e.SELLER_EMAIL,
    telephone: e.SELLER_PHONE,
  };
  return (
    <div className="container">
      <section className="hero">
        <h1>Практичні речі для затишного дому</h1>
        <p>Світло без світла, новорічний декор і корисні речі для дому — склад в Україні, відправка Новою Поштою, чесні терміни доставки.</p>
        <div className="trust">
          {e.WAYFORPAY_MERCHANT_ACCOUNT ? (
            <div><b>🔒 Безпечна оплата</b>Карткою, Apple Pay, Google Pay{e.COD_ENABLED ? " або при отриманні" : ""}</div>
          ) : (
            <div><b>💵 Оплата при отриманні</b>На Новій Пошті, після огляду посилки</div>
          )}
          <div><b>📦 Трек-номер</b>Надсилаємо на email одразу після відправки</div>
          <div><b>↩️ Повернення 14 днів</b>Згідно із законом про захист прав споживачів</div>
        </div>
        <div className="chips">
          {categories.map((c) => (
            <a key={c.id} className="chip" href={`/catalog?category=${c.slug}`}>{c.name}</a>
          ))}
        </div>
      </section>

      {fast.length > 0 && (
        <section>
          <h2>🚚 Швидка доставка по Україні</h2>
          <div className="grid">
            {fast.map((p, i) => <ProductCard key={p.slug} p={toCard(p)} priority={i < 4} />)}
          </div>
        </section>
      )}

      <section style={{ marginTop: 32 }}>
        <h2>Нові надходження</h2>
        {latest.length ? (
          <div className="grid">
            {latest.map((p, i) => <ProductCard key={p.slug} p={toCard(p)} priority={!fast.length && i < 4} />)}
          </div>
        ) : (
          <p className="muted">Каталог наповнюється — завітайте трохи пізніше.</p>
        )}
        <p style={{ marginTop: 20 }}><a className="btn secondary" href="/catalog">Весь каталог →</a></p>
      </section>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
    </div>
  );
}
