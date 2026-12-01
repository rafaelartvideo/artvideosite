/** JsSIP reports pre-answer cancellations and rejections through "failed".
 * Distinguish intentional termination from a genuine signaling/media failure. */
export function callEndMessage(failed:boolean,answered:boolean,locallyEnded:boolean,cause?:unknown,status?:unknown):string{
 const reason=String(cause||"").toLowerCase();
 const code=Number(status);
 if(!failed||locallyEnded||reason==="canceled"||reason==="cancelled"||reason==="bye"||reason==="terminated"||code===487)return "Chamada encerrada.";
 if(answered)return "Chamada interrompida.";
 if(reason==="busy"||code===486||code===600)return "Número ocupado.";
 if(reason==="rejected"||code===603)return "Chamada recusada.";
 if(reason==="no answer"||reason==="expires"||code===480)return "Chamada não atendida.";
 return "Não foi possível completar a chamada.";
}
