"use client";

/** Корзина хранится в браузере (localStorage). Цены всегда пересчитываются на сервере. */
export interface CartLine {
  variantId: string;
  quantity: number;
}

const KEY = "cart.v1";
const EVENT = "cart-change";

export function readCart(): CartLine[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((l) => typeof l?.variantId === "string" && l.quantity > 0) : [];
  } catch {
    return [];
  }
}

export function writeCart(lines: CartLine[]) {
  localStorage.setItem(KEY, JSON.stringify(lines));
  window.dispatchEvent(new Event(EVENT));
}

export function addToCart(variantId: string, quantity = 1) {
  const lines = readCart();
  const l = lines.find((x) => x.variantId === variantId);
  if (l) l.quantity = Math.min(10, l.quantity + quantity);
  else lines.push({ variantId, quantity });
  writeCart(lines);
}

export function setQuantity(variantId: string, quantity: number) {
  writeCart(
    readCart()
      .map((l) => (l.variantId === variantId ? { ...l, quantity: Math.max(0, Math.min(10, quantity)) } : l))
      .filter((l) => l.quantity > 0),
  );
}

export function clearCart() {
  writeCart([]);
}

export function onCartChange(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** События для аналитики (GA4 + Meta Pixel), если подключены */
export function track(event: "add_to_cart" | "begin_checkout" | "purchase" | "view_item", params: Record<string, unknown> = {}) {
  const w = window as unknown as { gtag?: (...a: unknown[]) => void; fbq?: (...a: unknown[]) => void };
  w.gtag?.("event", event, params);
  const fbMap = { add_to_cart: "AddToCart", begin_checkout: "InitiateCheckout", purchase: "Purchase", view_item: "ViewContent" } as const;
  w.fbq?.("track", fbMap[event], params);
}
