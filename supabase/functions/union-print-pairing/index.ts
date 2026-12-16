import { createClient } from "npm:@supabase/supabase-js@2.112.3";
const reply=(body:Record<string,unknown>,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
Deno.serve(async(req)=>{
 if(req.method!=="POST")return reply({error:"Método inválido"},405);
 let code:string;
 try{
  const reader=req.body?.getReader();if(!reader)return reply({error:"Código inválido"},400);
  const chunks:Uint8Array[]=[];let length=0;
  for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>1024){await reader.cancel();return reply({error:"Código inválido"},400);}chunks.push(value);}
  const body=JSON.parse(await new Blob(chunks).text());code=String(body.code||"").trim().toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(code))return reply({error:"Código inválido"},400);
 }catch{return reply({error:"Código inválido"},400);}
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),publicKey=Deno.env.get("SUPABASE_ANON_KEY");
 if(!url||!key||!publicKey)return reply({error:"Pareamento indisponível"},503);
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const reservation=await admin.rpc("reserve_union_print_pairing",{p_code:code});
 if(reservation.error)return reply({error:"Pareamento indisponível"},503);
 if(!reservation.data)return reply({error:"Código inválido, expirado ou utilizado"},403);
 const sid=String(reservation.data.server_id),rid=String(reservation.data.reservation);
 let userId:string|undefined;
 try{
  const email="print-"+crypto.randomUUID()+"@devices.unionworld.com.br",password=random(),token=random();
  const created=await admin.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{union_device_type:"print_server",union_print_server_id:sid}});
  if(created.error||!created.data.user)throw Error("create");
  userId=created.data.user.id;
  const finished=await admin.rpc("finish_union_print_pairing",{p_server_id:sid,p_reservation:rid,p_user_id:userId,p_token_hash:await hash(token)});
  if(finished.error||finished.data!==true)throw Error("finish");
  return reply({kind:"crm",url,publicKey,email,password,token,serverId:sid,enabled:true});
 }catch{
  if(userId)await admin.auth.admin.deleteUser(userId).catch(()=>{});
  return reply({error:"Não foi possível parear. Gere um novo código no CRM."},409);
 }
});
