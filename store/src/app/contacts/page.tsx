import type { Metadata } from "next";
import { env } from "@/lib/env";

export const metadata: Metadata = { title: "Контакти", alternates: { canonical: "/contacts" } };

export default function Contacts() {
  const e = env();
  return (
    <div className="container prose">
      <h1>Контакти</h1>
      <p>Email: <a href={`mailto:${e.SELLER_EMAIL}`}>{e.SELLER_EMAIL}</a><br />Телефон: <a href={`tel:${e.SELLER_PHONE}`}>{e.SELLER_PHONE}</a></p>
      <p>Відповідаємо щодня з 9:00 до 20:00, зазвичай протягом кількох годин.</p>
      <h2>Реквізити</h2>
      <p>{e.SELLER_LEGAL_NAME}<br />РНОКПП/ЄДРПОУ: {e.SELLER_TAX_ID}<br />Адреса: {e.SELLER_ADDRESS}</p>
      <p>Для звернення щодо замовлення вкажіть його номер — це пришвидшить відповідь.</p>
    </div>
  );
}
