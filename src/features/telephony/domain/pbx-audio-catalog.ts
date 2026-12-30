// Regras puras do catálogo central de áudios do PABX. O banco valida tudo de novo; aqui é só apresentação.

export const AUDIO_CATEGORIES = [
  ["boas_vindas", "Boas-vindas"], ["saudacao_recepcao", "Saudação da recepção"], ["musica_espera", "Música de espera"],
  ["aguarde_atendimento", "Aguardar atendimento"], ["aviso_periodico", "Aviso periódico"], ["encerramento", "Encerramento"],
  ["fora_expediente", "Fora do expediente"], ["feriado", "Feriados"], ["aviso_especial", "Avisos especiais"],
  ["promocional", "Promocionais"], ["outros", "Outras"],
] as const;
export type AudioCategory = (typeof AUDIO_CATEGORIES)[number][0];

export const AVAILABILITY_LABEL = { all: "Todas as empresas", selected: "Empresas selecionadas", union: "Somente Union World" } as const;
export type AudioAvailability = keyof typeof AVAILABILITY_LABEL;

export type AudioRole = "welcome" | "periodic" | "wait" | "timeout" | "closed" | "holiday" | "music";
export const ROLE_LABEL: Record<AudioRole, string> = {
  welcome: "Boas-vindas", periodic: "Aviso de espera", wait: "Aguarde atendimento", timeout: "Encerramento após a espera",
  closed: "Fora do expediente", holiday: "Feriados", music: "Música de espera",
};
// Espelho de private.pbx_catalog_role_accepts (conferido em teste contra a migration).
export const ROLE_CATEGORIES: Record<AudioRole, readonly AudioCategory[]> = {
  welcome: ["boas_vindas", "saudacao_recepcao", "aviso_especial", "promocional"],
  periodic: ["aviso_periodico", "aguarde_atendimento", "aviso_especial", "promocional"],
  wait: ["aguarde_atendimento"],
  timeout: ["encerramento"],
  closed: ["fora_expediente", "aviso_especial"],
  holiday: ["feriado", "aviso_especial"],
  music: ["musica_espera"],
};

// Avisos padrão: valem para as filas da empresa sem escolha própria. "busy" só existe como padrão.
export const DEFAULT_ROLE_LABEL = { busy: "Atendentes ocupados", periodic: "Aviso de espera", timeout: "Encerramento após a espera" } as const;
export type AudioDefault = { organization_id: string; role: keyof typeof DEFAULT_ROLE_LABEL; voice: "feminino" | "masculino" };
type Used = { usage: readonly { organization_id: string }[]; defaults?: readonly { organization_id: string }[] };
export const usingCompanies = (audio: Used) => new Set([...audio.usage, ...(audio.defaults ?? [])].map(use => use.organization_id)).size;
export const isInUse = (audio: Used) => audio.usage.length > 0 || (audio.defaults?.length ?? 0) > 0;

export const ORIGIN_LABEL = { union: "Union", exclusive: "Exclusivo", company: "Próprio" } as const;
export type AudioOrigin = keyof typeof ORIGIN_LABEL;

export const categoryLabel = (value: string) => AUDIO_CATEGORIES.find(([key]) => key === value)?.[1] ?? value;
export const maxSecondsFor = (category: string) => (category === "musica_espera" ? 180 : 60);
export const formatDuration = (seconds: number) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
};

export type CompanyAudio = {
  id: string; name: string; category: string; origin: AudioOrigin; voice: string | null; sha256: string; duration_seconds: number;
};
export type AudioSelectionRow = { role: AudioRole; audio_id: string; name: string; sha256: string; revoked: boolean };

/** Opções de uma função. A escolha atual continua listada mesmo que a Union tenha retirado a disponibilidade. */
export function roleOptions(audios: readonly CompanyAudio[], role: AudioRole, current?: AudioSelectionRow) {
  const options = audios.filter(audio => ROLE_CATEGORIES[role].includes(audio.category as AudioCategory))
    .map(audio => ({ value: audio.id, label: audio.name + " · " + ORIGIN_LABEL[audio.origin] }));
  if (current && !options.some(option => option.value === current.audio_id)) {
    options.push({ value: current.audio_id, label: current.name + (current.revoked ? " · em transição" : "") });
  }
  return options;
}

