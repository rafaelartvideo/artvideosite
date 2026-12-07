import { createClient } from "npm:@supabase/supabase-js@2.112.3";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,x-client-info,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"content-type":"application/json","cache-control":"private, no-store"}});
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
function envKey(legacy:string,modern:string){const value=Deno.env.get(legacy);if(value)return value;try{const keys=JSON.parse(Deno.env.get(modern)||"{}");return String(keys.default||Object.values(keys)[0]||"");}catch{return "";}}
function phoneKey(value:unknown){const digits=String(value||"").replace(/\D/g,"");if(/^55[1-9]\d{9,10}$/.test(digits))return digits;if(/^[1-9]\d{9,10}$/.test(digits))return "55"+digits;return "";}
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(req.method!=="POST")return respond({success:false},405);
  try{
    const bearer=req.headers.get("authorization")||"";
    const base=Deno.env.get("SUPABASE_URL")||"",publicKey=envKey("SUPABASE_ANON_KEY","SUPABASE_PUBLISHABLE_KEYS"),serviceKey=envKey("SUPABASE_SERVICE_ROLE_KEY","SUPABASE_SECRET_KEYS");
    if(!base||!publicKey||!serviceKey||!bearer.startsWith("Bearer "))return respond({success:false},401);
    const body=await req.json();
    const org=body.organization_id,legacy=Array.isArray(body.customer_ids),ids=legacy?body.customer_ids:body.entity_ids;
    if(!uuid(org)||!Array.isArray(ids)||ids.length<1||ids.length>50||!ids.every(uuid))return respond({success:false},400);
    const scoped=createClient(base,publicKey,{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false}});
    const {data:auth,error:authError}=await scoped.auth.getUser();
    if(authError||!auth.user)return respond({success:false},401);
    const {data:permissions,error:permissionError}=await scoped.rpc("my_organization_permissions",{p_organization_id:org});
    if(permissionError||!Array.isArray(permissions)||!permissions.some(p=>p.permission_key==="customers.view"))return respond({success:false},403);
    // Only authorized entity IDs are accepted. Never accept arbitrary phone numbers from the browser.
    const query=scoped.from("entities").select("id,legacy_customer_id,phone,whatsapp,roles:entity_roles(role,is_active)");
    const {data:entities,error}=await (legacy?query.eq("organization_id",org).in("legacy_customer_id",ids):query.eq("organization_id",org).in("id",ids));
    if(error)throw error;
    const rows=(entities||[]).filter(e=>e.roles?.some((r:{role:string;is_active:boolean})=>r.role==="customer"&&r.is_active));
    const numbers=[...new Set(rows.flatMap(e=>[phoneKey(e.whatsapp),phoneKey(e.phone)]).filter(Boolean))];
    if(!numbers.length)return respond({success:true,photos:{}});
    const admin=createClient(base,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:matches,error:lookupError}=await admin.rpc("crm_saved_avatar_paths_v1",{p_organization_id:org,p_numbers:numbers});
    if(lookupError)throw lookupError;
    const paths=new Map<string,string>();
    for(const row of matches||[]){const path=String(row.storage_path||"");if(path.startsWith(org+"/")&&/^[-\w/]+\/[-\w/]+\/avatars\/[-a-f0-9]+$/.test(path))paths.set(row.number,path);}
    const files=[...new Set(paths.values())];
    if(!files.length)return respond({success:true,photos:{}});
    const {data:signed,error:signError}=await admin.storage.from("union-whatsapp-media").createSignedUrls(files,3600);
    if(signError)throw signError;
    const urls=new Map((signed||[]).filter(u=>u.path&&u.signedUrl&&!u.error).map(u=>[u.path,u.signedUrl]));
    const photos:Record<string,string>={};
    for(const e of rows){for(const phone of [phoneKey(e.whatsapp),phoneKey(e.phone)]){const url=urls.get(paths.get(phone)||"");if(url){photos[legacy?String(e.legacy_customer_id):e.id]=url;break;}}}
    return respond({success:true,photos});
  }catch{return respond({success:false},503);}
});
