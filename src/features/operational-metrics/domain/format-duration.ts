// Formatação de durações para pt-BR. Entrada em milissegundos.

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return "—";
  const total = Math.max(0, Math.round(Number(ms) / 1000));
  if (total < 60) return `${total} s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, "0")} min`;
  return `${minutes} min ${String(seconds).padStart(2, "0")} s`;
}

export function formatPercent(part: number, whole: number): string {
  if (!whole || whole <= 0) return "—";
  return `${Math.round((part / whole) * 1000) / 10}%`.replace(".", ",");
}

export const OPENING_STEP_LABELS: Record<string, string> = {
  customer: "Cliente",
  equipment: "Equipamento",
  media: "Registros de mídia",
  problem: "Descrição do problema",
  logistics: "Logística e atendimento",
  custom_fields: "Campos personalizados",
  submit: "Salvar e concluir",
  other: "Outras áreas do formulário",
};

export const OPENING_STEP_KEYS = Object.keys(OPENING_STEP_LABELS);

export const OPENING_INTAKE_LABELS: Record<string, string> = {
  balcao: "Balcão (interna)",
  onsite: "No local do cliente",
  pickup: "Coleta",
  dropoff: "Cliente entrega",
};

export const OPENING_STATUS_LABELS: Record<string, string> = {
  completed: "Concluída",
  cancelled: "Cancelada",
  abandoned: "Abandonada",
  interrupted: "Interrompida",
  in_progress: "Em andamento",
};

export function openingStepLabel(key: string) {
  return OPENING_STEP_LABELS[key] || key;
}
