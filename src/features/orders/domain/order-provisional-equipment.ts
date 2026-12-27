/** Pendências declaradas, nunca valores fictícios do catálogo ou evidências. */
export const PROVISIONAL_TEXT = "Não informado";
export const PROVISIONAL_FIELDS = [
  "equipment_type_id", "equipment_brand_id", "equipment_model_id", "serial_number",
  "accessories", "equipment_condition", "photo_label", "photo_equipment", "receipt",
] as const;
export type ProvisionalField = typeof PROVISIONAL_FIELDS[number] | `technical:${string}`;
type Form = Record<string, any>;
type Photo = { kind?: string };
type Technical = { technical_field_id: string; technical_field?: { field_key?: string; is_active?: boolean } };
type Rules = { fields: Record<string, {mode?: string}>; photos: Record<string, {mode?: string}> };
export function readProvisionalFields(value: unknown): ProvisionalField[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((field): field is ProvisionalField =>
    typeof field === "string" && (PROVISIONAL_FIELDS.includes(field as typeof PROVISIONAL_FIELDS[number]) ||
      /^technical:[0-9a-f-]{36}$/i.test(field))))];
}
const FIELD_LABELS: Record<string, string> = {
  equipment_type_id: "tipo", equipment_brand_id: "marca", equipment_model_id: "modelo", serial_number: "número de série",
  accessories: "acessórios", equipment_condition: "condição", photo_label: "foto da etiqueta", photo_equipment: "registros do sintoma",
};

/** Texto do histórico da OS quando o recebimento físico é confirmado pelo fluxo Preencher equipamento. */
export function receiptHistoryNote(pendingFields: unknown): string {
  const labels = readProvisionalFields(pendingFields)
    .filter(field => field !== "receipt")
    .map(field => field.startsWith("technical:") ? "dados técnicos" : FIELD_LABELS[field])
    .filter((label, index, all): label is string => Boolean(label) && all.indexOf(label) === index);
  return labels.length
    ? `Recebimento físico confirmado. Equipamento preenchido: ${labels.join(", ")}.`
    : "Recebimento físico confirmado.";
}

export function isMissing(value: unknown) { return value == null || String(value).trim() === ""; }
export function hasRealPhoto(images: Photo[], kind: "label" | "equipment") {
  return images.some(image => kind === "label" ? image.kind === "label" :
    image.kind === "equipment" || image.kind == null);
}
export function collectProvisionalFields(form: Form, rules: Rules, images: Photo[], technical: Technical[], showSerial: boolean): ProvisionalField[] {
  if (isMissing(form.equipment_type_id)) return [];
  const result = new Set<ProvisionalField>(["receipt"]);
  for (const field of ["equipment_brand_id", "equipment_model_id", "accessories"] as const) {
    if (rules.fields[field]?.mode !== "hidden" && isMissing(form[field])) result.add(field);
  }
  if ((showSerial || rules.fields.serial_number?.mode === "required") && isMissing(form.serial_number)) result.add("serial_number");
  for (const relation of technical) {
    if (relation.technical_field?.is_active === false || relation.technical_field?.field_key === "numero_serie") continue;
    if (isMissing(form.technicalValues?.[relation.technical_field_id])) result.add(`technical:${relation.technical_field_id}`);
  }
  if (rules.photos.label?.mode !== "hidden" && !hasRealPhoto(images, "label")) result.add("photo_label");
  if (rules.photos.equipment?.mode !== "hidden" && !hasRealPhoto(images, "equipment")) result.add("photo_equipment");
  return [...result];
}
export function normalizeProvisionalFields(form: Form, images: Photo[], technical: Technical[]): ProvisionalField[] {
  const fields = readProvisionalFields(form.equipment_provisional_fields).filter(field => {
    if (field === "receipt") return true;
    if (field === "photo_label") return !hasRealPhoto(images, "label");
    if (field === "photo_equipment") return !hasRealPhoto(images, "equipment");
    if (field.startsWith("technical:")) { const id = field.slice(10); return technical.some(item => item.technical_field_id === id) && isMissing(form.technicalValues?.[id]); }
    return isMissing(form[field]);
  });
  return fields.length ? [...new Set<ProvisionalField>([...fields, "receipt"])] : [];
}
export function hasPendingEquipment(order: Form): boolean {
  return readProvisionalFields(order.equipment_provisional_fields).length > 0 && !order.equipment_received_at;
}
export function fieldIsProvisional(form: Form, field: ProvisionalField): boolean {
  return readProvisionalFields(form.equipment_provisional_fields).includes(field);
}
export function toggleProvisionalField(fields: unknown, field: ProvisionalField): ProvisionalField[] {
  const current = readProvisionalFields(fields);
  return current.includes(field) ? current.filter(item => item !== field) : [...current, field];
}
