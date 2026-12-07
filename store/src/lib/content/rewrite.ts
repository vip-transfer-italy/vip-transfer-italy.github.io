import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { env } from "../env";
import { stripHtml } from "../suppliers/types";

/**
 * Перевод и переписывание карточки товара своими словами (украинский язык)
 * + проверка рисков (бренды, запрещённые товары, медицинские обещания).
 */
export const RewriteSchema = z.object({
  title: z.string().describe("Назва товару українською, 30–80 символів, без брендів, без CAPS і без слів 'топ', 'хіт', 'знижка'"),
  slug: z.string().describe("URL-slug латиницею (транслітерація назви), тільки a-z, 0-9 і дефіси, до 60 символів"),
  description: z.string().describe("Опис українською 2–4 абзаци своїми словами: що це, для чого, переваги, догляд. Тільки факти з вихідних даних"),
  bullets: z.array(z.string()).describe("3–6 коротких характеристик (матеріал, розмір, комплектація) лише з вихідних даних"),
  seoTitle: z.string().describe("SEO title до 60 символів"),
  seoDescription: z.string().describe("Meta description 120–155 символів"),
  variantNames: z.array(z.string()).describe("Переклад назв варіантів українською, у тому ж порядку і тій самій кількості"),
  risk: z.object({
    brandOrTrademark: z.boolean().describe("Чи містить товар чужий бренд, логотип, персонажа, ліцензію (можлива підробка)"),
    restricted: z.boolean().describe("Чи це товар, заборонений або обмежений до продажу в Україні/ЄС: ліки, БАДи, зброя, електронні сигарети, косметика з медичними заявами, дитяче автокрісло тощо"),
    notes: z.string().describe("Коротке пояснення ризиків українською або порожній рядок"),
  }),
});

export type RewriteResult = z.infer<typeof RewriteSchema>;

export interface RewriteInput {
  title: string;
  description: string;
  categoryName?: string;
  brand?: string | null;
  variantNames: string[];
}

const SYSTEM = `Ти — копірайтер українського інтернет-магазину товарів для дому.
Твоє завдання — створити ВЛАСНИЙ текст картки товару українською мовою на основі даних постачальника.

Правила:
- Пиши своїми словами, не перекладай дослівно і не копіюй фрази постачальника.
- Використовуй ЛИШЕ факти з вихідних даних. Не вигадуй характеристики, сертифікати, гарантії, відгуки, рейтинги чи «знижки».
- Без маркетингових перебільшень («найкращий», «№1», «хіт продажів»), без емодзі, без CAPS.
- Не згадуй бренди, назви інших магазинів, AliExpress, CJ, Китай, ціни або терміни доставки.
- Якщо в даних є чужий бренд, персонаж чи логотип, або товар заборонений/обмежений — постав відповідні прапорці в risk.
- Розміри та одиниці — метричні (см, мл, г).`;

let client: Anthropic | null = null;

export function rewriteAvailable(): boolean {
  return Boolean(env().ANTHROPIC_API_KEY);
}

export async function rewriteProduct(input: RewriteInput): Promise<RewriteResult> {
  client ??= new Anthropic({ apiKey: env().ANTHROPIC_API_KEY, maxRetries: 3 });
  const source = [
    `Назва: ${input.title}`,
    input.brand ? `Бренд у фіді: ${input.brand}` : "",
    input.categoryName ? `Категорія: ${input.categoryName}` : "",
    `Варіанти: ${JSON.stringify(input.variantNames)}`,
    `Опис:\n${stripHtml(input.description).slice(0, 6000)}`,
  ]
    .filter(Boolean)
    .join("\n");

  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    // если основная модель откажет по политике безопасности — API сам повторит на резервной
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(RewriteSchema) },
    system: SYSTEM,
    messages: [{ role: "user", content: `Дані постачальника:\n<source>\n${source}\n</source>` }],
  });

  if (response.stop_reason === "refusal") {
    throw new Error("Модель отказалась обрабатывать товар — отправьте его на ручную модерацию");
  }
  if (response.stop_reason === "max_tokens") throw new Error("Ответ модели обрезан (max_tokens)");
  const out = response.parsed_output;
  if (!out) throw new Error("Модель вернула неразборчивый ответ");
  return out;
}

/** Транслитерация для slug, если генерация недоступна (КМУ 2010) */
export function slugify(s: string): string {
  const map: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "h", ґ: "g", д: "d", е: "e", є: "ie", ж: "zh", з: "z", и: "y", і: "i", ї: "i", й: "i",
    к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch",
    ш: "sh", щ: "shch", ь: "", ю: "iu", я: "ia", ы: "y", э: "e", ё: "e", ъ: "",
  };
  return s
    .toLowerCase()
    .split("")
    .map((c) => map[c] ?? c)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}
