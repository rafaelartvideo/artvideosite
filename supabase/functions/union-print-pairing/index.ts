import { createClient } from "npm:@supabase/supabase-js@2.112.3";
const reply=(body:Record<string,unknown>,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
Deno.serve(async(req)=>{
 if(req.method!=="POST")return reply({error:"Método inválido"},405);
 let code:string;let computerName="";
 try{
  const reader=req.body?.getReader();if(!reader)return reply({error:"Código inválido"},400);
  const chunks:Uint8Array[]=[];let length=0;
  for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>1024){await reader.cancel();return reply({error:"Código inválido"},400);}chunks.push(value);}
  const body=JSON.parse(await new Blob(chunks).text());code=String(body.code||"").trim().toLowerCase();
  if(typeof body.computerName==="string")computerName=body.computerName.trim().replace(/[^a-zA-Z0-9_.-]/g,"").slice(0,60);
  if(!/^[a-f0-9]{64}$/.test(code))return reply({error:"Código inválido"},400);
 }catch{return reply({error:"Código inválido"},400);}
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),publicKey=Deno.env.get("SUPABASE_ANON_KEY");
 if(!url||!key||!publicKey)return reply({error:"Pareamento indisponível"},503);
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const reservation=await admin.rpc("reserve_union_print_pairing",{p_code:code});
 if(reservation.error)return reply({error:"Pareamento indisponível"},503);
 if(!reservation.data)return reply({error:"Código inválido, expirado ou utilizado"},403);
 const sid=String(reservation.data.server_id),rid=String(reservation.data.reservation);
 let userId:string|undefined;let stage="create_user";let completed=false;
 try{
  const email="print-"+crypto.randomUUID()+"@devices.unionworld.com.br",password=random(),token=random();
  const created=await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{registration_origin:"union_print_device"},app_metadata:{union_device_type:"print_server",union_print_server_id:sid}});
  if(created.error||!created.data.user)throw Error("create");
  userId=created.data.user.id;
  stage="verify_metadata";
  // Ensure admin-only metadata is present after insertion, independent of Auth trigger ordering.
  const updated=await admin.auth.admin.updateUserById(userId,{app_metadata:{union_device_type:"print_server",union_print_server_id:sid}});
  if(updated.error||updated.data.user?.app_metadata?.union_print_server_id!==sid||updated.data.user?.app_metadata?.union_device_type!=="print_server")throw Error("metadata");
  stage="finish_pairing";
  const finished=await admin.rpc("finish_union_print_pairing",{p_server_id:sid,p_reservation:rid,p_user_id:userId,p_token_hash:await hash(token)});
  if(finished.error||finished.data!==true){
   const profile=await admin.from("profiles").select("id").eq("id",userId).maybeSingle();
   console.error("print_pairing_finish_rejected",{rpc_code:finished.error?.code??null,profile_exists:!!profile.data,profile_query_failed:!!profile.error});
   throw Error("finish");
  }
  completed=true;
  // Name newly enrolled computers only; never overwrite an existing custom name.
  if(computerName){try{await admin.from("union_print_servers").update({name:computerName}).eq("id",sid).like("name","Nova estação · %").eq("realtime_user_id",userId);}catch{/* A display name is optional. */}}
  return reply({kind:"crm",url,publicKey,email,password,token,serverId:sid,enabled:true});
 }catch{
  console.error("print_pairing_failed",{stage});
  if(!completed){
   let cleaned=!userId;
   if(userId){try{const removed=await admin.auth.admin.deleteUser(userId);cleaned=!removed.error;}catch{/* Do not release while an unknown identity remains. */}}
   if(cleaned)await admin.rpc("release_union_print_pairing",{p_server_id:sid,p_reservation:rid});
  }
  return reply({error:"Não foi possível concluir o vínculo do servidor. Tente novamente ou gere outro código."},409);
 }
});
