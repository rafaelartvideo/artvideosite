export type UniScope={organizationId:string;userId:string;orderId:string|null;technicianContext:boolean;permissionScope:string};
export const uniUUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function scopedThreads(db:any,scope:UniScope,columns="id,title,updated_at"){
 let query=db.from("uni_threads").select(columns).eq("organization_id",scope.organizationId).eq("user_id",scope.userId).eq("permission_scope",scope.permissionScope).eq("technician_context",scope.technicianContext);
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
  organization_id:scope.organizationId,user_id:scope.userId,order_id:scope.orderId,technician_context:scope.technicianContext,permission_scope:scope.permissionScope,title:title.slice(0,100)
 }).select("id,title,updated_at").single();
 if(error||!data)throw Error("Não foi possível criar a conversa.");
 return data;
}
export async function loadUniTurns(db:any,scope:UniScope,id:string,limit=50){
 const {data,error}=await db.from("uni_turns").select("id,question,answer,model,sources,created_at")
 .eq("thread_id",id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId)
 .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(limit);
 if(error)throw Error("Não foi possível carregar mensagens.");
 return (data||[]).reverse();
}
export async function saveUniTurn(db:any,scope:UniScope,id:string,requestId:string,question:string,answer:string,model:string,sources:any[]){
 const {error}=await db.from("uni_turns").insert({thread_id:id,organization_id:scope.organizationId,user_id:scope.userId,request_id:requestId,question:question.slice(0,4000),answer:answer.slice(0,16000),model,sources:sources.slice(0,12)});
 if(error)throw Error("Resposta gerada, mas não foi possível salvar o histórico.");
 await db.from("uni_threads").update({updated_at:new Date().toISOString()}).eq("id",id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId);
}
export async function handleUniHistory(db:any,scope:UniScope,body:any,respond:(body:unknown,status?:number)=>Response){
 if(body.action==="uni_threads"){
  const {data,error}=await scopedThreads(db,scope).order("updated_at",{ascending:false}).limit(40);
  return error?respond({error:"Não foi possível carregar conversas."},503):respond({success:true,threads:data||[]});
 }
 if(typeof body.thread_id!=="string"||!uniUUID.test(body.thread_id))return respond({error:"Conversa inválida."},400);
 const thread=await loadUniThread(db,scope,body.thread_id);
 if(!thread)return respond({error:"Conversa indisponível."},404);
 if(body.action==="uni_history")return respond({success:true,thread,turns:await loadUniTurns(db,scope,thread.id)});
 if(body.action==="uni_delete"){
  const {error}=await db.from("uni_threads").delete().eq("id",thread.id).eq("organization_id",scope.organizationId).eq("user_id",scope.userId);
  return error?respond({error:"Não foi possível excluir a conversa."},503):respond({success:true});
 }
 return respond({error:"Ação inválida."},400);
}
export async function findUniKnowledge(db:any,organizationId:string,query:string,allowPrivate:boolean){
 const terms=query.normalize("NFKC").match(/[\p{L}\p{N}][\p{L}\p{N}._-]{2,}/gu)||[];
 const useful=[...new Set(terms.map(t=>t.toLowerCase()).filter(t=>!["como","qual","quais","para","uma","com","essa","esse","esta","este","que","tem","não","por","dos","das","sobre","teste","equipamento","próximo","modelo","marca","sintomas","diagnosis"].includes(t)))].slice(0,12);
 if(!useful.length)return [];
 const {data,error}=await db.rpc("uni_knowledge_search",{p_org:organizationId,p_query:useful.join(" OR "),p_private:allowPrivate});
 if(error)throw Error("Base técnica temporariamente indisponível.");
 return Array.isArray(data)?data.slice(0,4):[];
}
