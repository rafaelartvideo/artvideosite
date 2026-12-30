import {createClient} from "npm:@supabase/supabase-js@2.112.3";
import {inspectPbxWav,PBX_MAX_NOTICE_SECONDS} from "../_shared/pbx-wav.mjs";
// Além das prévias, recebe uma única vez os avisos padrão que a central da Union já toca (default_*).
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const respond=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const decode=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
Deno.serve(async req=>{
 if(req.method!=="POST")return respond(405,{error:"Método inválido"});
 const id=req.headers.get("X-Pbx-Agent")||"",time=req.headers.get("X-Pbx-Time")||"",signature=req.headers.get("X-Pbx-Signature")||"",voice=req.headers.get("X-Pbx-Voice")||"",sha=req.headers.get("X-Pbx-SHA256")||"",notice=req.headers.get("X-Pbx-Notice")||"";
 const size=Number(req.headers.get("content-length")||0);
 if(!uuid.test(id)||!/^\d{13}$/.test(time)||Math.abs(Date.now()-Number(time))>120000||!(/^[A-Za-z0-9+/]{86}==$/.test(signature))||!["periodic","wait","standard","default_busy","default_periodic","default_timeout"].includes(notice)||!["feminino","masculino"].includes(voice)||!(/^[a-f0-9]{64}$/.test(sha))||!Number.isInteger(size)||size<44||size>1000000||req.headers.get("content-type")!=="audio/wav")return respond(400,{error:"Prévia inválida"});
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(!url||!key)return respond(503,{error:"Serviço indisponível"});
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 try{
  const {data:a,error}=await admin.from("pbx_agents").select("id,organization_id,public_key,enabled").eq("id",id).eq("enabled",true).maybeSingle();
  if(error||!a||!uuid.test(a.organization_id))return respond(403,{error:"Agente não autorizado"});
  const defaultRole=notice.startsWith("default_")?notice.slice(8):null;
  if(notice==="standard"||defaultRole){
   const {data:org,error:o}=await admin.from("organizations").select("settings").eq("id",a.organization_id).eq("status","active").maybeSingle();
   if(o||!org||![true,"true"].includes(org.settings?.is_platform_operator))return respond(403,{error:"Somente a Union World"});
  }
  const pk=await crypto.subtle.importKey("raw",decode(a.public_key) as BufferSource,{name:"Ed25519"},false,["verify"]);
  const message=["union-pbx-queue-preview-v1",id,time,voice,notice,sha,String(size)].join("\n");
  if(!await crypto.subtle.verify("Ed25519",pk,decode(signature) as BufferSource,new TextEncoder().encode(message)))return respond(401,{error:"Assinatura inválida"});
  const reader=req.body?.getReader();if(!reader)return respond(400,{error:"Arquivo ausente"});
  const raw=new Uint8Array(size);let offset=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;if(offset+value.length>size){await reader.cancel();return respond(413,{error:"Tamanho inválido"});}raw.set(value,offset);offset+=value.length;}}finally{reader.releaseLock();}
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),n=>n.toString(16).padStart(2,"0")).join("");
  if(offset!==size||digest!==sha||new TextDecoder().decode(raw.slice(0,4))!=="RIFF"||new TextDecoder().decode(raw.slice(8,12))!=="WAVE")return respond(400,{error:"WAV divergente"});
  if(defaultRole){
   // Idempotente no banco (uma importação por função e voz): repetir a requisição não altera nada.
   let info:{durationSeconds:number;sizeBytes:number};
   try{info=inspectPbxWav(raw,PBX_MAX_NOTICE_SECONDS);}catch{return respond(400,{error:"WAV inválido"});}
   const stored=await admin.storage.from("pbx-audio-catalog").upload(sha+".wav",raw,{contentType:"audio/wav",upsert:true});
   if(stored.error)return respond(503,{error:"Publicação indisponível"});
   const imported=await admin.rpc("pbx_catalog_import_default",{p_org:a.organization_id,p_role:defaultRole,p_voice:voice,p_sha256:sha,p_duration:info.durationSeconds,p_size:info.sizeBytes});
   if(imported.error)return respond(503,{error:"Publicação não registrada"});
   return respond(200,{ok:true,voice});
  }
  // Barreira anti-repetição: o carimbo assinado de cada prévia só avança. Uma requisição antiga reenviada
  // dentro da janela de tempo não regrava o arquivo.
  const signedTime=Number(time),key_={organization_id:a.organization_id,notice,voice};
  const claim=await admin.from("pbx_preview_publications").update({signed_time:signedTime,updated_at:new Date().toISOString()}).eq("organization_id",a.organization_id).eq("notice",notice).eq("voice",voice).lt("signed_time",signedTime).select("voice");
  if(claim.error)return respond(503,{error:"Publicação indisponível"});
  if(!claim.data?.length){
   const created=await admin.from("pbx_preview_publications").insert({...key_,source:"custom",signed_time:signedTime});
   if(created.error)return respond(409,{error:"Requisição repetida"});
  }
  const {error:write}=await admin.storage.from("pbx-queue-previews").upload(notice==="standard"?"standard/periodic_"+voice+".wav":a.organization_id+"/"+notice+"_"+voice+".wav",raw,{contentType:"audio/wav",upsert:true});
  if(write)return respond(503,{error:"Publicação indisponível"});
  const done=await admin.from("pbx_preview_publications").update({source:"custom",sha256:sha,published_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("organization_id",a.organization_id).eq("notice",notice).eq("voice",voice).eq("signed_time",signedTime).select("voice");
  if(done.error)return respond(503,{error:"Publicação não registrada"});
  // Outra publicação da mesma prévia passou na frente: sem checksum confirmado, o agente envia de novo.
  if(!done.data?.length)await admin.from("pbx_preview_publications").update({sha256:null}).eq("organization_id",a.organization_id).eq("notice",notice).eq("voice",voice);
  return respond(200,{ok:true,voice});
 }catch{return respond(503,{error:"Publicação indisponível"});}
});
