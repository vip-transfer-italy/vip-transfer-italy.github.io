import os from "node:os";
import { db } from "./db";
import { log, errMessage } from "./logger";

const me = `${os.hostname()}:${process.pid}`;

/**
 * Выполнить задачу под блокировкой в БД: одна и та же задача не запустится
 * параллельно (например, если прошлый запуск синхронизации ещё идёт).
 */
export async function withLock<T>(name: string, ttlMinutes: number, fn: () => Promise<T>): Promise<T | "locked"> {
  const staleBefore = new Date(Date.now() - ttlMinutes * 60_000);
  const acquired = await db.$executeRaw`
    INSERT INTO "JobLock" ("name", "lockedAt", "lockedBy") VALUES (${name}, now(), ${me})
    ON CONFLICT ("name") DO UPDATE SET "lockedAt" = now(), "lockedBy" = ${me}
    WHERE "JobLock"."lockedAt" < ${staleBefore}`;
  if (acquired === 0) return "locked";
  try {
    return await fn();
  } finally {
    await db.jobLock.delete({ where: { name } }).catch(() => undefined);
  }
}

/** Обёртка для cron: логирует старт/ошибку, никогда не роняет воркер */
export async function runJob(name: string, ttlMinutes: number, fn: () => Promise<unknown>) {
  const started = Date.now();
  try {
    const r = await withLock(name, ttlMinutes, fn);
    if (r === "locked") await log.warn({ action: `job.${name}`, message: "Предыдущий запуск ещё выполняется — пропуск" });
    else await log.info({ action: `job.${name}`, message: `Готово за ${Math.round((Date.now() - started) / 1000)} с`, meta: { result: r as object } });
  } catch (err) {
    await log.error({ action: `job.${name}`, message: `Задача упала: ${errMessage(err)}`, meta: { stack: (err as Error)?.stack } });
  }
}
