import { Prisma, type ProductStatus } from "@prisma/client";
import { db } from "../db";
import { env, isLocalSupplier } from "../env";
import { log, errMessage } from "../logger";
import { pricingRules, rateFor, getSetting, setSetting } from "../settings";
import { rewriteAvailable, rewriteProduct, slugify, type RewriteResult } from "../content/rewrite";
import { enabledSuppliers, getSupplier, stripHtml, type SupplierProduct, type SupplierAdapter } from "../suppliers";
import { evaluateCandidate, planSync, type ImportFilters } from "./rules";

export function importFilters(supplier: string): ImportFilters {
  const e = env();
  return {
    minRating: e.IMPORT_MIN_RATING,
    minReviews: e.IMPORT_MIN_REVIEWS,
    maxDeliveryDays: isLocalSupplier(supplier) ? Math.max(e.IMPORT_MAX_DELIVERY_DAYS, 14) : e.IMPORT_MAX_DELIVERY_DAYS,
    maxCost: e.IMPORT_MAX_COST_USD,
    processingDays: isLocalSupplier(supplier) ? 0 : e.PROCESSING_DAYS,
    autoPublish: e.IMPORT_AUTO_PUBLISH,
    requireRating: supplier === "cj",
    useRrp: (supplier === "yml" && e.YML_USE_RRC) || (supplier === "otd" && e.OTD_USE_RRC),
  };
}

