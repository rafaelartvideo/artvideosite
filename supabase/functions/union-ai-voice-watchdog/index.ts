// Chamada pelo agendamento do banco (pg_cron + pg_net), não pelo navegador. O segredo é gerado na
// migration e conferido no próprio banco; não há chave nova para configurar.
import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { sweepOrphanCalls } from "./sweep.ts";

const respond=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async request=>{
  if(request.method!=="POST")return respond({error:"Método não permitido"},405);
  const token=request.headers.get("x-uni-watchdog-key")||"";
  const url=Deno.env.get("SUPABASE_URL")||"",secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
  if(!url||!secret)return respond({error:"Configuração do servidor incompleta"},503);
  if(token.length<32||token.length>128)return respond({error:"Acesso restrito"},401);
  const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:allowed,error}=await db.rpc("uni_voice_watchdog_check",{p_token:token});
  if(error||allowed!==true)return respond({error:"Acesso restrito"},401);
  try{return respond(await sweepOrphanCalls({db,apiKey:Deno.env.get("OPENAI_API_KEY"),fetch,now:()=>Date.now()}));}
  catch(failure){console.error("uni voice watchdog:",failure instanceof Error?failure.message:"erro");return respond({error:"Vigia indisponível"},503);}
});
