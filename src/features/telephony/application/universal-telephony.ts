import type { SupabaseClient } from '@supabase/supabase-js';
import { pbxRequest } from './pbx-request';
export type UniversalEntity = { id: string; name?: string; enabled?: boolean; [key: string]: any };
export type UniversalCollection = 'providers'|'contracts'|'connections'|'trunks'|'capacity_pools'|'dids'|'groups'|'outbound_routes';
export type UniversalDocument = { schema_version: 1; routing_enabled: boolean } & Record<UniversalCollection, UniversalEntity[]>;
export type UniversalAudit = {revision:number;created_at:string;actor_id:string|null;status:'pending'|'applied'|'failed'};
export type UniversalEnvelope = {organization_id:string;revision:number;document:UniversalDocument;status:string;observed:Record<string, any>|null;can_activate:boolean;hot_capacity_ready?:boolean;hot_inbound_ready?:boolean;optional_inbound_ready?:boolean;last_error:unknown;audit?:UniversalAudit[]};
export function emptyUniversalDocument():UniversalDocument { return {schema_version:1,routing_enabled:false,providers:[],contracts:[],connections:[],trunks:[],capacity_pools:[],dids:[],groups:[],outbound_routes:[]}; }
export function capacityLabel(pool:UniversalEntity):string { if(pool.confidence==='unknown')return 'Desconhecida'; if(pool.mode==='shared')return pool.shared_limit ? `${pool.shared_limit} compartilhadas` : 'Desconhecida'; return `Entrada: ${pool.inbound_limit ?? 'sem limite no PABX'} · Saída: ${pool.outbound_limit ?? 'desconhecida'}`; }
function envelope(data:unknown,organizationId:string):UniversalEnvelope { const value=(Array.isArray(data)?data[0]:data) as UniversalEnvelope; if(!value||value.organization_id!==organizationId||!Number.isSafeInteger(value.revision)||value.document?.schema_version!==1)throw new Error('Configuração indisponível.'); for(const key of ['providers','contracts','connections','trunks','capacity_pools','dids','groups','outbound_routes'])if(!Array.isArray(value.document[key as UniversalCollection]))throw new Error('Configuração indisponível.'); return value; }
export const UNIVERSAL_CENTRAL_UNLINKED = 'Central desta empresa ainda não vinculada. A administração Union precisa concluir a vinculação em Integrações → PABX.';
const safeMessages = {
 central_unlinked: UNIVERSAL_CENTRAL_UNLINKED,
 permission_denied: 'Você não tem permissão para configurar a telefonia desta empresa.',
 revision_conflict: 'A configuração foi alterada. Atualize o estado da central antes de salvar.',
 invalid_credential: 'Senha SIP inválida: informe a credencial da operadora sem espaços ou caracteres de controle (até 256 caracteres).',
 hot_capacity_unavailable: 'Atualize o agente da VPS e aguarde a sincronização para ajustar limites com as rotas ativas.',
 invalid_configuration: 'A central não aceitou a configuração. Atualize e confira os dados e os pré-requisitos antes de repetir.',
 inbound_identity_unavailable: 'Os IPs de sinalização desta operadora já são usados por outra empresa nesta central. O compartilhamento só é liberado para operadora homologada, com registro SIP e central atualizada. Fale com a administração Union.',
 sip_identity_unavailable: 'Este usuário SIP já está em uso nesta central. Confira o usuário informado.',
 unconfirmed: 'Alteração sem confirmação. Atualize antes de repetir.',
} as const;
export class UniversalTelephonyError extends Error {
 constructor(public readonly code: keyof typeof safeMessages) { super(safeMessages[code]); this.name='UniversalTelephonyError'; }
}
export function universalTelephonyErrorMessage(failure:unknown):string {
 return failure instanceof UniversalTelephonyError ? safeMessages[failure.code] ?? safeMessages.unconfirmed : safeMessages.unconfirmed;
}
function rpcError(error:{code?:string;message?:string}):UniversalTelephonyError {
 if(error.code==='23514'&&error.message==='Update PBX agent before changing active capacity')return new UniversalTelephonyError('hot_capacity_unavailable');
 if(error.code==='23514'&&error.message==='SIP credential format unsupported')return new UniversalTelephonyError('invalid_credential');
 if(error.message==='Inbound identity admission unavailable')return new UniversalTelephonyError('inbound_identity_unavailable');
 if(error.message==='SIP identity admission unavailable')return new UniversalTelephonyError('sip_identity_unavailable');
 return new UniversalTelephonyError(error.code==='42501'?'permission_denied':error.code==='40001'?'revision_conflict':error.code==='23514'?'invalid_configuration':'unconfirmed');
}
/** Query each company afresh; an absent or disabled agent cannot accept credentials. */
export async function hasUniversalTelephonyCentral(client:SupabaseClient,organizationId:string,signal?:AbortSignal):Promise<boolean> {
 const result=await pbxRequest(abort=>client.rpc('pbx_list_agents',{p_organization_id:organizationId}).abortSignal(abort),'Consulta do vínculo da central',{signal});
 if(result.error)throw rpcError(result.error);
 if(!Array.isArray(result.data))throw new UniversalTelephonyError('unconfirmed');
 return result.data.some(agent=>typeof agent.id==='string'&&agent.enabled===true);
}
export async function listUniversalTelephony(client:SupabaseClient,organizationId:string,signal?:AbortSignal):Promise<UniversalEnvelope>{ const result=await pbxRequest(abort=>client.rpc('pbx_list_universal_telephony',{p_organization_id:organizationId}).abortSignal(abort),'Consulta da telefonia universal',{signal}); if(result.error)throw rpcError(result.error); return envelope(result.data,organizationId); }
export async function saveUniversalTelephony(client:SupabaseClient,organizationId:string,revision:number,document:UniversalDocument,secrets:Record<string,string>,signal?:AbortSignal):Promise<void>{ if(Object.values(secrets).some(value=>value.length>0&&(Array.from(value).length>256||/[\s\x00-\x1f\x7f-\x9f]/u.test(value))))throw new UniversalTelephonyError('invalid_credential'); const allowed=new Set(document.connections.map(item=>item.id)); if(Object.keys(secrets).some(id=>!allowed.has(id))||JSON.stringify(document).match(/"(?:password|secret)"\s*:/i))throw new UniversalTelephonyError('invalid_configuration'); if(!await hasUniversalTelephonyCentral(client,organizationId,signal))throw new UniversalTelephonyError('central_unlinked'); const result=await pbxRequest(abort=>client.rpc('pbx_save_universal_telephony',{p_organization_id:organizationId,p_expected_revision:revision,p_document:document,p_secrets:Object.fromEntries(Object.entries(secrets).filter(([,value])=>value.length>0))}).abortSignal(abort),'Salvar telefonia universal',{signal}); if(result.error)throw rpcError(result.error); }

