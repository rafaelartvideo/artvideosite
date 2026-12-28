// Confirmação das ações propostas, preferências, retenção e transcrição de voz.
// O chamador (uni-chat) já validou licença, usuário e permissão uni.use.
import { resolveProvider } from "./uni-provider.ts";
import { redact } from "./uni-redact.ts";
import { auditUni } from "./uni-storage.ts";
import { EXPENSE_KIND } from "./uni-expense.ts";
import { featureDenial } from "./uni-licensing.ts";

export const UNI_ACTION_NAMES=["uni_action_confirm","uni_action_cancel","uni_preferences_get","uni_preferences_save","uni_history_purge","uni_settings_save","uni_transcribe","uni_speak"];
// Cabe em cerca de dois minutos de fala, dentro da reserva de um pedido.
const SPEECH_CHARS=1800;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUDIO_TYPES=["audio/webm","audio/ogg","audio/mp4","audio/mpeg","audio/wav"];
type Args={db:any;userClient:any;organizationId:string;userId:string;body:any;permissions:Set<unknown>;channel?:string;entitlement?:any;respond:(body:unknown,status?:number)=>Response};

async function executeAction({userClient,db,organizationId,userId,permissions}:Args,action:any):Promise<{ok:boolean;message:string;entity?:string}>{
 const payload=action.payload||{};
 const read=permissions.has("orders.view")&&permissions.has("orders.details.view");
 if(action.kind==="order_history_note"){
  if(!read||!permissions.has("orders.history.create"))return {ok:false,message:"Seu perfil não pode mais registrar notas nesta OS."};
  // Gravação pelo cliente do próprio usuário: a política RLS do histórico decide.
  // Sem .select(): ler o histórico exige outra permissão, e quem só pode criar a nota seria recusado.
  const id=crypto.randomUUID();
  const {error}=await userClient.from("service_order_history_notes").insert({id,organization_id:organizationId,service_order_id:action.order_id,author_id:userId,content:String(payload.content||"").slice(0,1500)});
  return error?{ok:false,message:"O CRM recusou a gravação da nota."}:{ok:true,message:"Nota registrada no histórico da OS.",entity:id};
 }
 if(action.kind==="knowledge_draft"){
  if(!read||!permissions.has("uni.knowledge.manage"))return {ok:false,message:"Seu perfil não pode mais registrar memória técnica."};
  const {data:order,error}=await userClient.from("service_orders").select("id,is_solved,completed_at,cancelled_at,closure_outcome,cannot_be_solved").eq("id",action.order_id).eq("organization_id",organizationId).maybeSingle();
  if(error||!order||order.is_solved!==true||!order.completed_at||order.cancelled_at||order.closure_outcome||order.cannot_be_solved===true)return {ok:false,message:"A OS não está mais concluída e solucionada."};
  const {data,error:saveError}=await db.from("uni_knowledge").insert({organization_id:organizationId,source_order_id:order.id,created_by:userId,category:payload.category||"",brand:payload.brand||"",model:payload.model||"",component:payload.component||"",
   title:("Reparo confirmado · "+payload.brand+" "+payload.model).slice(0,180),body:["Sintomas: "+payload.symptoms,"Testes confirmados: "+payload.tests,"Causa: "+payload.cause,"Solução: "+payload.solution].join("\n").slice(0,6000),source_kind:"validated_repair",status:"draft"}).select("id").single();
  if(saveError?.code==="23505")return {ok:false,message:"Esta OS já possui memória técnica ativa."};
  return saveError||!data?{ok:false,message:"Não foi possível registrar a memória técnica."}:{ok:true,message:"Rascunho enviado para revisão na base técnica.",entity:data.id};
 }
 return {ok:false,message:"Ação desconhecida."};
}

