import type { Metadata } from "next";
import { CartView } from "@/components/CartView";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Кошик і оформлення", robots: { index: false } };

export default function CartPage() {
  return (
    <div className="container">
      <CartView
        cardEnabled={Boolean(env().WAYFORPAY_MERCHANT_ACCOUNT && env().WAYFORPAY_SECRET_KEY)}
        codEnabled={env().COD_ENABLED}
        codMax={env().COD_MAX_TOTAL_UAH}
      />
    </div>
  );
}
