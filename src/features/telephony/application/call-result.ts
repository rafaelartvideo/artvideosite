/** JsSIP reports pre-answer cancellations and rejections through "failed".
 * Distinguish intentional termination from a genuine signaling/media failure. */
export function callEndMessage(failed:boolean,answered:boolean,locallyEnded:boolean,cause?:unknown,status?:unknown,options?:{incoming?:boolean;reasonHeader?:unknown}):string{
 const reason=String(cause||"").toLowerCase();
 const code=Number(status);
 const header=String(options?.reasonHeader||"");
 if(locallyEnded)return "Chamada encerrada.";
 // Only report another operator when SIP explicitly identifies that outcome.
 if(options?.incoming&&!answered&&(/\bQ\.850\s*;[^,]*\bcause\s*=\s*26\b/i.test(header)||/\bSIP\s*;[^,]*\bcause\s*=\s*200\b[^,]*\b(?:call completed|answered) elsewhere\b/i.test(header)))return "Chamada atendida por outro ramal.";
 if(options?.incoming&&!answered&&(!failed||reason==="canceled"||reason==="cancelled"||code===487))return "Chamada finalizada neste ramal.";
 if(!failed||reason==="canceled"||reason==="cancelled"||reason==="bye"||reason==="terminated"||code===487)return "Chamada encerrada.";
 if(answered)return "Chamada interrompida.";
 if(reason==="busy"||code===486||code===600)return "Número ocupado.";
 if(reason==="rejected"||code===603)return "Chamada recusada.";
 if(reason==="no answer"||reason==="expires"||code===480)return "Chamada não atendida.";
 return "Não foi possível completar a chamada.";
}
