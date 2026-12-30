// Seleção de modelo por finalidade. O navegador e o aplicativo nunca escolhem o identificador:
// o agente usa a faixa em uni_model_prices (identificador e preço, por uni_agent_reserve).
import { EMBEDDING_MODEL } from "./uni-semantic.ts";

// Usado por union-ai-expense, que é uma função separada; um teste confere que os dois não divergem.
export const DOCUMENT_MODEL="gpt-6-luna";
type Purpose={purpose:string;label:string;tier?:"standard"|"advanced"|"transcribe";model?:string};
export const UNI_PURPOSES:Purpose[]=[
 {purpose:"transcription",label:"Transcrição de voz",tier:"transcribe"},
 {purpose:"command",label:"Comandos simples",tier:"standard"},
 {purpose:"query",label:"Consultas ao CRM",tier:"standard"},
 {purpose:"image",label:"Imagens na conversa",tier:"standard"},
 {purpose:"reasoning",label:"Raciocínio avançado",tier:"advanced"},
 {purpose:"semantic_search",label:"Busca semântica",model:EMBEDDING_MODEL},
 {purpose:"document",label:"Leitura de documentos",model:DOCUMENT_MODEL},
 // Sem modelo escolhido: exige adaptador próprio e teste real antes de ser oferecido.
 {purpose:"realtime_voice",label:"Voz em tempo real"},
];
export type ModelCheck={purpose:string;label:string;model:string|null;status:"listed"|"missing"|"not_configured"};
/** Confere os identificadores na lista da conta do provedor. Listado não prova capacidade: isso só uma chamada real. */
export function checkModels(tiers:{tier:string;model:string}[],available:Set<string>):ModelCheck[]{
 return UNI_PURPOSES.map(({purpose,label,tier,model})=>{
  const id=model||tiers.find(row=>row.tier===tier)?.model||null;
  return {purpose,label,model:id,status:!id?"not_configured":available.has(id)?"listed":"missing"};
 });
}
