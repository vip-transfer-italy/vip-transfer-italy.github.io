import pino from "pino";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { sendTelegram, tgEscape } from "./telegram";

export const pinoLogger = pino({ level: process.env.LOG_LEVEL ?? "info" });

type Level = "info" | "warn" | "error";

export interface LogInput {
  action: string;
  message: string;
  entity?: string;
  entityId?: string;
  meta?: Record<string, unknown>;
  /** Отправить тревогу в Telegram (по умолчанию — для всех error) */
  alert?: boolean;
}

// Защита от спама: одинаковая тревога не чаще раза в 30 минут
const lastAlert = new Map<string, number>();
const ALERT_COOLDOWN_MS = 30 * 60 * 1000;

async function write(level: Level, input: LogInput) {
  pinoLogger[level]({ action: input.action, entity: input.entity, entityId: input.entityId, ...input.meta }, input.message);
  try {
    await db.actionLog.create({
      data: {
        level,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId,
        message: input.message,
        meta: (input.meta ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  } catch (err) {
    pinoLogger.error({ err }, "не удалось записать ActionLog");
  }

  const shouldAlert = input.alert ?? level === "error";
  if (shouldAlert) {
    const key = `${input.action}:${input.entityId ?? ""}:${input.message}`;
    const now = Date.now();
    if ((lastAlert.get(key) ?? 0) + ALERT_COOLDOWN_MS > now) return;
    lastAlert.set(key, now);
    const icon = level === "error" ? "🔴" : level === "warn" ? "🟠" : "ℹ️";
    const ref = input.entity ? `\n<b>${tgEscape(input.entity)}</b> ${tgEscape(input.entityId ?? "")}` : "";
    await sendTelegram(`${icon} <b>${tgEscape(input.action)}</b>${ref}\n${tgEscape(input.message)}`);
  }
}

/** Журнал всех автоматических действий: stdout (pino) + таблица ActionLog + Telegram для ошибок */
export const log = {
  info: (i: LogInput) => write("info", i),
  warn: (i: LogInput) => write("warn", i),
  error: (i: LogInput) => write("error", i),
};

export function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
