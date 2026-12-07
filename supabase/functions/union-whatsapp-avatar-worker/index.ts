import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { bytesFromPhoto } from "../union-whatsapp-inbox/avatar-cache.ts";
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});
const enc=new TextEncoder();
const hex=(v:ArrayBuffer)=>Array.from(new Uint8Array(v)).map(x=>x.toString(16).padStart(2,"0")).join("");
function serviceKey(){const legacy=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(legacy)return legacy;try{const keys=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}");return String(keys.default||Object.values(keys)[0]||"");}catch{return "";}}
type Job={organization_id:string;channel_id:string;account_phone:string;chat_jid:string;lease_id:string};
async function providerPhoto(job:Job):Promise<string>{
 const url=new URL(Deno.env.get("UNION_WUZAPI_BRIDGE_URL")||"");
 const secret=Deno.env.get("UNION_WUZAPI_BRIDGE_SECRET")||"";
 if(url.protocol!=="https:"||url.username||url.password||secret.length<32)throw Error("bridge configuration");
 if(!/^[0-9]{5,20}@(lid|s\.whatsapp\.net|c\.us)$/.test(job.chat_jid))throw Error("invalid jid");
 const body=JSON.stringify({action:"contact_avatar",organization_id:job.organization_id,connection_id:job.channel_id,chat_jid:job.chat_jid,body_text:"",client_message_id:crypto.randomUUID()});
 const timestamp=String(Date.now()),nonce=crypto.randomUUID();
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=hex(await crypto.subtle.sign("HMAC",key,enc.encode(timestamp+"."+nonce+"."+body)));
 const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json","X-Union-Timestamp":timestamp,"X-Union-Nonce":nonce,"X-Union-Signature":signature},body,signal:AbortSignal.timeout(25000)});
 const data=await res.json();
 if(!res.ok||data.ok!==true)throw Error("provider unavailable");
 if(typeof data.avatar_base64==="string"&&data.avatar_base64&&data.avatar_base64.length<=1398104&&["image/jpeg","image/png","image/webp"].includes(data.avatar_mime))return "data:"+data.avatar_mime+";base64,"+data.avatar_base64;
 if(typeof data.avatar_cdn_url==="string"&&data.avatar_cdn_url)return data.avatar_cdn_url;
 if(data.avatar_status==="no_public_photo")return "";
 throw Error("avatar inconclusive");
}
Deno.serve(async req=>{
 if(req.method!=="POST")return reply(405,{success:false});
 const token=req.headers.get("x-avatar-worker-key")||"";
 if(token.length<64||token.length>100)return reply(401,{success:false});
 const base=Deno.env.get("SUPABASE_URL")||"",key=serviceKey();
 if(!base||!key)return reply(503,{success:false});
 const admin=createClient(base,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const claim=await admin.rpc("crm_avatar_sync_claim",{p_token:token});
 if(claim.error)return reply(403,{success:false});
 const job=(claim.data||[])[0] as Job|undefined;
 if(!job)return reply(200,{success:true,processed:0});
 let result="retry";
 try{
  const scope={organization_id:job.organization_id,channel_id:job.channel_id,account_phone:job.account_phone,chat_jid:job.chat_jid};
  const channel=await admin.from("whatsapp_channel_connections").select("id").eq("id",job.channel_id).eq("organization_id",job.organization_id).eq("phone",job.account_phone).eq("provider","wuzapi").eq("state","connected").eq("webhook_ready",true).maybeSingle();
  if(channel.error||!channel.data)throw Error("channel unavailable");
  const cached=await admin.from("union_whatsapp_avatar_cache").select("storage_path,checked_at").match(scope).maybeSingle();
  if(cached.error)throw cached.error;
  const old=cached.data;
  const age=Date.now()-Date.parse(old?.checked_at||"");
  if(Number.isFinite(age)&&age>=0&&age<(old?.storage_path?7:1)*86400000)result=old?.storage_path?"saved":"no_photo";
  else{
   const photo=await providerPhoto(job);
   if(!photo){
    // The bridge cannot yet distinguish private/no-photo from every provider failure.
    // Retain the saved image on inconclusive checks and retry in a day.
    if(!old?.storage_path){
     const write=await admin.from("union_whatsapp_avatar_cache").upsert({...scope,storage_path:null,checked_at:new Date().toISOString()},{onConflict:"organization_id,channel_id,account_phone,chat_jid"});
     if(write.error)throw write.error;
    }
    result="no_photo";
   }else{
    const image=await bytesFromPhoto(photo);
    if(!image)throw Error("invalid image");
    const hash=hex(await crypto.subtle.digest("SHA-256",enc.encode(job.account_phone+":"+job.chat_jid)));
    const path=job.organization_id+"/"+job.channel_id+"/avatars/"+hash;
    const upload=await admin.storage.from("union-whatsapp-media").upload(path,image.bytes,{contentType:image.mime,upsert:true,cacheControl:"300"});
    if(upload.error)throw upload.error;
    const write=await admin.from("union_whatsapp_avatar_cache").upsert({...scope,storage_path:path,checked_at:new Date().toISOString()},{onConflict:"organization_id,channel_id,account_phone,chat_jid"});
    if(write.error)throw write.error;
    result="saved";
   }
  }
 }catch{console.warn("avatar_worker_retry");}
 const finish=await admin.rpc("crm_avatar_sync_finish",{p_token:token,p_lease:job.lease_id,p_result:result});
 if(finish.error||finish.data!==true)return reply(503,{success:false});
 return reply(200,{success:true,processed:1,result});
});