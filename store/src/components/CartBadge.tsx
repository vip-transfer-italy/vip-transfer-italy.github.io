"use client";
import { useEffect, useState } from "react";
import { onCartChange, readCart } from "@/lib/client/cart";

export function CartBadge() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const update = () => setCount(readCart().reduce((s, l) => s + l.quantity, 0));
    update();
    return onCartChange(update);
  }, []);
  return (
    <a href="/cart" className="cart-link" aria-label="Кошик">
      🛒 Кошик {count > 0 && <span className="badge">{count}</span>}
    </a>
  );
}