/** Only a complete batch of existing pool limits can change an active document. */
export async function saveOperationalCapacity(client:SupabaseClient,organizationId:string,revision:number,pools:UniversalEntity[],signal?:AbortSignal):Promise<void>{
 const result=await pbxRequest(abort=>client.rpc('pbx_save_operational_capacity',{p_org:organizationId,p_revision:revision,p_pools:pools}).abortSignal(abort),'Salvar limites operacionais',{signal});
 if(result.error)throw rpcError(result.error);
}

/** Change only the destination of an existing public number, across its active lines. */
export async function saveInboundDestination(client:SupabaseClient,organizationId:string,revision:number,number:string,kind:'flow'|'queue'|'extension',target:string,signal?:AbortSignal):Promise<void>{
 const result=await pbxRequest(abort=>client.rpc('pbx_save_inbound_destination',{p_org:organizationId,p_revision:revision,p_number:number,p_kind:kind,p_target:target}).abortSignal(abort),'Vincular número de entrada',{signal});
 if(result.error){
  if(result.error.code==='40001')throw new Error('A central mudou. Atualize os dados antes de vincular o número.');
  if(result.error.code==='42501')throw new Error('Você não tem permissão para alterar a entrada desta empresa.');
  throw new Error('Não foi possível vincular o número. Confira se o destino está ativo e sincronizado e se a central está compatível.');
 }
}
