import { db } from "@/lib/db";
import { refreshFxRate } from "@/lib/settings";
import { importList, runAutoImport, runSync } from "@/lib/services/catalog";
import { OTD_STARTER } from "@/lib/starter";
import { runFulfillment, runTracking } from "@/lib/services/fulfillment";
import { cancelStaleOrders } from "@/lib/services/orders";
import { sendDailyReport } from "@/lib/services/reports";

/** Все фоновые задачи: имя → [функция, TTL блокировки в минутах] */
export const jobs: Record<string, [() => Promise<unknown>, number]> = {
  fx: [refreshFxRate, 5],
  sync: [runSync, 180],
  import: [runAutoImport, 180],
  starter: [() => importList("otd", OTD_STARTER.map(([id]) => id)), 60],
  fulfillment: [runFulfillment, 30],
  tracking: [runTracking, 60],
  report: [sendDailyReport, 10],
  "cancel-stale": [() => cancelStaleOrders(24), 10],
  "cleanup-logs": [
    () => db.actionLog.deleteMany({ where: { level: "info", createdAt: { lt: new Date(Date.now() - 90 * 24 * 3600_000) } } }),
    10,
  ],
};
