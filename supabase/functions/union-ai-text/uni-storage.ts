export type UniScope={organizationId:string;userId:string;orderId:string|null;technicianContext:boolean;guided?:boolean;permissionScope:string};
export async function auditUni(db:any,organizationId:string,actorId:string,event:string,entityId:string|null,metadata:Record<string,unknown>={}){
 try{await db.from("uni_audit").insert({organization_id:organizationId,actor_id:actorId,event,entity_id:entityId,metadata});}
 catch{/* A trilha não pode desfazer uma operação já concluída. */}
}
export const uniUUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function scopedThreads(db:any,scope:UniScope,columns="id,title,updated_at"){
 let query=db.from("uni_threads").select(columns).eq("organization_id",scope.organizationId).eq("user_id",scope.userId).eq("permission_scope",scope.permissionScope).eq("technician_context",scope.technicianContext).eq("guided",scope.guided===true);
 return scope.orderId?query.eq("order_id",scope.orderId):query.is("order_id",null);
}
export async function loadUniThread(db:any,scope:UniScope,id:string){
 if(!uniUUID.test(id))return null;
 const {data,error}=await scopedThreads(db,scope).eq("id",id).maybeSingle();
 if(error)throw Error("Não foi possível consultar a conversa.");
 return data;
}
export async function createUniThread(db:any,scope:UniScope,title:string){
 const {data,error}=await db.from("uni_threads").insert({
  organization_id:scope.organizationId,user_id:scope.userId,order_id:scope.orderId,technician_context:scope.technicianContext,guided:scope.guided===true,permission_scope:scope.permissionScope,title:title.slice(0,100)
 }).select("id,title,updated_at").single();
 if(error||!data)throw Error("Não foi possível criar a conversa.");
 return data;
}
export async function loadUniTurns(db:any,scope:UniScope,id:string,limit=50){
 const {data,error}=await db.from("uni_turns").select("id,question,answer,model,sources,consulted,created_at")
 .eq("thread_id",id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId)
 .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(limit);
 if(error)throw Error("Não foi possível carregar mensagens.");
 return (data||[]).reverse();
}
// Keyset pagination uses a server-resolved anchor rather than client-provided filter syntax.
export async function loadUniHistoryPage(db:any,scope:UniScope,id:string,before?:string){
 const pageSize=25;
 let query=db.from("uni_turns").select("id,question,answer,model,sources,consulted,created_at").eq("thread_id",id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId);
 if(before){
  if(!uniUUID.test(before))throw Error("Cursor inválido.");
  const {data:anchor,error}=await db.from("uni_turns").select("id,created_at").eq("id",before).eq("thread_id",id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId).maybeSingle();
  if(error||!anchor||!uniUUID.test(anchor.id)||typeof anchor.created_at!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(anchor.created_at))throw Error("Cursor indisponível.");
  query=query.or("created_at.lt."+anchor.created_at+",and(created_at.eq."+anchor.created_at+",id.lt."+anchor.id+")");
 }
 const {data,error}=await query.order("created_at",{ascending:false}).order("id",{ascending:false}).limit(pageSize+1);
 if(error)throw Error("Não foi possível carregar mensagens.");
 const rows=Array.isArray(data)?data:[],page=rows.slice(0,pageSize);
 return {turns:page.reverse(),next_before:rows.length>pageSize?page[0]?.id||null:null};
}
export async function saveUniTurn(db:any,scope:UniScope,id:string,requestId:string,question:string,answer:string,model:string,sources:any[],consulted:unknown[]=[]){
 const {error}=await db.from("uni_turns").insert({thread_id:id,organization_id:scope.organizationId,user_id:scope.userId,request_id:requestId,question:question.slice(0,4000),answer:answer.slice(0,16000),model,sources:sources.slice(0,12),consulted:consulted.slice(0,8)});
 if(error)throw Error("Resposta gerada, mas não foi possível salvar o histórico.");
 await db.from("uni_threads").update({updated_at:new Date().toISOString()}).eq("id",id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId);
}
export async function handleUniHistory(db:any,scope:UniScope,body:any,respond:(body:unknown,status?:number)=>Response){
 if(body.action==="uni_threads"){
  // Busca no título e no texto das mensagens do próprio usuário. Sem curingas vindos do cliente.
  const term=String(body.query??"").replace(/[^\p{L}\p{N} -]/gu," ").replace(/\s+/g," ").trim().slice(0,60);
  let query=scopedThreads(db,scope);
  if(term){
   const [turns,titles]=await Promise.all([
    db.from("uni_turns").select("thread_id").eq("organization_id",scope.organizationId).eq("user_id",scope.userId).or(`question.ilike.*${term}*,answer.ilike.*${term}*`).limit(200),
    scopedThreads(db,scope,"id").ilike("title",`%${term}%`).limit(40),
   ]);
   if(turns.error||titles.error)return respond({error:"Não foi possível pesquisar as conversas."},503);
   const ids=[...new Set([...(titles.data||[]).map((t:any)=>t.id),...(turns.data||[]).map((t:any)=>t.thread_id)])];
   if(!ids.length)return respond({success:true,threads:[]});
   query=query.in("id",ids.slice(0,100));
  }
  const {data,error}=await query.order("updated_at",{ascending:false}).limit(40);
  return error?respond({error:"Não foi possível carregar conversas."},503):respond({success:true,threads:data||[]});
 }
 if(typeof body.thread_id!=="string"||!uniUUID.test(body.thread_id))return respond({error:"Conversa inválida."},400);
 const thread=await loadUniThread(db,scope,body.thread_id);
 if(!thread)return respond({error:"Conversa indisponível."},404);
 if(body.action==="uni_history"){
  if(body.before!=null&&(typeof body.before!=="string"||!uniUUID.test(body.before)))return respond({error:"Cursor inválido."},400);
  const page=await loadUniHistoryPage(db,scope,thread.id,body.before);
  // Todos os cartões da conversa, com o estado real: pendente, expirado, descartado ou concluído.
  const {data:actions}=body.before?{data:[]}:await db.from("uni_actions").select("id,kind,summary,payload,status,expires_at,fingerprint,result,created_at").eq("thread_id",thread.id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId).order("created_at",{ascending:false}).limit(20);
  const now=Date.now();
  return respond({success:true,thread,...page,actions:(Array.isArray(actions)?actions:[]).reverse().map(({result,...action}:any)=>({...action,
   status:action.status==="pending"&&Date.parse(action.expires_at)<=now?"expired":action.status,message:result?.message||undefined,entry_id:result?.entry_id||undefined}))});
 }
 if(body.action==="uni_rename"){
  const title=String(body.title??"").replace(/\s+/g," ").trim().slice(0,100);
  if(!title)return respond({error:"Informe um nome para a conversa."},400);
  const {error}=await db.from("uni_threads").update({title}).eq("id",thread.id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId);
  return error?respond({error:"Não foi possível renomear a conversa."},503):respond({success:true,title});
 }
 if(body.action==="uni_delete"){
  const {error}=await db.from("uni_threads").delete().eq("id",thread.id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId);
  if(error)return respond({error:"Não foi possível excluir a conversa."},503);
  await auditUni(db,scope.organizationId,scope.userId,"thread_deleted",thread.id);
  return respond({success:true});
 }
 return respond({error:"Ação inválida."},400);
}
export async function findUniKnowledge(db:any,organizationId:string,query:string,allowPrivate:boolean,equipment?:{category:string;brand:string;model:string}){
 const terms=query.normalize("NFKC").match(/[\p{L}\p{N}][\p{L}\p{N}._-]{2,}/gu)||[];
 const useful=[...new Set(terms.map(t=>t.toLowerCase()).filter(t=>!["como","qual","quais","para","uma","com","essa","esse","esta","este","que","tem","não","por","dos","das","sobre","teste","equipamento","próximo","modelo","marca","sintomas","diagnosis"].includes(t)))].slice(0,12);
 if(!useful.length)return [];
 const {data,error}=await db.rpc("uni_knowledge_search",{p_org:organizationId,p_query:useful.join(" OR "),p_private:allowPrivate,...(equipment&&Object.values(equipment).some(Boolean)?{p_equipment:equipment}:{})});
 if(error)throw Error("Base técnica temporariamente indisponível.");
 return Array.isArray(data)?data.slice(0,4):[];
}