async function uniqueSlug(base: string): Promise<string> {
  const clean = base || "tovar";
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? clean : `${clean}-${i + 1}`;
    if (!(await db.product.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
  return `${clean}-${Date.now().toString(36)}`;
}

export type ImportOutcome =
  | { status: "created"; productId: string; productStatus: ProductStatus; reasons: string[] }
  | { status: "exists"; productId: string }
  | { status: "skipped"; reasons: string[] }
  | { status: "not_found" };

/**
 * Импорт одного товара: проверка критериев → генерация текста → цены → сохранение.
 * Используется и автоимпортом, и ручным импортом из админки.
 */
export async function importProduct(
  supplierId: string,
  supplierProductId: string,
  opts: { categoryId?: string | null; manual?: boolean; prefetched?: SupplierProduct } = {},
): Promise<ImportOutcome> {
  const existing = await db.product.findUnique({
    where: { supplier_supplierProductId: { supplier: supplierId, supplierProductId } },
    select: { id: true },
  });
  if (existing) return { status: "exists", productId: existing.id };

  const supplier = getSupplier(supplierId);
  const sp = opts.prefetched ?? (await supplier.getProduct(supplierProductId));
  if (!sp) return { status: "not_found" };

  const rules = pricingRules(supplierId);
  const fx = await rateFor(sp.currency);
  const decision = evaluateCandidate(sp, fx, rules, importFilters(supplierId));
  if (decision.action === "skip") {
    if (opts.manual) {
      await log.info({ action: "import.manual", entity: "supplier_product", entityId: `${supplierId}:${supplierProductId}`, message: `Не подходит: ${decision.reasons.join("; ")}` });
    }
    return { status: "skipped", reasons: decision.reasons };
  }

  const reasons = [...decision.reasons];
  let content: RewriteResult | null = null;
  if (rewriteAvailable()) {
    try {
      content = await rewriteProduct({
        title: sp.title,
        description: sp.description,
        categoryName: sp.categoryName,
        brand: sp.brand,
        variantNames: sp.variants.map((v) => v.name),
      });
      if (content.risk.brandOrTrademark) reasons.push(`возможен бренд/товарный знак: ${content.risk.notes}`);
      if (content.risk.restricted) reasons.push(`возможно ограниченный товар: ${content.risk.notes}`);
    } catch (err) {
      reasons.push(`текст не сгенерирован: ${errMessage(err)}`);
      await log.warn({ action: "import.rewrite", entity: "supplier_product", entityId: `${supplierId}:${supplierProductId}`, message: errMessage(err) });
    }
  } else {
    reasons.push("ANTHROPIC_API_KEY не задан — текст поставщика не переписан");
  }
  const status: ProductStatus = reasons.length ? "MODERATION" : "ACTIVE";
  const sellableIds = new Map(decision.sellable.map((s) => [s.variant.id, s.price]));
  const shipping = sp.shipping!;
  const procDays = importFilters(supplierId).processingDays;
  const slug = await uniqueSlug(slugify(content?.slug || sp.title));
  const variantNames = content?.variantNames?.length === sp.variants.length ? content.variantNames : sp.variants.map((v) => v.name);

  const product = await db.product.create({
    data: {
      slug,
      supplier: supplierId,
      supplierProductId: sp.id,
      status,
      moderationNote: reasons.length ? reasons.join("\n") : null,
      title: content?.title ?? sp.title,
      description: content?.description ?? stripHtml(sp.description),
      bullets: content?.bullets ?? [],
      seoTitle: content?.seoTitle,
      seoDescription: content?.seoDescription,
      originalTitle: sp.title,
      originalDescription: sp.description.slice(0, 20000),
      images: sp.images.slice(0, 10),
      categoryId: opts.categoryId ?? null,
      brand: sp.brand ?? null,
      costCurrency: sp.currency,
      shippingCost: new Prisma.Decimal(shipping.cost),
      deliveryDaysMin: shipping.daysMin + procDays,
      deliveryDaysMax: shipping.daysMax + procDays,
      logisticName: shipping.logisticName,
      shippingPaidByBuyer: shipping.paidByBuyer ?? false,
      rating: sp.rating != null ? new Prisma.Decimal(sp.rating) : null,
      reviewsCount: sp.reviewsCount ?? 0,
      priceFrom: Math.min(...decision.sellable.map((s) => s.price.price)),
      lastSyncedAt: new Date(),
      variants: {
        create: sp.variants.map((v, i) => {
          const pr = sellableIds.get(v.id);
          return {
            supplierVariantId: v.id,
            name: variantNames[i] ?? v.name,
            sku: v.sku,
            image: v.image,
            cost: new Prisma.Decimal(v.cost),
            price: pr?.price ?? 0,
            stock: v.stock,
            active: Boolean(pr),
          };
        }),
      },
    },
  });

  await log.info({
    action: opts.manual ? "import.manual" : "import.auto",
    entity: "product",
    entityId: product.id,
    message: `Импортирован «${product.title}» (${supplier.displayName}) → ${status}${reasons.length ? `: ${reasons.join("; ")}` : ""}`,
  });
  return { status: "created", productId: product.id, productStatus: status, reasons };
}

const SEEN_LIMIT = 5000;

/** Автоимпорт: поиск у поставщиков по ключевым словам категорий и критериям из .env */
export async function runAutoImport() {
  const e = env();
  const categories = await db.category.findMany({ orderBy: { sortOrder: "asc" } });
  let created = 0;
  let checked = 0;
  const limit = e.IMPORT_MAX_PER_RUN;

  for (const supplier of enabledSuppliers()) {
    const seenKey = `import.seen.${supplier.id}`;
    const seen = new Set((await getSetting<string[]>(seenKey)) ?? []);
    try {
      const candidates = await collectCandidates(supplier, categories);
      for (const c of candidates) {
        if (created >= limit) break;
        if (seen.has(c.id)) continue;
        checked++;
        try {
          const r = await importProduct(supplier.id, c.id, { categoryId: c.categoryId });
          if (r.status === "created") created++;
          seen.add(c.id);
        } catch (err) {
          await log.error({ action: "import.auto", entity: "supplier_product", entityId: `${supplier.id}:${c.id}`, message: errMessage(err), alert: false });
        }
      }
    } catch (err) {
      await log.error({ action: "import.auto", message: `${supplier.displayName}: ${errMessage(err)}` });
    }
    await setSetting(seenKey, [...seen].slice(-SEEN_LIMIT));
  }
  return { checked, created };
}

async function collectCandidates(supplier: SupplierAdapter, categories: Array<{ id: string; keywords: string[]; supplierCategoryId: string | null }>) {
  const out: Array<{ id: string; categoryId: string | null }> = [];
  if (isLocalSupplier(supplier.id)) {
    // фид местного поставщика уже ограничен категориями из YML_CATEGORY_IDS — распределяем по ключевым словам
    for (let page = 1; page <= 50; page++) {
      const list = await supplier.search({ page, pageSize: 200 });
      if (!list.length) break;
      for (const p of list) {
        const t = p.title.toLowerCase();
        const cat = categories.find((c) => c.keywords.some((k) => t.includes(k.toLowerCase())));
        out.push({ id: p.id, categoryId: cat?.id ?? null });
      }
    }
    return out;
  }
  for (const cat of categories) {
    for (const kw of cat.keywords.filter((k) => /^[\x20-\x7e]+$/.test(k))) {
      const list = await supplier.search({ keyword: kw, categoryId: cat.supplierCategoryId ?? undefined, page: 1, pageSize: 20 });
      for (const p of list) out.push({ id: p.id, categoryId: cat.id });
    }
  }
  return out;
}

/** Синхронизация цен и наличия всех товаров */
export async function runSync() {
  let updated = 0;
  let deactivated = 0;
  let reactivated = 0;
  let failed = 0;

  for (const supplier of enabledSuppliers()) {
    const products = await db.product.findMany({
      where: { supplier: supplier.id, status: { not: "REJECTED" } },
      include: { variants: true },
    });
    if (!products.length) continue;
    const rules = pricingRules(supplier.id);
    const filters = importFilters(supplier.id);

    let bulk: Map<string, SupplierProduct | null> | null = null;
    if (supplier.getProductsBulk) {
      try {
        bulk = await supplier.getProductsBulk(products.map((p) => p.supplierProductId));
      } catch (err) {
        // фид недоступен — НЕ снимаем товары с продажи, только тревога
        await log.error({ action: "sync.supplier", message: `${supplier.displayName}: ${errMessage(err)} — синхронизация пропущена` });
        continue;
      }
    }

    for (const p of products) {
      try {
        const fresh = bulk ? (bulk.get(p.supplierProductId) ?? null) : await supplier.getProduct(p.supplierProductId);
        const fx = await rateFor(p.costCurrency);
        const plan = planSync(
          p.status,
          p.variants.map((v) => ({ id: v.id, supplierVariantId: v.supplierVariantId, price: v.price, stock: v.stock, active: v.active, cost: Number(v.cost) })),
          fresh,
          fx,
          rules,
          { maxDeliveryDays: filters.maxDeliveryDays, processingDays: filters.processingDays, useRrp: filters.useRrp },
        );
        const activePrices = plan.variantUpdates.filter((v) => v.active).map((v) => v.price);
        await db.$transaction([
          ...plan.variantUpdates.map((v) =>
            db.variant.update({ where: { id: v.id }, data: { cost: new Prisma.Decimal(v.cost), price: v.price, stock: v.stock, active: v.active } }),
          ),
          db.product.update({
            where: { id: p.id },
            data: {
              lastSyncedAt: new Date(),
              priceFrom: activePrices.length ? Math.min(...activePrices) : p.priceFrom,
              ...(plan.productStatus ? { status: plan.productStatus, moderationNote: plan.note } : {}),
              ...(plan.shipping
                ? {
                    shippingCost: new Prisma.Decimal(plan.shipping.cost),
                    deliveryDaysMin: plan.shipping.daysMin + filters.processingDays,
                    deliveryDaysMax: plan.shipping.daysMax + filters.processingDays,
                    logisticName: plan.shipping.logisticName,
                    shippingPaidByBuyer: plan.shipping.paidByBuyer ?? false,
                  }
                : {}),
            },
          }),
        ]);
        updated++;
        if (plan.productStatus && plan.productStatus !== p.status) {
          if (plan.productStatus === "INACTIVE") deactivated++;
          else reactivated++;
          await log.info({ action: "sync.status", entity: "product", entityId: p.id, message: `«${p.title}»: ${p.status} → ${plan.productStatus}${plan.note ? ` (${plan.note})` : ""}` });
        }
        for (const w of plan.warnings) {
          await log.warn({ action: "sync.price_jump", entity: "product", entityId: p.id, message: `«${p.title}»: ${w}` });
        }
      } catch (err) {
        failed++;
        await log.error({ action: "sync.product", entity: "product", entityId: p.id, message: errMessage(err), alert: false });
      }
    }
    if (failed > 0 && failed >= products.length / 2) {
      await log.error({ action: "sync.supplier", message: `${supplier.displayName}: не удалось синхронизировать ${failed} из ${products.length} товаров` });
    }
  }
  return { updated, deactivated, reactivated, failed };
}

/** Ссылка или id товара поставщика → id (otd.com.ua/product/1234 → 1234) */
export function normalizeRef(supplier: string, ref: string): string {
  const r = ref.trim();
  if (supplier === "otd") return r.match(/product\/(\d+)/)?.[1] ?? r;
  if (supplier === "cj" && r.startsWith("http")) return r.match(/[-/]p?([0-9A-F]{8}-[0-9A-F-]{20,}|\d{10,})/i)?.[1] ?? r;
  return r;
}

/** Импорт списка товаров (ручной выбор). Категория — по ключевым словам в названии, если не указана */
export async function importList(supplierId: string, refs: string[], categoryId: string | null = null) {
  const categories = await db.category.findMany({ orderBy: { sortOrder: "asc" } });
  const result = { created: 0, exists: 0, rejected: 0, notFound: 0, errors: 0, details: [] as string[] };
  for (const raw of refs) {
    const id = normalizeRef(supplierId, raw);
    if (!id) continue;
    try {
      const sp = await getSupplier(supplierId).getProduct(id);
      if (!sp) {
        result.notFound++;
        result.details.push(`${id}: не найден у поставщика`);
        continue;
      }
      const t = sp.title.toLowerCase();
      const cat = categoryId ?? categories.find((c) => c.keywords.some((k) => t.includes(k.toLowerCase())))?.id ?? null;
      const r = await importProduct(supplierId, id, { manual: true, categoryId: cat, prefetched: sp });
      if (r.status === "created") result.created++;
      else if (r.status === "exists") result.exists++;
      else if (r.status === "not_found") result.notFound++;
      else {
        result.rejected++;
        result.details.push(`${id}: ${r.reasons.join("; ")}`);
      }
    } catch (err) {
      result.errors++;
      result.details.push(`${id}: ${errMessage(err)}`);
    }
  }
  await log.info({
    action: "import.list",
    message: `Импорт списка (${supplierId}): создано ${result.created}, уже были ${result.exists}, не прошли ${result.rejected}, не найдено ${result.notFound}, ошибок ${result.errors}${result.details.length ? `\n${result.details.slice(0, 30).join("\n")}` : ""}`,
  });
  if (result.errors) await log.error({ action: "import.list", message: `Импорт списка: ${result.errors} ошибок (подробности в журнале)` });
  return result;
}
