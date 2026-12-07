import type { Metadata, Viewport } from "next";
import "./globals.css";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { CartBadge } from "@/components/CartBadge";
import { Analytics } from "@/components/Analytics";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const e = env();
  return {
    metadataBase: new URL(e.PUBLIC_SITE_URL),
    title: { default: `${e.SHOP_NAME} — товари для дому`, template: `%s — ${e.SHOP_NAME}` },
    description: "Практичні товари для кухні, ванної, зберігання та затишку. Оплата карткою, чесні терміни доставки, повернення 14 днів.",
    openGraph: { siteName: e.SHOP_NAME, locale: "uk_UA", type: "website" },
    verification: e.GOOGLE_SITE_VERIFICATION ? { google: e.GOOGLE_SITE_VERIFICATION } : undefined,
    alternates: { canonical: "/" },
  };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#faf8f4" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const e = env();
  const categories = await db.category.findMany({ orderBy: { sortOrder: "asc" }, select: { slug: true, name: true } });
  return (
    <html lang="uk">
      <body>
        <header className="header">
          <div className="container header-row">
            <a href="/" className="logo">
              {e.SHOP_NAME.split(" ")[0]} <span>{e.SHOP_NAME.split(" ").slice(1).join(" ")}</span>
            </a>
            <nav className="nav">
              <a href="/catalog" className="hide-sm">Каталог</a>
              <a href="/delivery" className="hide-sm">Доставка і оплата</a>
              <CartBadge />
            </nav>
          </div>
        </header>
        <main>{children}</main>
        <footer className="footer">
          <div className="container footer-grid">
            <div>
              <b>{e.SHOP_NAME}</b>
              <p>
                {e.SELLER_LEGAL_NAME}
                <br />
                РНОКПП/ЄДРПОУ {e.SELLER_TAX_ID}
                <br />
                {e.SELLER_ADDRESS}
              </p>
            </div>
            <div>
              <b>Каталог</b>
              {categories.map((c) => (
                <a key={c.slug} href={`/catalog?category=${c.slug}`}>{c.name}</a>
              ))}
            </div>
            <div>
              <b>Покупцям</b>
              <a href="/delivery">Доставка і оплата</a>
              <a href="/returns">Повернення та обмін</a>
              <a href="/terms">Умови використання (оферта)</a>
              <a href="/privacy">Політика конфіденційності</a>
              <a href="/contacts">Контакти</a>
            </div>
            <div>
              <b>Зв'язок</b>
              <a href={`mailto:${e.SELLER_EMAIL}`}>{e.SELLER_EMAIL}</a>
              <a href={`tel:${e.SELLER_PHONE}`}>{e.SELLER_PHONE}</a>
            </div>
          </div>
        </footer>
        <Analytics ga4={e.GA4_MEASUREMENT_ID} pixel={e.META_PIXEL_ID} />
      </body>
    </html>
  );
}