export async function handleUniManagement(db:any,scope:UniScope,body:any,permissions:Set<unknown>,settings:any,respond:(body:unknown,status?:number)=>Response,identity:Record<string,unknown>={}){
 const reply=(error:string,status=400)=>respond({error},status);
 const canManage=permissions.has("uni.knowledge.manage");
 if(body.action==="uni_status")return respond({success:true,allow_advanced:settings?.allow_advanced===true,allow_web_search:settings?.allow_web_search===true,can_manage_knowledge:canManage,...identity});
 if(body.action==="uni_usage"){
  if(!permissions.has("uni.usage.view")&&!permissions.has("settings.update"))return reply("Sem acesso ao consumo da empresa.",403);
  const {data,error}=await db.rpc("uni_agent_usage_summary",{p_org:scope.organizationId});
  if(error)return reply("Consumo indisponível.",503);
  const ids=(data?.by_user||[]).map((u:any)=>u.user_id);
  const {data:people}=ids.length?await db.from("profiles").select("id,full_name").in("id",ids):{data:[]};
  const names=new Map((people||[]).map((p:any)=>[p.id,p.full_name]));
  return respond({success:true,usage:{...data,by_user:(data?.by_user||[]).map((u:any)=>({...u,name:names.get(u.user_id)||null}))},monthly_budget_usd:Number(settings?.monthly_budget_usd||0)});
 }
 if(!canManage)return reply("Sem permissão para gerenciar conhecimento.",403);
 if(body.action==="uni_knowledge_list"){
  const {data,error}=await db.from("uni_knowledge").select("id,category,brand,model,component,title,body,source_url,source_kind,status,created_at,index_state,indexed_at")
  .eq("organization_id",scope.organizationId).order("created_at",{ascending:false}).limit(100);
  return error?reply("Não foi possível carregar a base técnica.",503):respond({success:true,entries:data||[],index_available:Deno.env.get("UNI_PERSISTENT_INDEX_ENABLED")==="true"});
 }
 if(body.action==="uni_knowledge_create"){
  const text=(k:string,n:number)=>typeof body[k]==="string"?body[k].trim().slice(0,n):"";
  const title=text("title",180),content=text("content",6000),kind=text("source_kind",30),source=text("source_url",1000);
  if(!title||!content||!["manual","bulletin","validated_repair","procedure"].includes(kind))return reply("Preencha título, conhecimento e tipo.");
  if(body.confirm_no_personal_data!==true)return reply("Confirme que o conteúdo não contém dados pessoais nem dados de clientes.");
  if(source){try{if(new URL(source).protocol!=="https:")return reply("Informe uma fonte HTTPS.");}catch{return reply("Fonte inválida.");}}
  const {error}=await db.from("uni_knowledge").insert({organization_id:scope.organizationId,created_by:scope.userId,category:text("category",100),brand:text("brand",100),model:text("model",120),component:text("component",120),title,body:content,source_kind:kind,source_url:source||null,status:"draft"});
  return error?reply("Não foi possível cadastrar o conhecimento.",503):respond({success:true});
 }
 if(body.action==="uni_knowledge_review"){
  if(typeof body.entry_id!=="string"||!uniUUID.test(body.entry_id)||!["approved","archived"].includes(body.status))return reply("Revisão inválida.");
  if(body.status==="approved"&&body.confirm_validated!==true)return reply("Confirme a revisão técnica e a autorização de uso.");
  const {data,error}=await db.from("uni_knowledge").update({status:body.status,approved_by:body.status==="approved"?scope.userId:null,approved_at:body.status==="approved"?new Date().toISOString():null})
   .eq("id",body.entry_id).eq("organization_id",scope.organizationId).in("status",body.status==="approved"?["draft"]:["draft","approved"]).select("id").maybeSingle();
  if(error||!data)return reply("Registro indisponível ou já revisado.",409);
  await auditUni(db,scope.organizationId,scope.userId,"knowledge_"+body.status,data.id);
  return respond({success:true});
 }
 return reply("Ação inválida.");
}
