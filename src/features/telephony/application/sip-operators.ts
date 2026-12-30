import type { SupabaseClient } from '@supabase/supabase-js';
import { pbxRequest } from './pbx-request';
import type { ConnectionEvidence, SipOperator } from '../domain/operator-setup';

export type SipOperatorCatalog={platformAdmin:boolean;sharedSignalingReady:boolean;operators:SipOperator[]};
export type SipOperatorInput=Pick<SipOperator,'name'|'technical_profile'|'host'|'port'|'transport'|'auth_mode'|'realm'|'signaling_cidrs'|'options'|'shared_signaling'|'status'>;

export class SipOperatorError extends Error {}

export async function listSipOperators(client:SupabaseClient,organizationId:string,signal?:AbortSignal):Promise<SipOperatorCatalog>{
 const result=await pbxRequest(abort=>client.rpc('pbx_list_sip_operators',{p_organization_id:organizationId}).abortSignal(abort),'Consulta das operadoras',{signal});
 const value=result.data as {platform_admin?:boolean;shared_signaling_ready?:boolean;operators?:SipOperator[]}|null;
 if(result.error||!value||!Array.isArray(value.operators))throw new SipOperatorError('Catálogo de operadoras indisponível.');
 return {platformAdmin:value.platform_admin===true,sharedSignalingReady:value.shared_signaling_ready===true,operators:value.operators};
}

export async function saveSipOperator(client:SupabaseClient,operator:{id:string;revision:number}|null,input:SipOperatorInput,signal?:AbortSignal):Promise<void>{
 const result=await pbxRequest(abort=>client.rpc('pbx_save_sip_operator',{p_operator_id:operator?.id??null,p_expected_revision:operator?.revision??null,p_operator:input}).abortSignal(abort),'Salvar operadora',{signal});
 if(!result.error)return;
 const code=result.error.code;
 throw new SipOperatorError(code==='23505'?'Já existe uma operadora com este nome.'
  :code==='40001'?'A operadora foi alterada por outra pessoa. Atualize e revise.'
  :code==='23514'?'Confira os dados: servidor sem prefixos, porta válida e redes de sinalização específicas, nunca faixas abertas.'
  :code==='42501'?'Somente a administração da plataforma altera o catálogo.'
  :'Alteração sem confirmação. Atualize antes de repetir.');
}

export async function listConnectionEvidence(client:SupabaseClient,organizationId:string,signal?:AbortSignal):Promise<ConnectionEvidence[]>{
 const result=await pbxRequest(abort=>client.rpc('pbx_sip_connection_evidence',{p_organization_id:organizationId}).abortSignal(abort),'Consulta das chamadas de teste',{signal});
 if(result.error||!Array.isArray(result.data))throw new SipOperatorError('Histórico de chamadas indisponível.');
 return result.data as ConnectionEvidence[];
}
