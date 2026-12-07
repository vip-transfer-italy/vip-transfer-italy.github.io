import { env } from "../env";
import { cjSupplier } from "./cj";
import { mockSupplier } from "./mock";
import { ymlSupplier } from "./yml";
import { otdSupplier } from "./otd";
import type { SupplierAdapter } from "./types";

const all: Record<string, SupplierAdapter> = { cj: cjSupplier, yml: ymlSupplier, otd: otdSupplier, mock: mockSupplier };

export function getSupplier(id: string): SupplierAdapter {
  const s = all[id];
  if (!s) throw new Error(`Неизвестный поставщик: ${id}`);
  return s;
}

export function enabledSuppliers(): SupplierAdapter[] {
  return env().SUPPLIERS.map(getSupplier);
}

export * from "./types";
