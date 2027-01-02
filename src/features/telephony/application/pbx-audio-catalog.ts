// Acesso ao catálogo central de áudios. Toda autorização é do banco (RPCs, políticas do bucket e da função
// de publicação); este módulo nunca decide quem pode ver ou alterar um áudio.
import { supabase } from "@/lib/supabase";
import type { AudioAvailability, AudioDefault, AudioRole, AudioSelectionRow, CompanyAudio, InstalledRelease } from "../domain/pbx-audio-catalog";

export type CatalogVersion = { version: number; sha256: string; duration_seconds: number; created_at: string };
export type CatalogUsage = { organization_id: string; kind: "queue" | "flow"; role: AudioRole; revoked: boolean; status: string | null };
export type CatalogAudio = {
  id: string; name: string; category: string; description: string | null; voice: "feminino" | "masculino" | null;
  availability: AudioAvailability; active: boolean; owner_organization_id: string | null; created_at: string; updated_at: string;
  published_by: string | null; version: number | null; sha256: string | null; duration_seconds: number | null; size_bytes: number | null;
  companies: string[]; versions: CatalogVersion[] | null; usage: CatalogUsage[]; defaults?: AudioDefault[];
};
export type CatalogCompany = { id: string; name: string; own_uploads: boolean; ready: boolean; used_bytes: number; limit_bytes: number | null };
export type CatalogAdmin = { audios: CatalogAudio[]; companies: CatalogCompany[] };
export type CompanyCatalog = { ready: boolean; own_uploads: boolean; audios: CompanyAudio[] };
export type CatalogHistory = { action: string; created_at: string; actor: string | null };
export type ReleaseStatus = {
  hosts: { id: string; name: string; release: InstalledRelease | null; release_at: string | null }[];
  history: { name: string; version: string; digest: string; drift: number; seen_at: string }[];
  agents: { organization_id: string; name: string; last_seen_at: string | null; audio_ready: boolean; pending: number; failed: number; previews: string | null }[];
};

type Result<T> = { data: T; error: null } | { data: null; error: string };
const fail = (error: { code?: string; message?: string }, fallback: string): { data: null; error: string } =>
  // Mensagens das regras do banco são escritas para a pessoa; o restante vira um texto genérico.
  ({ data: null, error: error.code === "23514" || error.code === "42501" ? error.message || fallback : fallback });

async function call<T>(name: string, args: Record<string, unknown>, fallback: string, signal?: AbortSignal): Promise<Result<T>> {
  const request = supabase.rpc(name, args);
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  return error ? fail(error, fallback) : { data: data as T, error: null };
}

export const fetchCatalogAdmin = (signal?: AbortSignal) =>
  call<CatalogAdmin>("pbx_catalog_admin", {}, "Não foi possível carregar o catálogo.", signal);
export const saveCatalogAudio = (input: {
  id: string; name: string; category: string; description: string; voice: string | null;
  availability: AudioAvailability; companies: string[]; active: boolean;
}) => call<{ companies_in_transition: number; targets_deferred: number }>("pbx_catalog_save", {
  p_audio: input.id, p_name: input.name, p_category: input.category, p_description: input.description, p_voice: input.voice,
  p_availability: input.availability, p_companies: input.companies, p_active: input.active,
}, "Não foi possível salvar o áudio.");
export const deleteCatalogAudio = (id: string) => call<null>("pbx_catalog_delete", { p_audio: id }, "Não foi possível excluir o áudio.");
export const setOwnUploads = (organizationId: string, enabled: boolean) =>
  call<null>("pbx_catalog_set_own_uploads", { p_org: organizationId, p_enabled: enabled }, "Não foi possível alterar a liberação.");
export const fetchCatalogHistory = (id: string) => call<CatalogHistory[]>("pbx_catalog_history", { p_audio: id }, "Histórico indisponível.");
export const fetchReleaseStatus = (signal?: AbortSignal) =>
  call<ReleaseStatus>("pbx_platform_release_status", {}, "Não foi possível consultar as versões.", signal);

export const fetchCompanyCatalog = (organizationId: string, signal?: AbortSignal) =>
  call<CompanyCatalog>("pbx_catalog_for_company", { p_org: organizationId }, "Catálogo de áudios indisponível.", signal);
export const fetchAudioSelections = (organizationId: string, kind: "queue" | "flow", target: string, signal?: AbortSignal) =>
  call<AudioSelectionRow[]>("pbx_audio_selection", { p_org: organizationId, p_kind: kind, p_target: target }, "Escolhas indisponíveis.", signal);
export const saveAudioSelections = (organizationId: string, kind: "queue" | "flow", target: string, selections: Partial<Record<AudioRole, string | null>>) =>
  call<null>("pbx_save_audio_selection", { p_org: organizationId, p_kind: kind, p_target: target, p_selections: selections }, "Não foi possível salvar os áudios.");

/** Endereço temporário do arquivo; o bucket só o entrega a quem tem acesso ao áudio. */
export async function catalogAudioUrl(sha256: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from("pbx-audio-catalog").createSignedUrl(sha256 + ".wav", 120);
  return error ? null : data.signedUrl;
}

export async function uploadCatalogAudio(blob: Blob, meta: {
  audio_id?: string; owner_organization_id?: string; name: string; category: string; description?: string; voice?: string | null;
}): Promise<Result<{ audio_id: string; version?: number; unchanged?: boolean; targets_requeued?: number }>> {
  const body = new FormData();
  body.append("file", blob, "audio.wav");
  body.append("meta", JSON.stringify(meta));
  const { data, error } = await supabase.functions.invoke("union-pbx-audio-catalog", { body });
  if (!error) return { data, error: null };
  let message = "Não foi possível publicar o áudio.";
  try {
    const detail = await (error as { context?: Response }).context?.json();
    if (typeof detail?.error === "string") message = detail.error;
  } catch { /* A função pode não ter respondido com JSON. */ }
  return { data: null, error: message };
}

export type OwnAudio = {
  id: string; name: string; category: string; description: string | null; voice: "feminino" | "masculino" | null; active: boolean;
  version: number | null; sha256: string | null; duration_seconds: number | null; updated_at: string; stored_bytes: number; versions: number;
  usage: { kind: "queue" | "flow"; role: AudioRole; name: string | null; status: string | null }[];
};
export type CompanyLibrary = {
  can_manage: boolean; own_uploads: boolean; ready: boolean; used_bytes: number; limit_bytes: number | null; audios: OwnAudio[];
};
export const setStorageLimit = (organizationId: string, bytes: number | null) =>
  call<null>("pbx_catalog_set_storage_limit", { p_org: organizationId, p_bytes: bytes }, "Não foi possível alterar o limite.");
export const fetchCompanyLibrary = (organizationId: string, signal?: AbortSignal) =>
  call<CompanyLibrary>("pbx_catalog_company_library", { p_org: organizationId }, "Não foi possível carregar os áudios.", signal);
export const saveOwnAudio = (organizationId: string, input: {
  id: string; name: string; category: string; description: string; voice: string | null; active: boolean;
}) => call<{ targets_deferred: number }>("pbx_catalog_company_save", {
  p_org: organizationId, p_audio: input.id, p_name: input.name, p_category: input.category, p_description: input.description,
  p_voice: input.voice, p_active: input.active,
}, "Não foi possível salvar o áudio.");
export const deleteOwnAudio = (organizationId: string, id: string) =>
  call<null>("pbx_catalog_company_delete", { p_org: organizationId, p_audio: id }, "Não foi possível excluir o áudio.");
