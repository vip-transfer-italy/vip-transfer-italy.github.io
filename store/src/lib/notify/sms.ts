import { env } from "../env";
import { pinoLogger } from "../logger";

/** SMS через TurboSMS (Украина). Возвращает null, если SMS отключены. */
export async function sendSms(phone: string, text: string): Promise<boolean | null> {
  const e = env();
  if (e.SMS_PROVIDER === "none") return null;
  try {
    const res = await fetch("https://api.turbosms.ua/message/send.json", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${e.TURBOSMS_TOKEN}` },
      body: JSON.stringify({ recipients: [phone.replace(/[^\d]/g, "")], sms: { sender: e.TURBOSMS_SENDER, text } }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json()) as { response_code?: number };
    return res.ok && (body.response_code === 0 || body.response_code === 800 || body.response_code === 801);
  } catch (err) {
    pinoLogger.error({ err }, "ошибка отправки SMS");
    return false;
  }
}
