"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ADMIN_COOKIE, SESSION_TTL_SEC, checkPassword, createSessionValue, requireAdmin } from "@/lib/admin-auth";
import { log, errMessage } from "@/lib/logger";
import { runJob } from "@/lib/jobs";
import { importList, importProduct, normalizeRef } from "@/lib/services/catalog";
import { markShipped, retryFulfillment } from "@/lib/services/fulfillment";
import { jobs } from "@/worker/jobs";

const failed = new Map<string, number[]>();

export async function login(formData: FormData) {
  const ip = "global";
  const now = Date.now();
  const recent = (failed.get(ip) ?? []).filter((t) => now - t < 15 * 60_000);
  if (recent.length >= 10) redirect("/admin/login?e=locked");
  if (!checkPassword(String(formData.get("password") ?? ""))) {
    failed.set(ip, [...recent, now]);
    await log.warn({ action: "admin.login_failed", message: "Неверный пароль админки", alert: recent.length >= 4 });
    redirect("/admin/login?e=1");
  }
  (await cookies()).set(ADMIN_COOKIE, createSessionValue(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SEC,
  });
  redirect("/admin");
}

export async function logout() {
  (await cookies()).delete(ADMIN_COOKIE);
  redirect("/admin/login");
}

export async function approveProduct(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id"));
  const p = await db.product.findUniqueOrThrow({ where: { id }, include: { variants: true } });
  if (!p.variants.some((v) => v.active && v.price > 0)) {
    redirect(`/admin/products?status=MODERATION&msg=${encodeURIComponent("Нет продаваемых вариантов (маржа/наличие) — нельзя опубликовать")}`);
  }
  await db.product.update({ where: { id }, data: { status: "ACTIVE", moderationNote: null } });
  await log.info({ action: "admin.approve", entity: "product", entityId: id, message: `Опубликован «${p.title}»` });
  revalidatePath("/admin/products");
}

export async function rejectProduct(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id"));
  await db.product.update({ where: { id }, data: { status: "REJECTED" } });
  await log.info({ action: "admin.reject", entity: "product", entityId: id, message: "Товар отклонён" });
  revalidatePath("/admin/products");
}

export async function setProductStatus(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id"));
  const status = String(formData.get("status")) as "ACTIVE" | "INACTIVE" | "MODERATION" | "REJECTED";
  await db.product.update({ where: { id }, data: { status } });
  await log.info({ action: "admin.product_status", entity: "product", entityId: id, message: `Статус → ${status}` });
  revalidatePath(`/admin/products/${id}`);
}

export async function saveProduct(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id"));
  const bullets = String(formData.get("bullets") ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  const categoryId = String(formData.get("categoryId") ?? "") || null;
  await db.product.update({
    where: { id },
    data: {
      title: String(formData.get("title")).trim(),
      description: String(formData.get("description")).trim(),
      seoTitle: String(formData.get("seoTitle") ?? "").trim() || null,
      seoDescription: String(formData.get("seoDescription") ?? "").trim() || null,
      bullets,
      categoryId,
    },
  });
  await log.info({ action: "admin.product_edit", entity: "product", entityId: id, message: "Карточка отредактирована вручную" });
  redirect(`/admin/products/${id}?saved=1`);
}

export async function manualImport(formData: FormData) {
  await requireAdmin();
  const supplier = String(formData.get("supplier"));
  const refs = String(formData.get("ref") ?? "").split(/[\s,;]+/).filter(Boolean);
  const categoryId = String(formData.get("categoryId") ?? "") || null;
  let msg: string;
  if (refs.length > 1) {
    const r = await importList(supplier, refs.slice(0, 100), categoryId);
    msg = `Создано ${r.created}, уже были ${r.exists}, не прошли проверки ${r.rejected}, не найдено ${r.notFound}, ошибок ${r.errors}. Новые товары — в «Модерации».${r.details.length ? " " + r.details.slice(0, 5).join(" · ") : ""}`;
    redirect(`/admin/import?msg=${encodeURIComponent(msg)}`);
  }
  const ref = normalizeRef(supplier, refs[0] ?? "");
  try {
    const r = await importProduct(supplier, ref, { manual: true, categoryId });
    msg =
      r.status === "created" ? `Импортирован (${r.productStatus})${r.reasons.length ? ": " + r.reasons.join("; ") : ""}`
      : r.status === "exists" ? "Товар уже есть в каталоге"
      : r.status === "not_found" ? "Товар не найден у поставщика"
      : `Не подходит по критериям: ${r.reasons.join("; ")}`;
    if (r.status === "created" || r.status === "exists") redirect(`/admin/products/${r.productId}?msg=${encodeURIComponent(msg)}`);
  } catch (err) {
    if ((err as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw err;
    msg = `Ошибка: ${errMessage(err)}`;
  }
  redirect(`/admin/import?msg=${encodeURIComponent(msg)}`);
}

export async function runJobNow(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("job"));
  if (!jobs[name]) throw new Error("unknown job");
  // долгие задачи запускаем в фоне, результат — в журнале
  void runJob(name, jobs[name][1], jobs[name][0]);
  redirect(`/admin/import?msg=${encodeURIComponent(`Задача «${name}» запущена, результат — в журнале`)}`);
}

export async function retryOrder(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id"));
  await retryFulfillment(id);
  redirect(`/admin/orders/${id}`);
}

export async function setTracking(formData: FormData) {
  await requireAdmin();
  const soId = String(formData.get("soId"));
  const orderId = String(formData.get("orderId"));
  const ttn = String(formData.get("ttn") ?? "").trim();
  const carrier = String(formData.get("carrier") ?? "").trim() || undefined;
  if (ttn.length < 6) redirect(`/admin/orders/${orderId}?msg=${encodeURIComponent("Слишком короткий трек-номер")}`);
  const so = await db.supplierOrder.findUniqueOrThrow({ where: { id: soId } });
  if (so.status === "PENDING" || so.status === "FAILED") {
    await db.supplierOrder.update({ where: { id: soId }, data: { status: "ORDERED", orderedAt: new Date(), supplierOrderId: so.supplierOrderId ?? "manual" } });
  }
  await markShipped(soId, ttn, carrier);
  redirect(`/admin/orders/${orderId}`);
}

export async function setOrderStatus(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id"));
  const status = String(formData.get("status")) as Prisma.OrderUpdateInput["status"];
  await db.order.update({ where: { id }, data: { status } });
  await log.info({ action: "admin.order_status", entity: "order", entityId: id, message: `Статус вручную → ${status}` });
  redirect(`/admin/orders/${id}`);
}

export async function resolveLog(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (id === "all") await db.actionLog.updateMany({ where: { level: "error", resolved: false }, data: { resolved: true } });
  else await db.actionLog.update({ where: { id }, data: { resolved: true } });
  revalidatePath("/admin/logs");
}
