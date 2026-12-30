// Estados da atualização da VPS apresentados à administração da Union. Regras puras.
export type UpdateState = "pending" | "waiting_window" | "downloading" | "verifying" | "checking" | "backing_up" | "migrating" | "installing"
  | "validating" | "done" | "failed" | "rolling_back" | "rolled_back" | "cancelled";
export const UPDATE_LABEL: Record<UpdateState, string> = {
  pending: "Na fila", waiting_window: "Aguardando janela sem chamadas", downloading: "Baixando", verifying: "Validando assinatura",
  checking: "Verificando compatibilidade", backing_up: "Criando backup", migrating: "Migrando", installing: "Instalando",
  validating: "Validando serviços", done: "Concluído", failed: "Falhou", rolling_back: "Revertendo", rolled_back: "Revertido", cancelled: "Cancelado",
};
export type Tone = "success" | "waiting" | "danger" | "info";
export const updateTone = (state: UpdateState): Tone =>
  state === "done" ? "success" : state === "failed" ? "danger" : state === "rolled_back" || state === "cancelled" ? "waiting" : "info";
/** Só o que ainda não começou a instalar. */
export const canCancelUpdate = (state: UpdateState) => ["pending", "waiting_window", "downloading", "verifying"].includes(state);

export function compareVersions(a: string, b: string) {
  const left = a.split(".").map(Number), right = b.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export function hostUpdateState(installed: string | null, drift: string[], latest: string | null, active: { state: UpdateState } | null) {
  if (active) return { tone: updateTone(active.state), label: UPDATE_LABEL[active.state] };
  if (drift.length) return { tone: "danger" as const, label: "Arquivos divergentes" };
  if (!installed) return { tone: "waiting" as const, label: "Versão não informada" };
  if (latest && compareVersions(latest, installed) > 0) return { tone: "waiting" as const, label: "Atualização disponível" };
  return { tone: "success" as const, label: "Atualizado" };
}
