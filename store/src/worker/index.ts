import cron from "node-cron";
import { env } from "@/lib/env";
import { runJob } from "@/lib/jobs";
import { log } from "@/lib/logger";
import { sendTelegram } from "@/lib/telegram";
import { jobs } from "./jobs";

/**
 * Фоновый воркер: всё расписание автоматизации магазина.
 * Запуск: npm run worker (в Docker — отдельный контейнер "worker").
 */
const e = env();
const TZ = "Europe/Kyiv";

const schedule: Array<[string, string]> = [
  ["fx", "5 8 * * *"],
  ["sync", e.CRON_SYNC],
  ["import", e.CRON_IMPORT],
  ["fulfillment", e.CRON_FULFILLMENT],
  ["tracking", e.CRON_TRACKING],
  ["report", e.CRON_DAILY_REPORT],
  ["cancel-stale", "20 * * * *"],
  ["cleanup-logs", "40 4 * * 0"],
];

for (const [name, expr] of schedule) {
  if (!cron.validate(expr)) throw new Error(`Неверное cron-выражение для ${name}: ${expr}`);
  const [fn, ttl] = jobs[name];
  cron.schedule(expr, () => void runJob(name, ttl, fn), { timezone: TZ });
}

await log.info({ action: "worker.start", message: `Воркер запущен. Поставщики: ${e.SUPPLIERS.join(", ")}` });
await sendTelegram(`🟢 Воркер магазина запущен (${e.SUPPLIERS.join(", ")})`);
// при старте — сразу актуальный курс и обработка оплаченных заказов
await runJob("fx", 5, jobs.fx[0]);
await runJob("fulfillment", 30, jobs.fulfillment[0]);

const shutdown = async (sig: string) => {
  await log.warn({ action: "worker.stop", message: `Воркер остановлен (${sig})`, alert: true });
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (err) => void log.error({ action: "worker.unhandled", message: String(err) }));
