import { z } from "zod";

/**
 * Все настройки читаются только из переменных окружения (.env).
 * Ключи и пароли никогда не хранятся в коде.
 */
const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");
const num = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : Number(v)))
    .pipe(z.number().finite());

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  PUBLIC_SITE_URL: z.string().url().default("http://localhost:3000"),
  SHOP_NAME: z.string().default("Затишний Дім"),
  SELLER_LEGAL_NAME: z.string().default("[вкажіть ФОП у .env]"),
  SELLER_TAX_ID: z.string().default("[РНОКПП]"),
  SELLER_ADDRESS: z.string().default("[адреса]"),
  SELLER_EMAIL: z.string().default("support@example.com"),
  SELLER_PHONE: z.string().default("+380000000000"),

  DATABASE_URL: z.string().min(1),

  ADMIN_PASSWORD: z.string().default(""),
  SESSION_SECRET: z.string().default(""),

  /** Наложенный платёж (только товары местного поставщика): true/false */
  COD_ENABLED: z.string().optional().transform((v) => v !== "false"),
  /** Максимальная сумма заказа с наложенным платежом (защита от фейковых заказов) */
  COD_MAX_TOTAL_UAH: num(3000),
  /** Задержка перед передачей заказа с наложкой поставщику (мин): успеть позвонить клиенту и отменить фейк. 0 — сразу */
  COD_HOLD_MINUTES: num(0),

  WAYFORPAY_MERCHANT_ACCOUNT: z.string().default(""),
  WAYFORPAY_SECRET_KEY: z.string().default(""),
  WAYFORPAY_MERCHANT_DOMAIN: z.string().default("localhost"),

  /** Список включённых поставщиков через запятую: cj,yml (mock — только для разработки) */
  SUPPLIERS: z
    .string()
    .default("mock")
    .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(["cj", "yml", "otd", "mock"])).min(1)),
  CJ_API_KEY: z.string().default(""),
  CJ_API_BASE: z.string().default("https://developers.cjdropshipping.com/api2.0/v1"),
  CJ_FROM_COUNTRY: z.string().default("CN"),
  SHIP_TO_COUNTRY: z.string().default("UA"),

  // Местный поставщик с YML/XML-фидом (цены в UAH, доставка Новой Почтой)
  YML_FEED_URL: z.string().default(""),
  YML_SUPPLIER_NAME: z.string().default("Постачальник"),
  YML_ORDER_EMAIL: z.string().default(""),
  YML_MARKUP: num(1.35),
  /** Продавать по РРЦ поставщика, если она есть в фиде (многие поставщики требуют не демпинговать) */
  YML_USE_RRC: z.string().optional().transform((v) => v !== "false"),
  YML_SHIPPING_COST_UAH: num(0),
  YML_DELIVERY_DAYS_MIN: num(1),
  YML_DELIVERY_DAYS_MAX: num(4),
  /** Категории фида (id через запятую), которые импортировать. Пусто — все */
  YML_CATEGORY_IDS: z.string().default(""),
  // OTD (otd.com.ua) — поставщик с API: товары, заказы с наложенным платежом, ТТН
  OTD_API_KEY: z.string().default(""),
  OTD_API_BASE: z.string().default("https://otd.com.ua/api/v1"),
  /** XML-выгрузка OTD (кабинет → XML) — только чтобы взять описания товаров. Необязательно */
  OTD_FEED_URL: z.string().default(""),
  /** id категорий OTD через запятую. Пусто — все */
  OTD_CATEGORY_IDS: z.string().default(""),
  OTD_MARKUP: num(1.5),
  /** Продавать по РРЦ OTD (рекомендуется) */
  OTD_USE_RRC: z.string().optional().transform((v) => v !== "false"),
  /** Доставку и комиссию наложки оплачивает покупатель на почте (так у OTD по умолчанию) */
  OTD_BUYER_PAYS_SHIPPING: z.string().optional().transform((v) => v !== "false"),
  /** Если доставку оплачиваете вы — средняя стоимость посылки, закладывается в цену */
  OTD_SHIPPING_COST_UAH: num(90),
  OTD_CARRIER: z.enum(["NP", "UP"]).default("NP"),
  /** Срок: отправка 1–3 раб. дня + 1–2 дня Новой Почтой */
  OTD_DELIVERY_DAYS_MIN: num(2),
  OTD_DELIVERY_DAYS_MAX: num(6),
  NOVA_POSHTA_API_KEY: z.string().default(""),

  PRICE_MARKUP: num(2.2),
  PRICE_FIXED_FEE_UAH: num(49),
  PAYMENT_FEE_PERCENT: num(2.5),
  TAX_PERCENT: num(5),
  MIN_MARGIN_PERCENT: num(20),
  IMPORT_MIN_RATING: num(4.5),
  IMPORT_MIN_REVIEWS: num(20),
  IMPORT_MAX_DELIVERY_DAYS: num(25),
  IMPORT_MAX_COST_USD: num(40),
  IMPORT_MAX_PER_RUN: num(20),
  IMPORT_AUTO_PUBLISH: bool,
  PROCESSING_DAYS: num(3),
  FX_USD_UAH_FALLBACK: num(42),
  FX_BUFFER_PERCENT: num(3),

  CRON_SYNC: z.string().default("0 */6 * * *"),
  CRON_IMPORT: z.string().default("30 3 * * *"),
  CRON_FULFILLMENT: z.string().default("*/10 * * * *"),
  CRON_TRACKING: z.string().default("15 */3 * * *"),
  CRON_DAILY_REPORT: z.string().default("0 9 * * *"),

  ANTHROPIC_API_KEY: z.string().default(""),

  // Маркетинг и аналитика (публичные ID, не секреты)
  GA4_MEASUREMENT_ID: z.string().default(""),
  META_PIXEL_ID: z.string().default(""),
  GOOGLE_SITE_VERIFICATION: z.string().default(""),
  /** Токен в URL фидов (/feeds/...?key=), чтобы фиды не парсили конкуренты. Пусто — открытые */
  FEED_KEY: z.string().default(""),

  TELEGRAM_BOT_TOKEN: z.string().default(""),
  TELEGRAM_CHAT_ID: z.string().default(""),

  SMTP_HOST: z.string().default(""),
  SMTP_PORT: num(587),
  SMTP_USER: z.string().default(""),
  SMTP_PASS: z.string().default(""),
  MAIL_FROM: z.string().default("shop@example.com"),

  SMS_PROVIDER: z.enum(["none", "turbosms"]).default("none"),
  TURBOSMS_TOKEN: z.string().default(""),
  TURBOSMS_SENDER: z.string().default(""),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Некорректные переменные окружения: ${issues}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV === "production") {
    if (e.SUPPLIERS.includes("mock")) throw new Error("Поставщик mock запрещён в production");
    if (e.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET должен быть не короче 32 символов");
    if (e.ADMIN_PASSWORD.length < 12) throw new Error("ADMIN_PASSWORD должен быть не короче 12 символов");
  }
  cached = e;
  return e;
}

/** Доступные способы оплаты для набора поставщиков в корзине */
export function paymentMethods(suppliers: string[]): { card: boolean; cod: boolean } {
  const e = env();
  return {
    card: Boolean(e.WAYFORPAY_MERCHANT_ACCOUNT && e.WAYFORPAY_SECRET_KEY),
    // наложку принимает только местный поставщик (CJ отправляет из-за границы)
    cod: e.COD_ENABLED && suppliers.length > 0 && suppliers.every((s) => isLocalSupplier(s) || (s === "mock" && e.NODE_ENV !== "production")),
  };
}

/** Поставщик со складом в Украине (Новая Почта, наложенный платёж) */
export function isLocalSupplier(supplier: string): boolean {
  return supplier === "yml" || supplier === "otd";
}

/** Для тестов: сбросить кэш после изменения process.env */
export function resetEnvCache() {
  cached = null;
}
