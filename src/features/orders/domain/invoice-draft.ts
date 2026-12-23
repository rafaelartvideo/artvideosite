import type { InvoiceSource } from "../infrastructure/order-invoice.gateway";
import type { EquipmentSuggestion } from "./invoice-equipment-match";

/** Nota fiscal escolhida na abertura da OS, aguardando o vínculo definitivo quando a OS for salva. */
export type InvoiceDraft = {
  importId: string;
  accessKey: string;
  model: "55" | "65";
  source: InvoiceSource;
  invoiceNumber: string;
  emitterName: string;
  issueDate: string;
  totalValue: number;
  productIndex: number | null;
  productSnapshot: Record<string, unknown>;
  purchaseDate: string;
  warrantyEndsOn: string;
  exceptionReason: string;
  buyerDocumentMasked: string;
  /** Links temporários do PDF/XML; renovados na hora de anexar. */
  files: { pdfUrl: string; xmlUrl: string };
  /** NFC-e: PDF/XML/imagem anexados manualmente, enviados à OS quando ela for salva. */
  localFiles?: File[];
};

export type WarrantyInvoiceSettings = { enabled: boolean; requirement: "optional" | "required"; defaultMonths: number };

/** Garantia vem da classificação explícita do tipo de atendimento (is_warranty_service), nunca do nome. */
export function isWarrantyServiceType(serviceTypes: Array<{ id: string; is_warranty_service?: boolean | null; is_disposal?: boolean | null; quote_workflow_enabled?: boolean | null }>, serviceTypeId: string) {
  const type = serviceTypes.find(item => item.id === serviceTypeId);
  return Boolean(type && type.is_warranty_service === true && type.is_disposal !== true && type.quote_workflow_enabled !== true);
}

export function shouldOfferInvoiceField(args: {
  settings: Pick<WarrantyInvoiceSettings, "enabled">;
  serviceTypes: Array<{ id: string; is_warranty_service?: boolean | null; is_disposal?: boolean | null; quote_workflow_enabled?: boolean | null }>;
  serviceTypeId: string;
  editing: boolean;
  /** OS aberta em "modo sem aparelho": sem equipamento em mãos não há leitura de nota nem exigência dela. */
  provisional?: boolean;
}) {
  return args.settings.enabled && !args.editing && !args.provisional && isWarrantyServiceType(args.serviceTypes, args.serviceTypeId);
}

/** Mensagem de erro quando a empresa exige a nota e ela não foi apresentada; vazio quando está tudo certo. */
export function invoiceRequirementError(args: {
  offered: boolean; requirement: "optional" | "required"; draft: InvoiceDraft | null;
}) {
  if (!args.offered || args.requirement !== "required" || args.draft) return "";
  return "Esta empresa exige a nota fiscal nos atendimentos de garantia. Leia ou informe a chave de acesso da nota.";
}

type EquipmentForm = {
  equipment_type_id?: string; equipment_brand_id?: string; equipment_model_id?: string;
  equipment_type_search?: string; equipment_brand_search?: string; equipment_model_search?: string;
  serial_number?: string; technicalValues?: Record<string, string>;
};
type Catalog = {
  types: Array<{ id: string; name: string }>;
  brands: Array<{ id: string; name: string; equipment_type_id: string }>;
  models: Array<{ id: string; name: string; equipment_brand_id: string }>;
};
export type Divergence = { field: "type" | "brand" | "model" | "serial"; label: string; current: string; suggested: string };
export type EquipmentApplication = {
  patch: Record<string, unknown>;
  technicalValues: Record<string, string>;
  divergences: Divergence[];
  pending: string[];
};

const norm = (value: unknown) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

/**
 * Calcula o que a nota fiscal altera no formulário do equipamento.
 * Campo já preenchido pelo funcionário só é substituído com `replace: true` (confirmação explícita das divergências).
 * Itens sem correspondência confiável vão para os campos de busca, para o funcionário confirmar ou cadastrar.
 */
