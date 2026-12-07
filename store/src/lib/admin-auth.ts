import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "./env";

export const ADMIN_COOKIE = "admin_session";
const TTL_SEC = 7 * 24 * 3600;

function sign(payload: string): string {
  return crypto.createHmac("sha256", env().SESSION_SECRET || "dev-insecure-secret").update(payload).digest("hex");
}

export function createSessionValue(now = Date.now()): string {
  const exp = String(Math.floor(now / 1000) + TTL_SEC);
  return `${exp}.${sign(exp)}`;
}

export function verifySessionValue(v: string | undefined, now = Date.now()): boolean {
  if (!v) return false;
  const [exp, sig] = v.split(".");
  if (!exp || !sig || Number(exp) * 1000 < now) return false;
  const expected = sign(exp);
  return expected.length === sig.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}

export function checkPassword(input: string): boolean {
  const real = env().ADMIN_PASSWORD;
  if (!real) return false;
  const a = crypto.createHash("sha256").update(input).digest();
  const b = crypto.createHash("sha256").update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function isAdmin(): Promise<boolean> {
  return verifySessionValue((await cookies()).get(ADMIN_COOKIE)?.value);
}

/** Вызывать в начале каждой страницы и server action админки */
export async function requireAdmin() {
  if (!(await isAdmin())) redirect("/admin/login");
}

export const SESSION_TTL_SEC = TTL_SEC;
