import type { Metadata } from "next";
import { CartView } from "@/components/CartView";

export const metadata: Metadata = { title: "Кошик і оформлення", robots: { index: false } };

export default function CartPage() {
  return (
    <div className="container">
      <CartView />
    </div>
  );
}
