import { env } from "./env";
import type { SupplierOrderState } from "./suppliers/types";

/**
 * Отслеживание ТТН Новой Почты (API 2.0, бесплатный ключ в кабинете НП).
 * Коды статусов: 9, 10, 11 — получено; 102, 103, 108 — отказ/возврат; 2 — удалено.
 */
export async function trackNovaPoshta(ttn: string): Promise<{ state: SupplierOrderState; raw?: string }> {
  const e = env();
  if (!e.NOVA_POSHTA_API_KEY) return { state: "shipped", raw: "NP API key not set" };
  const res = await fetch("https://api.novaposhta.ua/v2.0/json/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      apiKey: e.NOVA_POSHTA_API_KEY,
      modelName: "TrackingDocument",
      calledMethod: "getStatusDocuments",
      methodProperties: { Documents: [{ DocumentNumber: ttn }] },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json()) as { success: boolean; data?: Array<{ StatusCode: string; Status: string }> };
  const d = body.data?.[0];
  if (!body.success || !d) return { state: "shipped" };
  const code = Number(d.StatusCode);
  if ([9, 10, 11].includes(code)) return { state: "delivered", raw: d.Status };
  if ([2, 102, 103, 108].includes(code)) return { state: "cancelled", raw: d.Status };
  return { state: "shipped", raw: d.Status };
}
