import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../env";
import { pinoLogger } from "../logger";

let transporter: Transporter | null = null;

function getTransport(): Transporter | null {
  const e = env();
  if (!e.SMTP_HOST) return null;
  transporter ??= nodemailer.createTransport({
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    secure: e.SMTP_PORT === 465,
    auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASS } : undefined,
  });
  return transporter;
}

export interface EmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}

/** Возвращает false при ошибке (не бросает) — вызывающий код решает, что делать */
export async function sendEmail(input: EmailInput): Promise<boolean> {
  const t = getTransport();
  if (!t) {
    pinoLogger.warn({ to: input.to, subject: input.subject }, "SMTP не настроен — письмо не отправлено");
    return false;
  }
  try {
    await t.sendMail({ from: env().MAIL_FROM, ...input });
    return true;
  } catch (err) {
    pinoLogger.error({ err, to: input.to }, "ошибка отправки email");
    return false;
  }
}
