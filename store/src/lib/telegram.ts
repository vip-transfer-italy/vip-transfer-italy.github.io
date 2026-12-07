import { env } from "./env";

const MAX_LEN = 4000;

/** Экранирование для parse_mode=HTML */
export function tgEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Отправка сообщения владельцу. Никогда не бросает исключение —
 * сбой Telegram не должен ломать обработку заказа (но пишется в stderr).
 */
export async function sendTelegram(html: string): Promise<boolean> {
  const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = env();
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.warn("[telegram] не настроен, сообщение:", html.slice(0, 300));
    return false;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: html.length > MAX_LEN ? html.slice(0, MAX_LEN) + "…" : html,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error("[telegram] ошибка", res.status, await res.text().catch(() => ""));
      return false;
    }
    return true;
  } catch (err) {
    console.error("[telegram] сбой отправки", err);
    return false;
  }
}