// Recusas levantadas pelas regras do banco: a transação foi desfeita e a mensagem pode ser exibida.
const BUSINESS_ERRORS=["22023","23503","23505","42501","P0001","P0002"];
async function confirmExpense({db,userClient,organizationId,userId,body,respond}:Args,actionId:string){
 const {data,error}=await userClient.rpc("uni_confirm_expense",{p_action_id:actionId,p_fingerprint:typeof body.fingerprint==="string"?body.fingerprint:null,p_allow_duplicate:body.allow_duplicate===true});
 if(error||!data){
  const refused=BUSINESS_ERRORS.includes(error?.code);
  await auditUni(db,organizationId,userId,"expense_failed",actionId,{code:String(error?.code||"unknown")});
  // A proposta continua pendente; repetir é seguro porque a mesma proposta não lança duas vezes.
  return respond({success:true,status:"pending",message:refused?"Nada foi gravado. "+String(error.message).slice(0,200):"Não foi possível confirmar agora. Toque em confirmar novamente: a mesma prévia não gera lançamento duplicado."});
 }
 const link=data.entry_id?"/admin/finance/payables/"+data.entry_id:null;
 if(data.status==="possible_duplicate")return respond({success:true,status:"pending",duplicate:true,entry_id:data.entry_id,link,message:"Já existe uma despesa parecida nesta data. Confira antes de lançar outra."});
 if(data.status==="executed")return respond({success:true,status:"executed",message:data.message,entry_id:data.entry_id,link,replayed:data.replayed===true});
 return respond({success:true,status:data.status,message:data.status==="expired"?"A prévia expirou. Nada foi gravado; peça uma nova.":"Esta prévia não está mais pendente. Nada foi gravado."});
}

async function transcribe({db,organizationId,userId,body,channel,entitlement,respond}:Args){
 const denied=featureDenial(entitlement,userId,"dictation");
 if(denied)return respond({error:denied},403);
 const mime=typeof body.mime==="string"?body.mime.split(";")[0].trim().toLowerCase():"";
 if(!AUDIO_TYPES.includes(mime)||typeof body.audio!=="string"||body.audio.length<100||body.audio.length>2_800_000||!/^[A-Za-z0-9+/]+={0,2}$/.test(body.audio))return respond({error:"Áudio inválido. Grave até 60 segundos."},400);
 const {data,error}=await db.rpc("uni_agent_reserve",{p_org:organizationId,p_user:userId,p_advanced:false,p_search:false,p_purpose:"transcribe"});
 const reservation=data?.[0];
 if(error||!reservation?.reservation_id){
  const permitted=["Uni não contratado ou indisponível","Limite mensal do Uni atingido","Limite diário do Uni atingido","Aguarde antes de enviar novamente"];
  return respond({error:permitted.includes(error?.message)?error.message:"Transcrição indisponível."},429);
 }
 const release=()=>db.from("uni_agent_usage").update({status:"failed",completed_at:new Date().toISOString()}).eq("id",reservation.reservation_id).eq("status","reserved");
 if(channel&&channel!=="crm_web")await db.from("uni_agent_usage").update({channel}).eq("id",reservation.reservation_id);
 const provider=resolveProvider(reservation.provider_id||"openai",name=>(globalThis as any).Deno?.env.get(name));
 if(!provider){await release();return respond({error:"Transcrição não configurada no servidor."},503);}
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),45_000);
 try{
  const audio=Uint8Array.from(atob(body.audio),char=>char.charCodeAt(0));
  const result=await provider.transcribe({model:reservation.model_id,audio,mime,signal:controller.signal});
  if(result.status==="rejected"){await release();return respond({error:"Não foi possível transcrever este áudio."},503);}
  const {error:finishError}=await db.rpc("uni_agent_finalize",{p_id:reservation.reservation_id,p_input:result.usage.input,p_output:result.usage.output,p_web_calls:0,p_embedding_tokens:0,p_audio_seconds:result.usage.audioSeconds});
  if(finishError)return respond({error:"Não foi possível contabilizar a transcrição."},503);
  return result.text?respond({success:true,text:result.text.slice(0,4000)}):respond({error:"Não foi possível entender o áudio."},422);
 }catch{return respond({error:"Transcrição interrompida. Tente novamente."},503);}
 finally{clearTimeout(timer);}
}

