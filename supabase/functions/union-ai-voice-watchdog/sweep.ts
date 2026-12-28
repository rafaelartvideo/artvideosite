// Desliga chamadas de voz órfãs: sem navegador, sem supervisor, vencidas ou mandadas parar.
// Só fecha a conta depois de o provedor confirmar o desligamento (ou informar que a chamada já não existe).
const GIVE_UP_MS=65*60_000; // O provedor encerra qualquer sessão aos 60 minutos.
export type SweepDeps={db:any;apiKey:string|undefined;fetch:typeof fetch;now:()=>number};
export async function hangup(deps:SweepDeps,callId:string){
 if(!deps.apiKey)return false;
 try{
  const response=await deps.fetch("https://api.openai.com/v1/realtime/calls/"+encodeURIComponent(callId)+"/hangup",
   {method:"POST",headers:{Authorization:"Bearer "+deps.apiKey},signal:AbortSignal.timeout(8_000)});
  return response.ok||response.status===404;
 }catch{return false;}
}
export async function sweepOrphanCalls(deps:SweepDeps){
 const {db}=deps,{data,error}=await db.rpc("uni_voice_sweep",{p_limit:25});
 if(error)throw Error("sweep_unavailable");
 const audit=async(row:any,event:string,metadata:Record<string,unknown>)=>{
  try{await db.from("uni_audit").insert({organization_id:row.organization_id,actor_id:row.user_id,event,entity_id:row.session_id,metadata});}
  catch{/* a trilha não impede o desligamento */}
 };
 let ended=0,failed=0;
 for(const row of data||[]){
  const down=!row.call_id||await hangup(deps,row.call_id);
  if(!down){
   const {data:session}=await db.from("uni_voice_sessions").select("started_at").eq("id",row.session_id).maybeSingle();
   // Ainda pode estar viva: fica para a próxima passada.
   if(!(deps.now()-Date.parse(session?.started_at||"")>GIVE_UP_MS)){failed++;await audit(row,"voice_hangup_failed",{reason:row.reason});continue;}
  }
  const {data:cost,error:failure}=await db.rpc("uni_voice_finish",{p_session:row.session_id,p_reason:row.reason});
  if(failure){failed++;continue;}
  ended++;await audit(row,"voice_ended",{reason:row.reason,by:"watchdog",cost_usd:Number(cost||0),hangup:down});
 }
 return {ended,failed};
}
