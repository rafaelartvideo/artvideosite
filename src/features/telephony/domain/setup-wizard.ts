/**
 * Passo a passo da configuração inicial do PABX. A ordem segue as dependências:
 * ramais existem antes de entrar em filas, filas e URA são destinos da linha da operadora, que vem por último.
 */
export type SetupSection = "ramais" | "filas" | "fluxos" | "troncos";

export type SetupStepDefinition = {
  section: SetupSection;
  table: string;
  title: string;
  /** Etapa obrigatória só é concluída com cadastro real; as demais podem ser puladas. */
  required: boolean;
  summary: string;
  tips: string[];
  action: string;
};

export const SETUP_STEPS: readonly SetupStepDefinition[] = [
  {
    section: "ramais", table: "pbx_extensions", title: "Ramais", required: true,
    summary: "Cada pessoa que atende ou liga precisa de um ramal.",
    tips: ["Crie um ramal para cada funcionário.", "Vincule o ramal ao usuário para o telefone abrir já conectado."],
    action: "Cadastrar ramais",
  },
  {
    section: "filas", table: "pbx_queues", title: "Filas de atendimento", required: false,
    summary: "A fila distribui as chamadas entre os ramais que atendem juntos.",
    tips: ["Escolha um nome, como Suporte ou Vendas.", "Marque quais ramais fazem parte da fila."],
    action: "Configurar filas",
  },
  {
    section: "fluxos", table: "pbx_call_flows", title: "URA e horários", required: false,
    summary: "Opcional: use para horários, feriados ou menu de opções. Uma fila pode receber chamadas diretamente.",
    tips: ["Defina o expediente e os feriados.", "Escolha para onde a chamada vai: ramal, fila ou mensagem."],
    action: "Montar atendimento",
  },
  {
    section: "troncos", table: "pbx_sip_trunk_configs", title: "Linha da operadora", required: true,
    summary: "A linha SIP da operadora faz a empresa ligar e receber chamadas externas.",
    tips: ["Informe os dados que a operadora enviou.", "Escolha para onde as chamadas recebidas devem chegar."],
    action: "Cadastrar linha",
  },
];

export type StepState = "done" | "skipped" | "pending";
export type SetupCounts = Record<string, number | null | undefined>;

export function stepState(step: SetupStepDefinition, counts: SetupCounts, skipped: readonly SetupSection[]): StepState {
  const count = counts[step.table];
  if (typeof count === "number" && count > 0) return "done";
  if (!step.required && skipped.includes(step.section)) return "skipped";
  return "pending";
}

/** A configuração só pode ser concluída quando todas as etapas estão feitas ou, se opcionais, puladas. */
export function canFinishSetup(counts: SetupCounts, skipped: readonly SetupSection[]): boolean {
  return SETUP_STEPS.every(step => stepState(step, counts, skipped) !== "pending");
}

/** Primeira etapa que ainda precisa de atenção; se todas estão em dia, a última. */
export function firstPendingIndex(counts: SetupCounts, skipped: readonly SetupSection[]): number {
  const index = SETUP_STEPS.findIndex(step => stepState(step, counts, skipped) === "pending");
  return index === -1 ? SETUP_STEPS.length - 1 : index;
}

export function setupProgress(counts: SetupCounts, skipped: readonly SetupSection[]): { completed: number; total: number } {
  return { completed: SETUP_STEPS.filter(step => stepState(step, counts, skipped) !== "pending").length, total: SETUP_STEPS.length };
}

const skippedKey = (organizationId: string) => "uw:pbx-setup-skipped:" + organizationId;
const doneKey = (organizationId: string) => "uw:pbx-setup-done:" + organizationId;

export function readSkippedSteps(organizationId: string): SetupSection[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(skippedKey(organizationId)) || "[]");
    return Array.isArray(parsed) ? SETUP_STEPS.filter(step => !step.required && parsed.includes(step.section)).map(step => step.section) : [];
  } catch { return []; }
}

export function writeSkippedSteps(organizationId: string, skipped: readonly SetupSection[]): void {
  try { localStorage.setItem(skippedKey(organizationId), JSON.stringify(skipped)); } catch { /* armazenamento indisponível */ }
}

/** Lembrete local de que a empresa já concluiu a configuração: evita esconder o telefone enquanto consulta o servidor. */
export function readSetupDoneHint(organizationId: string): boolean {
  try { return localStorage.getItem(doneKey(organizationId)) === "1"; } catch { return false; }
}

export function writeSetupDoneHint(organizationId: string, done: boolean): void {
  try { if (done) localStorage.setItem(doneKey(organizationId), "1"); else localStorage.removeItem(doneKey(organizationId)); } catch { /* armazenamento indisponível */ }
}
