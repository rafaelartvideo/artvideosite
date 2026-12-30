// Bounded neural reranking. No global index or autonomous paid indexing.
export const EMBEDDING_MODEL="text-embedding-3-small";
export const EMBEDDING_DIMENSIONS=256;
export const MAX_CANDIDATES=12;
export type Equipment={category:string;brand:string;model:string};
type Candidate={id:string;title:string;body:string;source_url?:string;source_kind:string;scope:string;category?:string;brand?:string;model?:string;component?:string};
const normalize=(s:unknown)=>String(s??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
export function sameModel(a:Equipment,b:Candidate){return Boolean(normalize(a.brand)&&normalize(a.model)&&normalize(a.brand)===normalize(b.brand)&&normalize(a.model)===normalize(b.model));}
export function cosine(a:number[],b:number[]){
 if(a.length!==b.length||!a.length)return -1;
 let dot=0,aa=0,bb=0;
 for(let i=0;i<a.length;i++){if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))return -1;dot+=a[i]*b[i];aa+=a[i]**2;bb+=b[i]**2;}
 return aa&&bb?dot/Math.sqrt(aa*bb):-1;
}
export function rankCandidates(candidates:Candidate[],vectors:number[][],equipment:Equipment){
 return candidates.map((entry,i)=>({entry,score:cosine(vectors[0]||[],vectors[i+1]||[]),exact:sameModel(equipment,entry),position:i}))
 .filter(x=>x.score>=.40||x.exact&&x.score>=.25)
 .sort((a,b)=>Number(b.exact)-Number(a.exact)||b.score-a.score||a.position-b.position)
 .slice(0,4).map(x=>x.entry);
}
// Normalize vectors before storage and exact dot-product search.
export function unitVector(value:unknown):number[]|null{
 if(!Array.isArray(value)||value.length!==EMBEDDING_DIMENSIONS||!value.every(Number.isFinite))return null;
 const norm=Math.sqrt(value.reduce((sum,v)=>sum+v*v,0));
 if(!Number.isFinite(norm)||norm<=0)return null;
 return value.map(v=>v/norm);
}
export async function embedTexts(key:string,input:string[]){
 if(!input.length||input.length>13||input.some(s=>!s.trim()||s.length>8000))throw Error("Entrada de indexação inválida.");
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 try{
  const response=await fetch("https://api.openai.com/v1/embeddings",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({model:EMBEDDING_MODEL,input,dimensions:EMBEDDING_DIMENSIONS,encoding_format:"float"}),signal:controller.signal});
  if(!response.ok){
   if([400,401,403,404,429].includes(response.status))return {vectors:[],tokens:0,rejected:true};
   throw Error("Consumo da busca semântica não confirmado.");
  }
  const data=await response.json(),tokens=data.usage?.total_tokens;
  if(!Number.isSafeInteger(tokens)||tokens<0)throw Error("Consumo da busca semântica não confirmado.");
  const vectors:(number[]|null)[]=Array.from({length:input.length},()=>null);
  for(const item of Array.isArray(data.data)?data.data:[]){
   if(Number.isInteger(item.index)&&item.index>=0&&item.index<input.length)vectors[item.index]=unitVector(item.embedding);
  }
  return {vectors,tokens,rejected:false};
 }finally{clearTimeout(timer);}
}
export async function semanticRerank({key,query,candidates,equipment,clean}:{key:string;query:string;candidates:Candidate[];equipment:Equipment;clean:(s:unknown,n:number)=>string}){
 const rows=candidates.slice(0,MAX_CANDIDATES);
 if(!rows.length||!query.trim())return {entries:[],tokens:0};
 const input=[clean(query,2400),...rows.map(r=>clean([r.category,r.brand,r.model,r.component,r.title,r.body].filter(Boolean).join("\n"),1400))];
 const result=await embedTexts(key,input);
 if(result.vectors.length!==input.length||result.vectors.some(v=>!v))return {entries:[],tokens:result.tokens};
 return {entries:rankCandidates(rows,result.vectors as number[][],equipment),tokens:result.tokens};
}
export function persistentIndexEnabled(){return Deno.env.get("UNI_PERSISTENT_INDEX_ENABLED")==="true";}
const indexId=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const cleanIndexText=(value:unknown)=>String(value??"").slice(0,8000)
 .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,"[email]")
 .replace(/\b\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}\b/g,"[documento]")
 .replace(/\b(?:\+?55\s*)?\(?\d{2}\)?[\s.-]*9?\d{4}[\s.-]*\d{4}\b/g,"[telefone]")
 .replace(/https?:\/\/\S+/gi,"[link]");
/** Caller has already verified tenant management or platform administration. Never trust global from client. */
export async function handleUniIndex({db,organizationId,userId,body,global,respond}:{db:any;organizationId:string;userId:string;body:any;global:boolean;respond:(body:unknown,status?:number)=>Response}){
 if(!persistentIndexEnabled())return respond({error:"Indexação vetorial ainda não habilitada pela Union."},403);
 if(typeof body.entry_id!=="string"||!indexId.test(body.entry_id)||body.confirm_index!==true)return respond({error:"Confirme a indexação do registro aprovado."},400);
 const key=Deno.env.get("OPENAI_API_KEY");
 if(!key)return respond({error:"Indexação indisponível."},503);
 const {data,error}=await db.rpc("uni_knowledge_index_claim",{p_org:organizationId,p_user:userId,p_entry:body.entry_id,p_global:global});
 const job=data?.[0];
 if(error||!job?.reservation_id||typeof job.content!=="string"){
  const messages=["Conhecimento aprovado indisponível","Indexação pendente de conciliação","Conhecimento já indexado","Uni não contratado ou indisponível","Sem permissão para utilizar o Uni","Limite mensal do Uni atingido","Limite diário do Uni atingido","Aguarde antes de enviar novamente"];
  return respond({error:messages.includes(error?.message)?error.message:"Não foi possível reservar a indexação."},409);
 }
 try{
  const result=await embedTexts(key,[cleanIndexText(job.content)]);
  const {data:state,error:finishError}=await db.rpc("uni_knowledge_index_finish",{p_entry:body.entry_id,p_reservation:job.reservation_id,p_vector:result.vectors[0]||null,p_tokens:result.tokens,p_rejected:result.rejected});
  if(finishError)return respond({error:"Indexação pendente de conciliação."},503);
  if(state!=="ready")return respond({error:"Não foi possível gerar o vetor. Confira o estado do registro antes de tentar novamente."},503);
  return respond({success:true,index_state:state});
 }catch{
  return respond({error:"Indexação interrompida. Reserva mantida para conciliação."},503);
 }
}
