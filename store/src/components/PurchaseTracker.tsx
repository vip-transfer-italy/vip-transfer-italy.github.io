"use client";
import { useEffect } from "react";
import { track } from "@/lib/client/cart";

/** Событие покупки для аналитики — один раз на заказ */
export function PurchaseTracker({ orderNumber, value }: { orderNumber: string; value: number }) {
  useEffect(() => {
    const key = `purchase.${orderNumber}`;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "1");
    track("purchase", { transaction_id: orderNumber, currency: "UAH", value });
  }, [orderNumber, value]);
  return null;
}
