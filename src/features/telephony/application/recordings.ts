import type { SupabaseClient } from '@supabase/supabase-js';
import { pbxRequest } from './pbx-request';
export type RecordingScope = 'internal' | 'inbound' | 'outbound';
export type RecordingPolicyDraft = { enabled: boolean; scopes: RecordingScope[]; notice_enabled: boolean; notice_prompt_id: string | null; purpose: string; legal_basis: 'consent' | 'contract' | 'legal_obligation' | 'legitimate_interest' | null; information_reference: string; retention_days: number; quota_bytes: number; max_duration_seconds: number; retention_unlimited: boolean; storage_unlimited: boolean };
export type RecordingPolicy = RecordingPolicyDraft & { revision: string; runtime_ready: boolean; status: 'pending' | 'applied' | 'failed'; updated_at: string; last_error: string | null };
export type Recording = { id: string; call_log_id: string; event_id: string; scope: RecordingScope; status: string; size_bytes: number; duration_seconds: number; expires_at: string; started_at: string; source: string; destination: string };
export type RecordingRow = Recording & { extension_number:number|null; extension_name:string|null; employee_name:string|null; contact_number:string|null; contact_name:string|null };
export type RecordingFilters={employee:string;extension:string;customer:string;from:string;to:string};
export function formatRecordingDuration(seconds:number){const total=Math.max(0,Math.floor(Number.isFinite(seconds)?seconds:0));const h=Math.floor(total/3600),m=Math.floor(total%3600/60),sec=total%60;return h?`${h}h ${String(m).padStart(2,"0")}min ${String(sec).padStart(2,"0")}s`:m?`${m}min ${String(sec).padStart(2,"0")}s`:`${sec}s`;}
export type RecordingPage = {rows:RecordingRow[];total:number};
export type RecordingPrompt = { id: string; label: string; status: string; organization_id: string };
export function newRecordingPolicy(): RecordingPolicyDraft { return { enabled: false, scopes: [], notice_enabled: true, notice_prompt_id: null, purpose: '', legal_basis: null, information_reference: '', retention_days: 30, quota_bytes: 1073741824, max_duration_seconds: 3600, retention_unlimited: false, storage_unlimited: false }; }
/** Limites autorizados pela Union. `null` = ilimitado. */
export type RecordingLimits = { allowed: boolean; retention_max_days: number | null; storage_max_bytes: number | null; max_duration_seconds: number; alert_percent: number; storage_source?: 'custom' | 'plan' };
export const DEFAULT_RECORDING_LIMITS: RecordingLimits = { allowed: true, retention_max_days: 90, storage_max_bytes: 10737418240, max_duration_seconds: 7200, alert_percent: 80 };
export type RecordingUsage = { limits: RecordingLimits; total: number; used_bytes: number; recorded_seconds: number; oldest_at: string | null; next_expiry_at: string | null; quota_bytes: number | null; retention_days: number | null; available_bytes: number | null; blocked_at: string | null; blocked_reason: 'company' | 'platform' | null; unlimited_count: number; last_cleanup_at: string | null; last_cleanup_failure_at: string | null };
// Áudio de telefonia (WAV 8 kHz, 16 bits, mono): 16.000 bytes por segundo.
export const estimateRecordingHours = (availableBytes: number | null) => availableBytes === null ? null : Math.floor(Math.max(0, availableBytes) / 16000 / 360) / 10;
export const formatExpiry = (value: string | null | undefined) => value === 'infinity' ? 'Sem expiração automática' : value ? new Date(value).toLocaleDateString('pt-BR') : '—';
/** Ajusta o rascunho ao que a Union autoriza agora, para nenhum campo oculto impedir o salvamento. */
export function fitRecordingPolicy<T extends RecordingPolicyDraft>(d: T, limits: RecordingLimits): T {
 const days = limits.retention_max_days, bytes = limits.storage_max_bytes;
 return { ...d,
  retention_unlimited: days === null && d.retention_unlimited, retention_days: days === null ? d.retention_days : Math.min(d.retention_days, days),
  storage_unlimited: bytes === null && d.storage_unlimited, quota_bytes: bytes === null ? d.quota_bytes : Math.max(67108864, Math.min(d.quota_bytes, bytes)),
  max_duration_seconds: Math.min(d.max_duration_seconds, limits.max_duration_seconds) };
}
export function recordingPolicyPayload(d: RecordingPolicyDraft): RecordingPolicyDraft {
 return { enabled: d.enabled, scopes: [...d.scopes], notice_enabled: d.notice_enabled, notice_prompt_id: d.notice_enabled ? d.notice_prompt_id : null, purpose: d.purpose.trim(), legal_basis: d.legal_basis, information_reference: d.information_reference.trim(), retention_days: d.retention_days, quota_bytes: d.quota_bytes, max_duration_seconds: d.max_duration_seconds, retention_unlimited: d.retention_unlimited, storage_unlimited: d.storage_unlimited };
}
export function validateRecordingPolicy(d: RecordingPolicyDraft, runtimeReady: boolean, acknowledged: boolean, promptIds: string[], limits: RecordingLimits = DEFAULT_RECORDING_LIMITS) {
 for (const [value, min, max] of [[d.retention_days,1,36500],[d.quota_bytes,67108864,1125899906842624],[d.max_duration_seconds,300,7200]]) if (!Number.isInteger(value) || value < min || value > max) throw new Error('Confira os limites de retenção, espaço e duração.');
 if (limits.retention_max_days !== null && (d.retention_unlimited || d.retention_days > limits.retention_max_days)) throw new Error(`Confira os limites: a retenção autorizada é de até ${limits.retention_max_days} dias.`);
 if (limits.storage_max_bytes !== null && (d.storage_unlimited || d.quota_bytes > limits.storage_max_bytes)) throw new Error('Confira os limites: o espaço está acima do autorizado.');
 if (d.max_duration_seconds > limits.max_duration_seconds) throw new Error('Confira os limites: a duração está acima do autorizado.');
 if (d.enabled && !limits.allowed) throw new Error('A Union não liberou a gravação para esta empresa.');
 if (new Set(d.scopes).size !== d.scopes.length || d.scopes.some(s => !['internal','inbound','outbound'].includes(s))) throw new Error('Selecione os tipos de chamada.');
 if (d.legal_basis !== null && !['consent','contract','legal_obligation','legitimate_interest'].includes(d.legal_basis)) throw new Error('Selecione uma base legal válida.');
 if (d.purpose.length > 1000 || d.information_reference.length > 2000) throw new Error('Reduza o texto da finalidade ou da referência de transparência.');
 if (d.notice_enabled && d.notice_prompt_id && !promptIds.includes(d.notice_prompt_id)) throw new Error('Selecione um aviso enviado por esta empresa.');
 if (d.enabled && (!runtimeReady || !acknowledged || !d.scopes.length || !d.purpose.trim() || !d.legal_basis || !d.information_reference.trim() || (d.notice_enabled && !d.notice_prompt_id))) throw new Error('A ativação exige integração disponível, escopo, finalidade, base legal, transparência e confirmação da empresa.');
}
export function createRecordingsApi(client: SupabaseClient, organizationId: string, signal?: AbortSignal) {
 if (!organizationId) throw new Error('Selecione uma empresa.');
 async function rpc<T>(name: string, params: Record<string, unknown> = {}): Promise<T> {
  const result = await pbxRequest(abort => client.rpc(name, { p_organization_id: organizationId, ...params }).abortSignal(abort), 'Gravações', { signal });
  // As regras de limite do banco são escritas para a pessoa; o restante vira um texto genérico.
  if (result.error) throw new Error(result.error.code === '23514' ? result.error.message : 'Operação sem confirmação. Atualize os dados antes de repetir.');
  return result.data as T;
 }
 return {
  async policy() { const row = await rpc<(RecordingPolicy & { error?: string | null }) | null>('pbx_get_recording_policy'); return row ? { ...newRecordingPolicy(), ...row, last_error: row.last_error || (row.error ? 'Falha na aplicação.' : null) } : null; },
  usage: () => rpc<RecordingUsage>('pbx_recording_usage'),
  expireUnlimited: (days: number, confirm: boolean) => rpc<{ affected: number; due: number }>('pbx_recording_expire_unlimited', { p_days: days, p_confirm: confirm }),
  list: () => rpc<Recording[]>('pbx_list_recordings', { p_limit: 50 }),
  search: (search:string,page:number,pageSize:number,filters?:RecordingFilters) => rpc<RecordingPage>('pbx_search_recordings_v2',{p_search:search,p_page:page,p_page_size:pageSize,p_employee:filters?.employee||'',p_extension:filters?.extension||'',p_customer:filters?.customer||'',p_from:filters?.from||null,p_to:filters?.to||null}),
  async prompts(): Promise<RecordingPrompt[]> {
   const result = await pbxRequest(abort => client.from('pbx_audio_prompts').select('id,label,status,organization_id').eq('organization_id', organizationId).eq('status','uploaded').limit(300).abortSignal(abort), 'Avisos de gravação', { signal });
   if (result.error) throw new Error('Não foi possível consultar os avisos.');
   return ((result.data || []) as RecordingPrompt[]).filter(p => p.organization_id === organizationId && p.status === 'uploaded');
  },
  async save(draft: RecordingPolicyDraft, acknowledged: boolean, promptIds: string[], limits: RecordingLimits = DEFAULT_RECORDING_LIMITS) {
   // Recheck authoritative capability immediately before every enable request.
   const fresh = draft.enabled ? await rpc<RecordingPolicy | null>('pbx_get_recording_policy') : null;
   validateRecordingPolicy(draft, fresh?.runtime_ready === true, acknowledged, promptIds, limits);
   return rpc<RecordingPolicy>('pbx_save_recording_policy', { p_policy: recordingPolicyPayload(draft), p_acknowledged: acknowledged });
  },
  async playback(id: string, supabaseUrl: string): Promise<string> {
   const result = await pbxRequest(abort => client.functions.invoke('union-pbx-recording-access', { body: { recording_id: id }, signal: abort }), 'Acesso à gravação', { signal });
   if (result.error) throw new Error('Não foi possível acessar esta gravação.');
   try {
    const url = new URL(result.data.url); const expected = new URL(supabaseUrl);
    if (url.protocol !== 'https:' || url.origin !== expected.origin || !url.pathname.startsWith('/storage/v1/object/sign/pbx-call-recordings/') || url.username || url.password) throw new Error();
    return url.href;
   } catch { throw new Error('Não foi possível acessar esta gravação.'); }
  },
 };
}
