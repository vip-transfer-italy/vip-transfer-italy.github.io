import { afterAll, beforeEach } from "vitest";

// Тестовое окружение: отдельная БД, mock-поставщик, тестовые ключи WayForPay (из публичной документации)
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://shop:shop@localhost:5432/shop_test",
  SUPPLIERS: "mock",
  PUBLIC_SITE_URL: "https://shop.test",
  WAYFORPAY_MERCHANT_ACCOUNT: "test_merch_n1",
  WAYFORPAY_SECRET_KEY: "flk3409refn54t54t*FNJRET",
  WAYFORPAY_MERCHANT_DOMAIN: "shop.test",
  TELEGRAM_BOT_TOKEN: "",
  SMTP_HOST: "",
  ANTHROPIC_API_KEY: "",
  IMPORT_AUTO_PUBLISH: "true",
  PRICE_MARKUP: "2.2",
  PRICE_FIXED_FEE_UAH: "49",
  PAYMENT_FEE_PERCENT: "2.5",
  MIN_MARGIN_PERCENT: "20",
  FX_USD_UAH_FALLBACK: "40",
  FX_BUFFER_PERCENT: "0",
  LOG_LEVEL: "silent",
});

const { db } = await import("@/lib/db");
const { mockState } = await import("@/lib/suppliers/mock");

beforeEach(async () => {
  mockState.reset();
  await db.$executeRawUnsafe(
    `TRUNCATE "Notification","OrderItem","SupplierOrder","Order","Variant","Product","Category","ActionLog","Setting","JobLock" CASCADE`,
  );
});

afterAll(async () => {
  await db.$disconnect();
});
