import { handleUniPlatform } from "./uni-platform.ts";
import { handleUniChat } from "./uni-chat.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const headers={
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info",
  "Access-Control-Allow-Methods":"POST,OPTIONS",
  "Cache-Control":"no-store",
  "Content-Type":"application/json; charset=utf-8",
};
const respond=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
const uuid=(s:unknown)=>typeof s==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e||"Erro desconhecido");
Deno.serve(async request=>{
  if(request.method==="OPTIONS")return new Response("ok",{headers});
  if(request.method!=="POST")return respond({error:"Método não permitido"},405);
  try {
    const token=(request.headers.get("authorization")||"").replace(/^Bearer\s+/i,"").trim();
    if(!token)return respond({error:"Sessão necessária"},401);
    const url=Deno.env.get("SUPABASE_URL")||"";
    const secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
    const publishable=Deno.env.get("SUPABASE_ANON_KEY")||"";
    if(!url||!secret||!publishable)return respond({error:"Configuração do servidor incompleta"},503);
    const userClient=createClient(url,publishable,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error:authError}=await userClient.auth.getUser(token);
    if(authError||!user)return respond({error:"Sessão inválida"},401);
    const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
    const body=await request.json().catch(()=>null);
    const organizationId=body?.organization_id;
    if(!uuid(organizationId))return respond({error:"Empresa inválida"},400);
    const {data:member,error:memberError}=await db.from("organization_members")
      .select("role_id,is_owner,status").eq("organization_id",organizationId).eq("user_id",user.id).eq("status","active").maybeSingle();
    if(memberError||!member)return respond({error:"Usuário sem acesso à empresa"},403);
    if(["uni_platform_status","uni_platform_configure","uni_platform_usage","uni_platform_global_list","uni_platform_global_create","uni_platform_global_review","uni_platform_global_index","uni_platform_models","uni_platform_overview","uni_platform_plan_save"].includes(body?.action))return await handleUniPlatform({body,organizationId,userId:user.id,db,userClient,respond});
    if(["uni_chat","uni_threads","uni_history","uni_delete","uni_rename","uni_status","uni_usage","uni_knowledge_list","uni_knowledge_create","uni_knowledge_review","uni_knowledge_index","uni_repair_draft","uni_choose","uni_action_confirm","uni_action_cancel","uni_preferences_get","uni_preferences_save","uni_history_purge","uni_settings_save","uni_transcribe","uni_speak","uni_voice_start","uni_voice_heartbeat","uni_voice_stop","uni_context_release","uni_records","uni_company_rules_get","uni_company_rules_save"].includes(body?.action))return await handleUniChat({body,organizationId,userId:user.id,db,userClient,respond});
    // A redação da Union IA ("Gerar com IA" e "Melhorar texto") foi descontinuada. O histórico de
    // consumo continua em union_ai_usage e é consultado pela leitura de documentos.
    if(["usage","report","configure","generate","improve"].includes(body?.action))
      return respond({error:"A Union IA foi descontinuada. Atualize o CRM e use o Uni."},410);
    return respond({error:"Ação não permitida"},400);
  } catch(err) {
    console.error("union-ai error:",errorText(err));
    return respond({error:errorText(err).slice(0,160)},503);
  }
});