// Leitura com voz de IA: o texto chega da tela, sai sem dados pessoais e o áudio não é guardado no servidor.
async function speak({db,organizationId,userId,body,channel,entitlement,respond}:Args){
 const denied=featureDenial(entitlement,userId,"read_aloud");
 if(denied)return respond({error:denied},403);
 let text=typeof body.text==="string"?redact(body.text,4000).trim():"";
 if(!text)return respond({error:"Não há texto para ler."},400);
 if(text.length>SPEECH_CHARS){
  const cut=text.slice(0,SPEECH_CHARS),end=Math.max(cut.lastIndexOf(". "),cut.lastIndexOf("? "),cut.lastIndexOf("! "));
  text=(end>SPEECH_CHARS/2?cut.slice(0,end+1):cut)+" O restante está na tela.";
 }
 const {data,error}=await db.rpc("uni_agent_reserve",{p_org:organizationId,p_user:userId,p_advanced:false,p_search:false,p_purpose:"speech"});
 const reservation=data?.[0];
 if(error||!reservation?.reservation_id){
  const permitted=["Uni não contratado ou indisponível","Leitura em voz alta não contratada","Limite mensal do Uni atingido","Limite diário do Uni atingido","Aguarde antes de enviar novamente"];
  return respond({error:permitted.includes(error?.message)?error.message:"Voz de IA indisponível."},429);
 }
 const release=()=>db.from("uni_agent_usage").update({status:"failed",completed_at:new Date().toISOString()}).eq("id",reservation.reservation_id).eq("status","reserved");
 if(channel&&channel!=="crm_web")await db.from("uni_agent_usage").update({channel}).eq("id",reservation.reservation_id);
 const provider=resolveProvider(reservation.provider_id||"openai",name=>(globalThis as any).Deno?.env.get(name));
 if(!provider){await release();return respond({error:"Voz de IA não configurada no servidor."},503);}
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),60_000);
 try{
  const result=await provider.speak({model:reservation.model_id,text,voice:"marin",signal:controller.signal});
  if(result.status==="rejected"){await release();return respond({error:"Não foi possível gerar a voz agora."},503);}
  const {error:settleError}=await db.rpc("uni_agent_settle_audio",{p_id:reservation.reservation_id,p_usage:result.usage,p_duration:0});
  if(settleError)return respond({error:"Não foi possível contabilizar a leitura."},503);
  return respond({success:true,audio:result.audio,mime:result.mime});
 }catch{return respond({error:"A geração da voz foi interrompida. Tente novamente."},503);}
 finally{clearTimeout(timer);}
}

