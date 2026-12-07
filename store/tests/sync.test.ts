import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { mockState } from "@/lib/suppliers/mock";
import { runAutoImport, runSync } from "@/lib/services/catalog";
import { importMock } from "./helpers";

describe("синхронизация цен и наличия (с БД)", () => {
  it("пересчитывает цену после изменения закупки у поставщика", async () => {
    const p = await importMock("MOCK-2");
    const before = p.variants[0].price;
    mockState.products.get("MOCK-2")!.variants[0].cost += 3;
    const r = await runSync();
    expect(r.failed).toBe(0);
    const v = await db.variant.findUniqueOrThrow({ where: { id: p.variants[0].id } });
    expect(v.price).toBeGreaterThan(before);
    expect(Number(v.cost)).toBeCloseTo(Number(p.variants[0].cost) + 3);
  });

  it("снимает с продажи товар, которого больше нет у поставщика, и возвращает при появлении", async () => {
    const p = await importMock("MOCK-3");
    const saved = mockState.products.get("MOCK-3")!;
    mockState.products.delete("MOCK-3");
    await runSync();
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("INACTIVE");
    mockState.products.set("MOCK-3", saved);
    await runSync();
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("ACTIVE");
  });

  it("автоимпорт добавляет только товары, прошедшие критерии", async () => {
    await db.category.create({ data: { slug: "kitchen", name: "Кухня", keywords: ["kitchen organizer"] } });
    const r = await runAutoImport();
    expect(r.created).toBeGreaterThan(0);
    const all = await db.product.findMany();
    // MOCK-4/8/12: рейтинг 4.1 < 4.5; MOCK-5/10: доставка 35 дней > 25
    const ids = all.map((p) => p.supplierProductId);
    for (const bad of ["MOCK-4", "MOCK-8", "MOCK-5", "MOCK-10"]) expect(ids).not.toContain(bad);
    // повторный запуск не создаёт дубликаты
    const again = await runAutoImport();
    expect(again.created).toBe(0);
  });
});
