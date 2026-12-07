"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { clearCart, onCartChange, readCart, setQuantity, track, type CartLine } from "@/lib/client/cart";

interface Item {
  variantId: string;
  title: string;
  slug: string;
  variantName: string;
  image: string;
  price: number;
  stock: number;
  available: boolean;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  international: boolean;
  shippingPaidByBuyer: boolean;
}

const fmt = (kop: number) => new Intl.NumberFormat("uk-UA").format(kop / 100) + " ₴";
const FORM_KEY = "checkout.form.v1";

export function CartView({ cardEnabled, codEnabled, codMax }: { cardEnabled: boolean; codEnabled: boolean; codMax: number }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [items, setItems] = useState<Record<string, Item>>({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [form, setForm] = useState({ customerName: "", email: "", phone: "+380", region: "", city: "", address: "", postalCode: "", comment: "" });
  const [accept, setAccept] = useState(false);
  const [method, setMethod] = useState<"card" | "cod">(cardEnabled ? "card" : "cod");

  const refresh = useCallback(async () => {
    const l = readCart();
    setLines(l);
    if (!l.length) {
      setLoaded(true);
      return;
    }
    const res = await fetch("/api/cart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ variantIds: l.map((x) => x.variantId) }) });
    const data = (await res.json()) as { items: Item[] };
    setItems(Object.fromEntries(data.items.map((i) => [i.variantId, i])));
    setLoaded(true);
  }, []);

  useEffect(() => {
    void refresh();
    try {
      const saved = JSON.parse(localStorage.getItem(FORM_KEY) ?? "null");
      if (saved) setForm((f) => ({ ...f, ...saved }));
    } catch {}
    return onCartChange(() => setLines(readCart()));
  }, [refresh]);

  useEffect(() => {
    const { comment: _c, ...rest } = form;
    localStorage.setItem(FORM_KEY, JSON.stringify(rest));
  }, [form]);

  const rows = lines.map((l) => ({ line: l, item: items[l.variantId] })).filter((r) => r.item);
  const unavailable = rows.filter((r) => !r.item.available);
  const total = useMemo(() => rows.filter((r) => r.item.available).reduce((s, r) => s + r.item.price * r.line.quantity, 0), [rows]);
  const needsZip = rows.some((r) => r.item.international);
  const codAllowed = codEnabled && !needsZip && total <= codMax * 100;
  const effectiveMethod: "card" | "cod" = method === "cod" && codAllowed ? "cod" : cardEnabled ? "card" : "cod";
  const noMethod = !cardEnabled && !codAllowed;
  const maxDays = Math.max(0, ...rows.map((r) => r.item.deliveryDaysMax));
  const minDays = Math.max(0, ...rows.map((r) => r.item.deliveryDaysMin));
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (unavailable.length) return setError("Видаліть недоступні товари з кошика.");
    if (noMethod) return setError("Для цих товарів зараз доступна лише онлайн-оплата, яка тимчасово недоступна. Напишіть нам.");
    setSending(true);
    track("begin_checkout", { currency: "UAH", value: total / 100 });
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...form, paymentMethod: effectiveMethod, acceptTerms: accept, items: rows.map((r) => ({ variantId: r.line.variantId, quantity: r.line.quantity })) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Помилка");
      sessionStorage.setItem("lastOrderValue", String(total / 100));
      clearCart();
      if (data.redirect) {
        window.location.href = data.redirect;
        return;
      }
      // перенаправление на платёжную форму WayForPay
      const f = document.createElement("form");
      f.method = "POST";
      f.action = data.payment.action;
      f.acceptCharset = "utf-8";
      for (const [k, v] of Object.entries(data.payment.fields as Record<string, string | string[]>)) {
        for (const val of Array.isArray(v) ? v : [v]) {
          const i = document.createElement("input");
          i.type = "hidden";
          i.name = k;
          i.value = val;
          f.appendChild(i);
        }
      }
      document.body.appendChild(f);
      f.submit();
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
    }
  }

  if (!loaded) return <p style={{ padding: "40px 0" }} className="muted">Завантаження…</p>;
  if (!rows.length)
    return (
      <div style={{ padding: "48px 0" }}>
        <h1>Кошик порожній</h1>
        <a className="btn" href="/catalog">Перейти до каталогу</a>
      </div>
    );

  return (
    <div className="layout-2">
      <form className="panel" onSubmit={submit}>
        <h1 style={{ fontSize: "1.4rem" }}>Оформлення замовлення</h1>
        <div className="form-grid two">
          <div>
            <label htmlFor="n">Ім'я та прізвище</label>
            <input id="n" required autoComplete="name" value={form.customerName} onChange={set("customerName")} />
          </div>
          <div>
            <label htmlFor="p">Телефон</label>
            <input id="p" required type="tel" autoComplete="tel" inputMode="tel" value={form.phone} onChange={set("phone")} />
          </div>
        </div>
        <label htmlFor="em">Email (сюди надішлемо трек-номер)</label>
        <input id="em" required type="email" autoComplete="email" value={form.email} onChange={set("email")} />
        <div className="form-grid two">
          <div>
            <label htmlFor="r">Область</label>
            <input id="r" required autoComplete="address-level1" value={form.region} onChange={set("region")} />
          </div>
          <div>
            <label htmlFor="c">Місто / населений пункт</label>
            <input id="c" required autoComplete="address-level2" value={form.city} onChange={set("city")} />
          </div>
        </div>
        <label htmlFor="a">{needsZip ? "Адреса (вулиця, будинок, квартира)" : "Відділення / поштомат Нової Пошти або адреса"}</label>
        <input id="a" required autoComplete="street-address" value={form.address} onChange={set("address")} placeholder={needsZip ? "вул. Шевченка, 1, кв. 5" : "Відділення №12"} />
        <label htmlFor="z">Поштовий індекс{needsZip ? "" : " (необов'язково)"}</label>
        <input id="z" required={needsZip} inputMode="numeric" pattern="\d{5}" autoComplete="postal-code" value={form.postalCode} onChange={set("postalCode")} />
        <label htmlFor="cm">Коментар (необов'язково)</label>
        <textarea id="cm" rows={2} maxLength={500} value={form.comment} onChange={set("comment")} />
        <div style={{ marginTop: 14 }}>
          <b style={{ fontSize: ".9rem" }}>Спосіб оплати</b>
          {cardEnabled && (
            <label className="checkbox">
              <input type="radio" name="pm" checked={effectiveMethod === "card"} onChange={() => setMethod("card")} />
              <span>Карткою онлайн (Visa/Mastercard, Apple Pay, Google Pay)</span>
            </label>
          )}
          {codAllowed && (
            <label className="checkbox">
              <input type="radio" name="pm" checked={effectiveMethod === "cod"} onChange={() => setMethod("cod")} />
              <span>Оплата при отриманні на Новій Пошті <span className="muted small">(комісія перевізника за переказ — за тарифами НП)</span></span>
            </label>
          )}
          {codEnabled && needsZip && <p className="small muted">Оплата при отриманні недоступна для товарів з міжнародного складу.</p>}
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} required />
          <span>
            Погоджуюсь з <a href="/terms" target="_blank">умовами</a>, <a href="/returns" target="_blank">поверненням</a> і{" "}
            <a href="/privacy" target="_blank">обробкою персональних даних</a>
          </span>
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn block" style={{ marginTop: 16 }} disabled={sending}>
          {sending ? "Оформлюємо…" : effectiveMethod === "cod" ? `Підтвердити замовлення на ${fmt(total)}` : `Оплатити ${fmt(total)}`}
        </button>
        {effectiveMethod === "card" && <p className="small muted" style={{ textAlign: "center" }}>Безпечна оплата карткою через WayForPay</p>}
      </form>

      <aside className="panel">
        <h2>Ваш кошик</h2>
        {rows.map(({ line, item }) => (
          <div className="cart-item" key={line.variantId}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={item.image} alt="" width={72} height={72} />
            <div>
              <a href={`/product/${item.slug}`} className="small" style={{ textDecoration: "none" }}>{item.title}</a>
              <div className="small muted">{item.variantName}</div>
              {!item.available ? (
                <div className="error small">Немає в наявності</div>
              ) : (
                <div className="qty" style={{ marginTop: 6 }}>
                  <button type="button" onClick={() => setQuantity(line.variantId, line.quantity - 1)} aria-label="Менше">−</button>
                  <span>{line.quantity}</span>
                  <button type="button" onClick={() => setQuantity(line.variantId, Math.min(item.stock, line.quantity + 1))} aria-label="Більше">+</button>
                </div>
              )}
            </div>
            <div style={{ textAlign: "right" }}>
              <div><b>{fmt(item.price * line.quantity)}</b></div>
              <button type="button" className="btn secondary small" style={{ marginTop: 6 }} onClick={() => setQuantity(line.variantId, 0)}>✕</button>
            </div>
          </div>
        ))}
        <div className="row" style={{ marginTop: 12 }}>
          <span>Доставка</span>
          <span>{rows.some((r) => r.item.shippingPaidByBuyer) ? "за тарифами перевізника, при отриманні" : "включена в ціну"}</span>
        </div>
        <div className="row small muted"><span>Термін доставки</span><span>{minDays}–{maxDays} днів</span></div>
        <div className="row total"><span>Разом</span><span>{fmt(total)}</span></div>
      </aside>
    </div>
  );
}
