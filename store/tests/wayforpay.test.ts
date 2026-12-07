import { describe, expect, it } from "vitest";
import {
  buildCallbackResponse,
  buildPurchaseForm,
  hmacMd5,
  parseCallbackBody,
  verifyCallbackSignature,
  type WfpCallback,
} from "@/lib/payments/wayforpay";

const cfg = { merchantAccount: "test_merch_n1", secretKey: "flk3409refn54t54t*FNJRET", merchantDomainName: "www.market.ua" };

describe("WayForPay: подпись платёжной формы", () => {
  it("подписывает поля в порядке спецификации: account;domain;ref;date;amount;currency;names;counts;prices", () => {
    const f = buildPurchaseForm(cfg, {
      orderReference: "DH783023",
      orderDate: 1415379863,
      amountKop: 154_736,
      currency: "UAH",
      items: [
        { name: "Процесор Intel Core i5-4670 3.4GHz", count: 1, priceKop: 100_000 },
        { name: "Память Kingston DDR3-1600 4096MB PC3-12800", count: 1, priceKop: 54_736 },
      ],
      returnUrl: "https://x/r",
      serviceUrl: "https://x/s",
      client: { firstName: "A", lastName: "B", email: "a@b.c", phone: "+380000000000" },
    });
    expect(f.amount).toBe("1547.36");
    expect(f["productPrice[]"]).toEqual(["1000", "547.36"]);
    const expected = hmacMd5(
      "test_merch_n1;www.market.ua;DH783023;1415379863;1547.36;UAH;" +
        "Процесор Intel Core i5-4670 3.4GHz;Память Kingston DDR3-1600 4096MB PC3-12800;1;1;1000;547.36",
      cfg.secretKey,
    );
    expect(f.merchantSignature).toBe(expected);
    expect(f.merchantSignature).toMatch(/^[0-9a-f]{32}$/);
  });
});

function signedCallback(over: Partial<WfpCallback> = {}): WfpCallback {
  const cb = {
    merchantAccount: cfg.merchantAccount,
    orderReference: "261207-1234",
    amount: 709,
    currency: "UAH",
    authCode: "541963",
    cardPan: "41****8217",
    transactionStatus: "Approved",
    reasonCode: 1100,
    ...over,
  };
  const s = [cb.merchantAccount, cb.orderReference, cb.amount, cb.currency, cb.authCode, cb.cardPan, cb.transactionStatus, cb.reasonCode].join(";");
  return { ...cb, merchantSignature: over.merchantSignature ?? hmacMd5(s, cfg.secretKey) };
}

describe("WayForPay: callback", () => {
  it("принимает корректную подпись", () => {
    expect(verifyCallbackSignature(cfg, signedCallback())).toBe(true);
  });

  it("отклоняет подделанную сумму", () => {
    const cb = signedCallback();
    expect(verifyCallbackSignature(cfg, { ...cb, amount: 1 })).toBe(false);
  });

  it("отклоняет подделанный статус и пустую подпись", () => {
    const cb = signedCallback({ transactionStatus: "Declined" });
    expect(verifyCallbackSignature(cfg, { ...cb, transactionStatus: "Approved" })).toBe(false);
    expect(verifyCallbackSignature(cfg, { ...cb, merchantSignature: "" })).toBe(false);
  });

  it("проверяет подпись по сумме из сырого JSON (709.00)", () => {
    const cb = signedCallback({ amount: "709.00" as unknown as number });
    const raw = JSON.stringify(cb);
    const parsed = parseCallbackBody(raw);
    expect(verifyCallbackSignature(cfg, parsed, raw)).toBe(true);
  });

  it("разбирает JSON, присланный как form-urlencoded ключ", () => {
    const cb = signedCallback();
    const raw = encodeURIComponent(JSON.stringify(cb));
    expect(parseCallbackBody(decodeURIComponent(raw)).orderReference).toBe(cb.orderReference);
  });

  it("формирует подписанный ответ accept", () => {
    const r = buildCallbackResponse(cfg, "261207-1234", 1700000000);
    expect(r.status).toBe("accept");
    expect(r.signature).toBe(hmacMd5("261207-1234;accept;1700000000", cfg.secretKey));
  });
});
