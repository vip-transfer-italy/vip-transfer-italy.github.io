import crypto from "node:crypto";

/**
 * WayForPay: оплата через платёжную форму (Purchase) + серверный callback (serviceUrl).
 * Документация: https://wiki.wayforpay.com/
 */
export const WAYFORPAY_URL = "https://secure.wayforpay.com/pay";

export interface WfpConfig {
  merchantAccount: string;
  secretKey: string;
  merchantDomainName: string;
}

export function hmacMd5(data: string, key: string): string {
  return crypto.createHmac("md5", key).update(data, "utf8").digest("hex");
}

/** Копейки → строка суммы для WayForPay ("549" или "549.5") */
export function formatAmount(kop: number): string {
  return String(Math.round(kop) / 100);
}

/** Строка суммы от WayForPay → копейки */
export function parseAmount(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

export interface PurchaseInput {
  orderReference: string;
  orderDate: number; // unix seconds
  amountKop: number;
  currency: string;
  items: Array<{ name: string; count: number; priceKop: number }>;
  returnUrl: string;
  serviceUrl: string;
  client: { firstName: string; lastName: string; email: string; phone: string };
}

/** Поля для автосабмит-формы на secure.wayforpay.com/pay */
export function buildPurchaseForm(cfg: WfpConfig, p: PurchaseInput): Record<string, string | string[]> {
  const productName = p.items.map((i) => i.name.replace(/;/g, ",").slice(0, 200));
  const productCount = p.items.map((i) => String(i.count));
  const productPrice = p.items.map((i) => formatAmount(i.priceKop));
  const amount = formatAmount(p.amountKop);
  const signString = [
    cfg.merchantAccount,
    cfg.merchantDomainName,
    p.orderReference,
    String(p.orderDate),
    amount,
    p.currency,
    ...productName,
    ...productCount,
    ...productPrice,
  ].join(";");
  return {
    merchantAccount: cfg.merchantAccount,
    merchantAuthType: "SimpleSignature",
    merchantDomainName: cfg.merchantDomainName,
    merchantSignature: hmacMd5(signString, cfg.secretKey),
    orderReference: p.orderReference,
    orderDate: String(p.orderDate),
    amount,
    currency: p.currency,
    "productName[]": productName,
    "productCount[]": productCount,
    "productPrice[]": productPrice,
    clientFirstName: p.client.firstName,
    clientLastName: p.client.lastName,
    clientEmail: p.client.email,
    clientPhone: p.client.phone,
    returnUrl: p.returnUrl,
    serviceUrl: p.serviceUrl,
    language: "UA",
  };
}

export interface WfpCallback {
  merchantAccount: string;
  orderReference: string;
  merchantSignature: string;
  amount: number | string;
  currency: string;
  authCode?: string;
  cardPan?: string;
  transactionStatus: string; // Approved | Declined | Refunded | Expired | Pending | InProcessing | WaitingAuthComplete ...
  reasonCode?: number | string;
  reason?: string;
}

/**
 * Разбор тела callback. WayForPay присылает JSON, иногда с content-type
 * application/x-www-form-urlencoded, где JSON — это единственный ключ.
 */
export function parseCallbackBody(raw: string): WfpCallback {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as WfpCallback;
  } catch {
    const params = new URLSearchParams(trimmed);
    const firstKey = [...params.keys()][0];
    if (firstKey && firstKey.startsWith("{")) return JSON.parse(firstKey) as WfpCallback;
    return Object.fromEntries(params) as unknown as WfpCallback;
  }
}

/** Достаёт значение amount из сырого JSON как есть (для точной проверки подписи) */
function rawAmountToken(raw: string): string | null {
  return raw.match(/"amount"\s*:\s*"?([0-9.]+)"?/)?.[1] ?? null;
}

export function verifyCallbackSignature(cfg: WfpConfig, cb: WfpCallback, raw?: string): boolean {
  if (!cb.merchantSignature) return false;
  const candidates = new Set([String(cb.amount)]);
  const token = raw ? rawAmountToken(raw) : null;
  if (token) candidates.add(token);
  for (const amount of candidates) {
    const s = [
      cb.merchantAccount,
      cb.orderReference,
      amount,
      cb.currency,
      cb.authCode ?? "",
      cb.cardPan ?? "",
      cb.transactionStatus,
      String(cb.reasonCode ?? ""),
    ].join(";");
    const expected = hmacMd5(s, cfg.secretKey);
    if (expected.length === cb.merchantSignature.length &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(cb.merchantSignature))) return true;
  }
  return false;
}

/** Ответ, который WayForPay ждёт, чтобы перестать повторять callback */
export function buildCallbackResponse(cfg: WfpConfig, orderReference: string, now = Math.floor(Date.now() / 1000)) {
  const status = "accept";
  return { orderReference, status, time: now, signature: hmacMd5(`${orderReference};${status};${now}`, cfg.secretKey) };
}
