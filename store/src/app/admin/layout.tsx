import type { Metadata } from "next";
import { isAdmin } from "@/lib/admin-auth";
import { logout } from "./actions";

export const metadata: Metadata = { title: "Адмін", robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const ok = await isAdmin();
  return (
    <div className="container admin">
      {ok && (
        <nav className="admin-nav">
          <a href="/admin">📊 Дашборд</a>
          <a href="/admin/orders">🧾 Заказы</a>
          <a href="/admin/orders?status=NEEDS_ATTENTION">❗ Требуют внимания</a>
          <a href="/admin/products?status=MODERATION">👀 Модерация</a>
          <a href="/admin/products">📦 Товары</a>
          <a href="/admin/import">⬇️ Импорт и задачи</a>
          <a href="/admin/logs">📜 Журнал</a>
          <form action={logout} style={{ marginLeft: "auto" }}><button className="btn secondary small">Выйти</button></form>
        </nav>
      )}
      {children}
    </div>
  );
}