export function planEquipmentApplication(
  form: EquipmentForm,
  suggestion: EquipmentSuggestion,
  catalog: Catalog,
  options: { replace: boolean },
): EquipmentApplication {
  const patch: Record<string, unknown> = {};
  const technicalValues: Record<string, string> = {};
  const divergences: Divergence[] = [];
  const pending: string[] = [];
  const nameOf = <T extends { id: string; name: string }>(list: T[], id?: string) => list.find(item => item.id === id)?.name ?? "";

  const hasType = Boolean(form.equipment_type_id);
  const hasBrand = Boolean(form.equipment_brand_id);

  // --- Tipo ---
  let finalTypeId = form.equipment_type_id || "";
  let typeApplied = false;
  if (suggestion.type) {
    const sameType = suggestion.type.id ? suggestion.type.id === form.equipment_type_id : norm(suggestion.type.name) === norm(nameOf(catalog.types, form.equipment_type_id));
    if (hasType && !sameType) {
      divergences.push({ field: "type", label: "Equipamento", current: nameOf(catalog.types, form.equipment_type_id), suggested: suggestion.type.name });
    }
    if (!hasType || (!sameType && options.replace)) {
      typeApplied = true;
      if (suggestion.type.id) {
        finalTypeId = suggestion.type.id;
        patch.equipment_type_id = suggestion.type.id;
        patch.equipment_type_search = "";
      } else {
        finalTypeId = "";
        patch.equipment_type_id = "";
        patch.equipment_type_search = suggestion.type.name;
        pending.push(`Equipamento: ${suggestion.type.name} (selecione ou cadastre)`);
      }
      patch.technicalValues = {};
    } else if (sameType) {
      finalTypeId = form.equipment_type_id || finalTypeId;
    }
  }
  const typeMatchesSuggestion = Boolean(suggestion.type && (suggestion.type.id ? suggestion.type.id === finalTypeId : typeApplied));
  const typeChanged = typeApplied && finalTypeId !== (form.equipment_type_id || "");

  // --- Marca e modelo: só se o tipo final é o da nota (senão a sugestão não se aplica) ---
  let finalBrandId = typeChanged ? "" : form.equipment_brand_id || "";
  if (typeChanged) { patch.equipment_brand_id = ""; patch.equipment_model_id = ""; patch.equipment_brand_search = ""; patch.equipment_model_search = ""; }
  if (suggestion.brand && typeMatchesSuggestion) {
    const currentBrandId = typeChanged ? "" : form.equipment_brand_id || "";
    const sameBrand = suggestion.brand.id ? suggestion.brand.id === currentBrandId : norm(suggestion.brand.name) === norm(nameOf(catalog.brands, currentBrandId));
    if (currentBrandId && !sameBrand) {
      divergences.push({ field: "brand", label: "Marca", current: nameOf(catalog.brands, currentBrandId), suggested: suggestion.brand.name });
    }
    if (!currentBrandId || (!sameBrand && options.replace)) {
      if (suggestion.brand.id) {
        finalBrandId = suggestion.brand.id;
        patch.equipment_brand_id = suggestion.brand.id; patch.equipment_brand_search = ""; patch.equipment_model_id = ""; patch.equipment_model_search = "";
      } else {
        finalBrandId = "";
        patch.equipment_brand_id = ""; patch.equipment_brand_search = suggestion.brand.name; patch.equipment_model_id = ""; patch.equipment_model_search = "";
        pending.push(`Marca: ${suggestion.brand.name} (selecione ou cadastre)`);
      }
    } else if (sameBrand) {
      finalBrandId = currentBrandId;
    }
  } else if (suggestion.brand && !typeMatchesSuggestion && hasBrand) {
    divergences.push({ field: "brand", label: "Marca", current: nameOf(catalog.brands, form.equipment_brand_id), suggested: suggestion.brand.name });
  }
  const brandMatchesSuggestion = Boolean(suggestion.brand && typeMatchesSuggestion && (suggestion.brand.id ? suggestion.brand.id === finalBrandId : !finalBrandId));
  const brandChanged = finalBrandId !== (form.equipment_brand_id || "") || patch.equipment_brand_search !== undefined && patch.equipment_brand_search !== "";

  if (suggestion.model && brandMatchesSuggestion) {
    const currentModelId = brandChanged ? "" : form.equipment_model_id || "";
    const sameModel = suggestion.model.id ? suggestion.model.id === currentModelId : norm(suggestion.model.name) === norm(nameOf(catalog.models, currentModelId));
    if (currentModelId && !sameModel) {
      divergences.push({ field: "model", label: "Modelo", current: nameOf(catalog.models, currentModelId), suggested: suggestion.model.name });
    }
    if (!currentModelId || (!sameModel && options.replace)) {
      if (suggestion.model.id) { patch.equipment_model_id = suggestion.model.id; patch.equipment_model_search = ""; }
      else { patch.equipment_model_id = ""; patch.equipment_model_search = suggestion.model.name; pending.push(`Modelo: ${suggestion.model.name} (selecione ou cadastre)`); }
    }
  } else if (suggestion.model && !brandMatchesSuggestion && suggestion.brand && !finalBrandId && patch.equipment_brand_search) {
    // Marca ainda por cadastrar: o modelo aguarda a marca existir e fica só como indicação.
    pending.push(`Modelo sugerido: ${suggestion.model.name} (depois de cadastrar a marca)`);
  }

  // --- Número de série: só com evidência explícita ---
  if (suggestion.serial?.confident && suggestion.serial.value) {
    const current = String(form.serial_number || "").trim();
    if (current && norm(current) !== norm(suggestion.serial.value)) {
      divergences.push({ field: "serial", label: "Número de série", current, suggested: suggestion.serial.value });
    }
    if (!current || options.replace) patch.serial_number = suggestion.serial.value;
  }

  // --- Campos adicionais configurados para o equipamento ---
  if (typeMatchesSuggestion && suggestion.type?.id && finalTypeId === suggestion.type.id) {
    const existing = typeChanged ? {} : form.technicalValues || {};
    for (const [fieldId, value] of Object.entries(suggestion.technicalValues)) {
      if (!String(existing[fieldId] || "").trim() || options.replace) technicalValues[fieldId] = value;
    }
  }
  return { patch, technicalValues, divergences, pending };
}
