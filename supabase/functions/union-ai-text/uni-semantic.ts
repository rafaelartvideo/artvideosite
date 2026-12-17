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
// Explicitly bounded input; no URLs, customer fields, images or history.
export async function semanticRerank({key,query,candidates,equipment,clean}:{key:string;query:string;candidates:Candidate[];equipment:Equipment;clean:(s:unknown,n:number)=>string}){
 const rows=candidates.slice(0,MAX_CANDIDATES);
 if(!rows.length||!query.trim())return {entries:[],tokens:0};
 const input=[clean(query,2400),...rows.map(r=>clean([r.category,r.brand,r.model,r.component,r.title,r.body].filter(Boolean).join("\n"),1400))];
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 try{
  const response=await fetch("https://api.openai.com/v1/embeddings",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({model:EMBEDDING_MODEL,input,dimensions:EMBEDDING_DIMENSIONS,encoding_format:"float"}),signal:controller.signal});
  if(!response.ok){
   // Explicit rejection has no known inference charge; ambiguous failure must preserve reservation.
   if([400,401,403,404,429].includes(response.status))return {entries:[],tokens:0};
   throw Error("Consumo da busca semântica não confirmado.");
  }
  const data=await response.json(),tokens=data.usage?.total_tokens;
  if(!Number.isSafeInteger(tokens)||tokens<0)throw Error("Consumo da busca semântica não confirmado.");
  const vectors:number[][]=[];
  for(const item of Array.isArray(data.data)?data.data:[]){
   if(Number.isInteger(item.index)&&item.index>=0&&item.index<input.length&&Array.isArray(item.embedding)&&item.embedding.length===EMBEDDING_DIMENSIONS&&item.embedding.every(Number.isFinite))vectors[item.index]=item.embedding;
  }
  // A billed response with invalid vectors still reports its usage.
  if(input.some((_,i)=>!vectors[i]))return {entries:[],tokens};
  return {entries:rankCandidates(rows,vectors,equipment),tokens};
 }finally{clearTimeout(timer);}
}
