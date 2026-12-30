import type {StatusTone} from "@/shared/domain/status-tone";

export type DirectModel = "65" | "57";
export type DirectAddress = { street: string; number: string; district: string; city: string; uf: string; municipality: string; postal_code: string; complement?: string; foreign?: boolean; country_code?: string; country?: string };
export type DirectDocument = {
  id: string; model: DirectModel; environment: 1 | 2; state: string; series: string; commercial: any; totalCents: number;
  profileId: string | number; profileVersion: string | number; number: string | null; accessKey: string | null; protocol: string | null;
  errorCode: string | null; message: string | null; event: { kind: "cancel" | "correct"; state: string; text: string | null } | null;
  authorizedAt: string | null; createdAt: string; updatedAt: string; sourceType: "pdv" | "sale" | null; sourceId: string | null;
};
export type DirectReadiness = {
  ready: boolean; issues: string[]; series: string[];
  profiles: { id: string | number; version: string | number; catalogCode: string | null; label: string }[];
  treatments: { id: string; label: string; appliesTo: string; cst: string | null; rate: string | null }[];
  correctionFields: unknown[];
  productionIssueEnabled: boolean;
};

export const emptyAddress = (): DirectAddress => ({ street: "", number: "", district: "", city: "", uf: "", municipality: "", postal_code: "" });
export const modelName = (model: DirectModel) => model === "65" ? "NFC-e" : "CT-e";
export const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Valor digitado ("10.5") em centavos; vazio ou inválido vira zero. */
export const toCents = (value: string) => {
  const match = /^(\d{1,11})(?:\.(\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : 0;
};

const STATES: Record<string, [string, StatusTone]> = {
  creating: ["Criando", "progress"], create_uncertain: ["Criação inconclusiva", "review"], create_rejected: ["Dados recusados", "danger"],
  draft: ["Rascunho", "neutral"], editing: ["Gravando", "progress"], edit_uncertain: ["Alteração inconclusiva", "review"],
  validating: ["Validando", "progress"], validated: ["Validada", "progress"], validation_rejected: ["Validação rejeitada", "danger"], validation_unknown: ["Validação inconclusiva", "review"],
  issuing: ["Transmitindo", "progress"], issue_uncertain: ["Envio inconclusivo", "review"], queued: ["Na fila", "waiting"], processing: ["Processando", "waiting"],
  authorized: ["Autorizada", "success"], rejected: ["Rejeitada", "danger"], cancelled: ["Cancelada", "danger"], discarded: ["Descartada", "neutral"],
};
// CT-e é masculino: os mesmos estados, com a concordância do modelo.
const CTE_LABELS: Record<string, string> = { validated: "Validado", authorized: "Autorizado", rejected: "Rejeitado", cancelled: "Cancelado", discarded: "Descartado" };
export const directState = (state: string, model?: string): [string, StatusTone] => {
  const [label, tone] = STATES[state] ?? ["Em revisão", "review"];
  return [(model === "57" && CTE_LABELS[state]) || label, tone];
};
export const EDITABLE_STATES = ["draft", "validated", "validation_rejected", "validation_unknown", "create_rejected"];
export const DISCARDABLE_STATES = [...EDITABLE_STATES, "create_uncertain", "edit_uncertain"];
