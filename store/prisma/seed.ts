import { PrismaClient } from "@prisma/client";

/**
 * Начальные категории (ниша: товары для дома).
 * keywords: английские — для поиска в CJ, украинские — для распределения товаров из YML-фида.
 * Товары НЕ создаются — только реальные товары поставщиков через импорт.
 */
const db = new PrismaClient();

const categories = [
  { slug: "blekaut", name: "Світло без світла", keywords: ["power bank", "rechargeable lamp", "павербанк", "повербанк", "акумулятор", "акумуляторн", "аварійн", "ліхтар", "сонячн", "радіоприймач", "електроковдр"] },
  { slug: "novyi-rik", name: "Новий рік", keywords: ["christmas lights", "fairy lights", "гірлянд", "новорічн", "ялин", "різдв", "сніжин", "свічк"] },
  { slug: "kukhnia", name: "Кухня", keywords: ["kitchen organizer", "silicone kitchen", "kitchen gadget", "кухн", "сковор", "ніж", "дошка"] },
  { slug: "zberihannia", name: "Зберігання та порядок", keywords: ["storage box", "drawer organizer", "органайзер", "зберіган", "контейнер", "кошик"] },
  { slug: "vanna", name: "Ванна кімната", keywords: ["bathroom accessories", "shower organizer", "ванн", "душ", "рушник"] },
  { slug: "osvitlennia", name: "Освітлення та нічники", keywords: ["led night light", "motion sensor light", "світильник", "лампа", "нічник", "проєктор", "проектор"] },
  { slug: "dekor", name: "Декор і текстиль", keywords: ["home decor", "cushion cover", "декор", "ваза", "подушк", "плед"] },
  { slug: "prybyrannia", name: "Прибирання", keywords: ["cleaning brush", "spin mop", "швабр", "щітк", "прибиран", "серветк"] },
];

for (const [i, c] of categories.entries()) {
  await db.category.upsert({
    where: { slug: c.slug },
    create: { ...c, sortOrder: i },
    update: { name: c.name, keywords: c.keywords, sortOrder: i },
  });
}
console.log(`Категорий: ${categories.length}`);
await db.$disconnect();
