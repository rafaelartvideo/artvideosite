import { generateUniqueSlug } from "@/shared/infrastructure/unique-slug.repository";
import {
  createEquipmentBrand,
  createEquipmentModel,
  createEquipmentType,
  findEquipmentBrandByName,
  findEquipmentModelByName,
  findEquipmentTypeByName,
} from "../infrastructure/orders-catalog.repository";

export type CatalogEntryKind = "type" | "brand" | "model";
export type CatalogEntryResult = { record: any; created: boolean };

const clean = (value: string) => value.trim().replace(/\s+/g, " ");

function friendly(error: unknown): Error {
  const raw = error && typeof error === "object" ? `${(error as any).message || ""} ${(error as any).details || ""}` : String(error || "");
  if (/duplicate|23505|uidx/i.test(raw)) return new Error("Já existe um cadastro com este nome.");
  if (/permission|42501|row-level/i.test(raw)) return new Error("Você não tem permissão para cadastrar equipamentos.");
  return new Error("Não foi possível cadastrar. Tente novamente.");
}

/**
 * Cadastro direto pelo input do formulário da OS (sem abrir o formulário completo de equipamento).
 * Idempotente: se o nome já existe naquele nível, devolve o cadastro existente em vez de duplicar.
 */
export async function createCatalogEntryByName(args: { kind: CatalogEntryKind; name: string; typeId?: string; brandId?: string }): Promise<CatalogEntryResult> {
  const name = clean(args.name);
  if (!name) throw new Error("Informe o nome para cadastrar.");
  try {
    if (args.kind === "type") {
      const existing = await findEquipmentTypeByName(name);
      if (existing.error) throw existing.error;
      if (existing.data) return { record: existing.data, created: false };
      const result = await createEquipmentType({ name, slug: await generateUniqueSlug("equipment_types", name), is_active: true, sort_order: 0 });
      if (result.error || !result.data) throw result.error || new Error("Equipamento não foi cadastrado.");
      return { record: result.data, created: true };
    }
    if (args.kind === "brand") {
      if (!args.typeId) throw new Error("Selecione o equipamento antes de cadastrar a marca.");
      const existing = await findEquipmentBrandByName(args.typeId, name);
      if (existing.error) throw existing.error;
      if (existing.data) return { record: existing.data, created: false };
      const result = await createEquipmentBrand({ name, slug: await generateUniqueSlug("equipment_brands", name), equipment_type_id: args.typeId, is_active: true, sort_order: 0 });
      if (result.error || !result.data) throw result.error || new Error("Marca não foi cadastrada.");
      return { record: result.data, created: true };
    }
    if (!args.brandId) throw new Error("Selecione a marca antes de cadastrar o modelo.");
    const modelName = name.toLocaleUpperCase("pt-BR");
    const existing = await findEquipmentModelByName(args.brandId, modelName);
    if (existing.error) throw existing.error;
    if (existing.data) return { record: existing.data, created: false };
    const result = await createEquipmentModel({ name: modelName, slug: await generateUniqueSlug("equipment_models", modelName), equipment_brand_id: args.brandId, is_active: true, sort_order: 0 });
    if (result.error || !result.data) throw result.error || new Error("Modelo não foi cadastrado.");
    return { record: result.data, created: true };
  } catch (error) {
    if (error instanceof Error && !(error as any).code && !(error as any).details) throw error;
    throw friendly(error);
  }
}