export async function handleUniActions(args:Args){
 const {db,organizationId,userId,body,permissions,respond}=args;
 if(body.action==="uni_transcribe")return await transcribe(args);
 if(body.action==="uni_speak")return await speak(args);
 if(body.action==="uni_preferences_get"){
  const [preferences,settings]=await Promise.all([
   db.from("uni_preferences").select("notes,auto_speak,image_consent_at").eq("organization_id",organizationId).eq("user_id",userId).maybeSingle(),
   db.from("uni_settings").select("history_retention_days").eq("organization_id",organizationId).maybeSingle(),
  ]);
  if(preferences.error||settings.error)return respond({error:"Preferências indisponíveis."},503);
  return respond({success:true,notes:preferences.data?.notes||"",auto_speak:preferences.data?.auto_speak===true,image_consent:Boolean(preferences.data?.image_consent_at),
   retention_days:settings.data?.history_retention_days||180,can_configure_retention:permissions.has("uni.knowledge.manage")||permissions.has("settings.update")});
 }
 if(body.action==="uni_preferences_save"){
  const row:Record<string,unknown>={organization_id:organizationId,user_id:userId,updated_at:new Date().toISOString()};
  if(typeof body.notes==="string")row.notes=redact(body.notes,500).trim();
  if(typeof body.auto_speak==="boolean")row.auto_speak=body.auto_speak;
  if(body.image_consent===true)row.image_consent_at=new Date().toISOString();
  const {error}=await db.from("uni_preferences").upsert(row,{onConflict:"organization_id,user_id"});
  return error?respond({error:"Não foi possível salvar as preferências."},503):respond({success:true});
 }
 if(body.action==="uni_history_purge"){
  if(body.confirm!==true)return respond({error:"Confirme a exclusão do histórico."},400);
  const {error}=await db.from("uni_threads").delete().eq("organization_id",organizationId).eq("user_id",userId);
  if(error)return respond({error:"Não foi possível excluir o histórico."},503);
  await auditUni(db,organizationId,userId,"history_purged",null);
  return respond({success:true});
 }
 if(body.action==="uni_settings_save"){
  if(!permissions.has("uni.knowledge.manage")&&!permissions.has("settings.update"))return respond({error:"Sem permissão para definir a retenção."},403);
  const days=body.retention_days;
  if(!Number.isInteger(days)||days<7||days>730)return respond({error:"Informe de 7 a 730 dias."},400);
  const {error}=await db.from("uni_settings").upsert({organization_id:organizationId,history_retention_days:days,updated_by:userId,updated_at:new Date().toISOString()},{onConflict:"organization_id"});
  if(error)return respond({error:"Não foi possível salvar a retenção."},503);
  await auditUni(db,organizationId,userId,"retention_changed",null,{days});
  return respond({success:true});
 }
 if(typeof body.action_id!=="string"||!UUID.test(body.action_id))return respond({error:"Ação inválida."},400);
 if(body.action==="uni_action_cancel"){
  const {data,error}=await db.from("uni_actions").update({status:"cancelled",decided_at:new Date().toISOString()}).eq("id",body.action_id).eq("organization_id",organizationId).eq("user_id",userId).eq("status","pending").select("id").maybeSingle();
  if(error||!data)return respond({error:"Esta ação não está mais pendente."},409);
  await auditUni(db,organizationId,userId,"action_cancelled",data.id);
  return respond({success:true,status:"cancelled"});
 }
 // A despesa é executada dentro do banco, com o acesso do próprio funcionário.
 const {data:proposal}=await db.from("uni_actions").select("kind").eq("id",body.action_id).eq("organization_id",organizationId).eq("user_id",userId).maybeSingle();
 // Recurso retirado depois da prévia também impede a confirmação.
 const denied=proposal?.kind?featureDenial(args.entitlement,userId,proposal.kind===EXPENSE_KIND?"finance_operations":proposal.kind==="knowledge_draft"?"technical_memory":"orders_operations"):null;
 if(denied)return respond({error:denied},403);
 if(proposal?.kind===EXPENSE_KIND)return await confirmExpense(args,body.action_id);
 // Reserva a execução de forma atômica: dois cliques não gravam duas vezes.
 const {data:action,error}=await db.from("uni_actions").update({status:"executing",decided_at:new Date().toISOString()})
  .eq("id",body.action_id).eq("organization_id",organizationId).eq("user_id",userId).eq("status","pending").gt("expires_at",new Date().toISOString())
  .select("id,kind,order_id,payload").maybeSingle();
 if(error||!action)return respond({error:"Esta ação expirou ou já foi decidida."},409);
 let outcome:{ok:boolean;message:string;entity?:string};
 try{outcome=await executeAction(args,action);}
 catch{outcome={ok:false,message:"Falha ao executar. Confira a OS antes de tentar novamente."};}
 const status=outcome.ok?"executed":"failed";
 await db.from("uni_actions").update({status,result:{message:outcome.message,entity_id:outcome.entity||null}}).eq("id",action.id).eq("organization_id",organizationId);
 await auditUni(db,organizationId,userId,"action_"+status,action.id,{kind:action.kind,order_id:action.order_id});
 return outcome.ok?respond({success:true,status,message:outcome.message}):respond({error:outcome.message},409);
}
