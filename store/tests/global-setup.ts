import { execSync } from "node:child_process";

/** Перед тестами: применить миграции к тестовой БД (данные очищаются в setup.ts перед каждым тестом) */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://shop:shop@localhost:5432/shop_test";
  execSync("npx prisma migrate deploy", {
    env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: "1" },
    stdio: "pipe",
  });
}