export type CatalogFilters = { search: string; category: string; availability: string; company: string; status: string };
export const EMPTY_FILTERS: CatalogFilters = { search: "", category: "", availability: "", company: "", status: "" };
type Filterable = {
  name: string; description: string | null; category: string; availability: string; active: boolean;
  companies: string[]; owner_organization_id: string | null;
};
const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();

export function filterCatalog<T extends Filterable>(audios: readonly T[], filters: CatalogFilters): T[] {
  const search = fold(filters.search);
  return audios.filter(audio =>
    (!search || fold(audio.name + " " + (audio.description ?? "")).includes(search))
    && (!filters.category || audio.category === filters.category)
    && (!filters.availability || audio.availability === filters.availability)
    && (!filters.company || audio.availability === "all" || audio.companies.includes(filters.company) || audio.owner_organization_id === filters.company)
    && (!filters.status || (filters.status === "active") === audio.active));
}

export function audienceLabel(audio: Filterable, companies: readonly { id: string; name: string }[]) {
  if (audio.owner_organization_id) return "Próprio · " + (companies.find(item => item.id === audio.owner_organization_id)?.name ?? "empresa");
  if (audio.availability !== "selected") return AVAILABILITY_LABEL[audio.availability as AudioAvailability] ?? audio.availability;
  const names = audio.companies.map(id => companies.find(item => item.id === id)?.name).filter(Boolean) as string[];
  return names.length === 1 ? names[0] : audio.companies.length + " empresas";
}

export type InstalledRelease = { version: string; digest: string; drift: string[] };
export function releaseState(official: { version: string; digest: string }, installed: InstalledRelease | null) {
  if (!installed) return { tone: "waiting" as const, label: "Versão não informada" };
  if (installed.drift.length) return { tone: "danger" as const, label: "Arquivos divergentes" };
  if (installed.digest === official.digest) return { tone: "success" as const, label: "Atualizada" };
  return { tone: "waiting" as const, label: "Desatualizada" };
}

// Armazenamento: o banco decide o que cabe; aqui é só leitura e digitação. `null` = ilimitado.
export const STORAGE_UNITS = { MB: 1024 ** 2, GB: 1024 ** 3 } as const;
export type StorageUnit = keyof typeof STORAGE_UNITS;
export function formatStorage(bytes: number) {
  const value = Math.max(0, Number(bytes) || 0);
  const [size, unit] = value >= STORAGE_UNITS.GB ? [value / STORAGE_UNITS.GB, "GB"] : [value / STORAGE_UNITS.MB, "MB"];
  return size.toLocaleString("pt-BR", { maximumFractionDigits: size > 0 && size < 10 ? 2 : 1 }) + " " + unit;
}
/** Sem limite não há percentual nem espaço disponível: não se inventa barra para um teto que não existe. */
export function storageUsage(used: number, limit: number | null) {
  if (limit === null) return { percent: null, available: null, full: false };
  return {
    percent: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : used > 0 ? 100 : 0,
    available: Math.max(0, limit - used),
    full: used >= limit,
  };
}
export function limitToInput(bytes: number | null): { unlimited: boolean; value: string; unit: StorageUnit } {
  if (bytes === null) return { unlimited: true, value: "", unit: "MB" };
  const unit: StorageUnit = bytes >= STORAGE_UNITS.GB && bytes % STORAGE_UNITS.GB === 0 ? "GB" : "MB";
  return { unlimited: false, value: String(Math.round((bytes / STORAGE_UNITS[unit]) * 100) / 100), unit };
}
/** Devolve `undefined` quando o texto não é um limite válido (0 a 1 TB). */
export function limitFromInput(input: { unlimited: boolean; value: string; unit: StorageUnit }): number | null | undefined {
  if (input.unlimited) return null;
  const value = Number(input.value.replace(",", "."));
  if (!input.value.trim() || !Number.isFinite(value) || value < 0) return undefined;
  const bytes = Math.round(value * STORAGE_UNITS[input.unit]);
  return bytes <= 1024 ** 4 ? bytes : undefined;
}
