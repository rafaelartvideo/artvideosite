import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const samples={
 feminino:{path:"boas_vindas_feminino.wav",size:82416,sha:"d644e6de03c4896373702404c01ca2523afbb38ada27f12d4330626082a5668f"},
 masculino:{path:"boas_vindas_masculino.wav",size:86596,sha:"1f7bcf9ba175c5c6b9bf69e46790218f6395fef12696f5bf5f93bfccfb1efbc6"},
} as const;
const bucket="pbx-voice-previews";
const response=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const decode=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const digest=async(raw:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw as BufferSource)),n=>n.toString(16).padStart(2,"0")).join("");

Deno.serve(async request=>{
 if(request.method!=="POST")return response(405,{error:"Método não permitido"});
 const voice=request.headers.get("X-Pbx-Voice");
 if(voice!=="feminino"&&voice!=="masculino")return response(400,{error:"Amostra inválida"});
 const sample=samples[voice];
 if(request.headers.get("content-type")!=="audio/wav"||request.headers.get("content-length")!==String(sample.size))return response(400,{error:"Formato inválido"});
 const id=request.headers.get("X-Pbx-Agent")||"",time=request.headers.get("X-Pbx-Time")||"",signature=request.headers.get("X-Pbx-Signature")||"";
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)||!/^\d{13}$/.test(time)||Math.abs(Date.now()-Number(time))>120000||!(/^[A-Za-z0-9+/]{86}==$/.test(signature)))return response(401,{error:"Identificação inválida"});
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return response(503,{error:"Serviço indisponível"});
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 try{
  const {data:agent,error:a}=await admin.from("pbx_agents").select("id,organization_id,enabled,public_key").eq("id",id).eq("enabled",true).maybeSingle();
  if(a||!agent)return response(403,{error:"Agente não autorizado"});
  const {data:org,error:o}=await admin.from("organizations").select("status,settings").eq("id",agent.organization_id).eq("status","active").maybeSingle();
  if(o||!org||!([true,"true"].includes(org.settings?.is_platform_operator)))return response(403,{error:"Somente a Union World"});
  const pk=await crypto.subtle.importKey("raw",decode(agent.public_key) as BufferSource,{name:"Ed25519"},false,["verify"]);
  const message=["union-pbx-voice-bootstrap-v1",id,time,voice,sample.sha].join("\n");
  if(!await crypto.subtle.verify("Ed25519",pk,decode(signature) as BufferSource,new TextEncoder().encode(message)))return response(401,{error:"Assinatura inválida"});
  // This endpoint accepts only two immutable, pre-reviewed byte sequences.
  // Replaying a valid request cannot replace a file or alter any tenant.
  const reader=request.body?.getReader();
  if(!reader)return response(400,{error:"Arquivo ausente"});
  const raw=new Uint8Array(sample.size);let length=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;if(length+value.length>raw.length){await reader.cancel();return response(413,{error:"Tamanho inválido"});}raw.set(value,length);length+=value.length;}}finally{reader.releaseLock();}
  if(length!==sample.size||await digest(raw)!==sample.sha)return response(400,{error:"Arquivo divergente"});
  const storage=admin.storage.from(bucket);
  const {error:writeError}=await storage.upload(sample.path,raw,{contentType:"audio/wav",upsert:false});
  if(writeError){
   const {data:existing,error:readError}=await storage.download(sample.path);
   if(readError||!existing||existing.size!==sample.size||await digest(new Uint8Array(await existing.arrayBuffer()))!==sample.sha)return response(409,{error:"Amostra existente divergente ou envio indisponível"});
  }
  return response(200,{ok:true,voice});
 }catch{return response(503,{error:"Publicação indisponível"});}
});
