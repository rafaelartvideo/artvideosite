import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { pbxPhoneFor, phoneMatchKeys } from "../_shared/br-phone.mjs";

// Read ONLY names and photo files already saved in the CRM/Supabase.
// Never request a WhatsApp photo, contact lookup, status or presence from WuzAPI.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,apikey,x-client-info,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const respond = (data: unknown, status=200) => new Response(JSON.stringify(data), {
  status, headers:{...cors,"content-type":"application/json","cache-control":"private, no-store"},
});
const uuid = (value: unknown):value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
function envKey(legacy:string, modern:string) {
  const value=Deno.env.get(legacy);
  if(value)return value;
  try {const keys=JSON.parse(Deno.env.get(modern)||"{}");return String(keys.default||Object.values(keys)[0]||"");}
  catch {return "";}
}
type IdentityRow={number:string;display_name:string|null;source:string|null;avatar_path:string|null};
function phoneKey(value:string):string {
  let digits=String(value||"").replace(/\D/g,"");
  if(/^0(?:55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$/.test(digits))digits=digits.slice(1);
  if (/^55[1-9][0-9]{9,10}$/.test(digits)) return digits;
  if (/^[1-9][0-9]{9,10}$/.test(digits)) return "55"+digits;
  return "";
}

Deno.serve(async req => {
  if (req.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
  if (req.method!=="POST") return respond({success:false,error:"Método inválido."},405);
  const base=Deno.env.get("SUPABASE_URL")||"";
  const publicKey=envKey("SUPABASE_ANON_KEY","SUPABASE_PUBLISHABLE_KEYS");
  const serviceKey=envKey("SUPABASE_SERVICE_ROLE_KEY","SUPABASE_SECRET_KEYS");
  const bearer=req.headers.get("authorization")||"";
  if(!base||!publicKey||!serviceKey||!bearer.startsWith("Bearer "))return respond({success:false,error:"Sessão indisponível."},401);
  try {
    const body=await req.json() as Record<string,unknown>;
    const organization_id=body.organization_id;
    const action=String(body.action||"lookup");
    if(!uuid(organization_id)||!["lookup","list","save","context","recent"].includes(action))
      return respond({success:false,error:"Parâmetros inválidos."},400);
    const raw=body.numbers;
    if(action==="lookup" && (!Array.isArray(raw)||raw.length<1||raw.length>12||
      raw.some(v=>typeof v!=="string"||v.length>32||!/^[+()0-9\s-]{10,32}$/.test(v))))
      return respond({success:false,error:"Números inválidos."},400);
    const numbers=action==="lookup" ? [...new Set(raw as string[])] : [];
    const scoped=createClient(base,publicKey,{
      global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false},
    });
    const {data:user,error:authError}=await scoped.auth.getUser();
    if(authError||!user.user)return respond({success:false,error:"Sessão expirada."},401);
    // The same tenant/module/active membership/pbx.view guard used by call-history RLS.
    const {data:allowed,error:accessError}=await scoped.rpc("pbx_contact_access_v1",{p_organization_id:organization_id});
    if(accessError||allowed!==true)return respond({success:false,error:"Acesso negado."},403);

    const admin=createClient(base,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});


    if(action==="recent") {
      const from=String(body.from||""),to=String(body.to||""),number=String(body.number||"");
      const fromMs=Date.parse(from),toMs=Date.parse(to);
      const page=Number(body.page),pageSize=Number(body.page_size);
      const outcomes=body.outcomes;
      const permitted=["answered","unanswered","queue_unanswered","busy","failed","after_hours","holiday","ivr"];
      if(!Number.isFinite(fromMs)||!Number.isFinite(toMs)||toMs<=fromMs||toMs-fromMs>32*86400000||
         !/^[+0-9#]{0,32}$/.test(number)||!Number.isInteger(page)||page<1||page>100000||
         pageSize!==25||!Array.isArray(outcomes)||outcomes.some(v=>typeof v!=="string"||!permitted.includes(v)))
        return respond({success:false,error:"Filtros inválidos."},400);
      // Read calls using the operator session and existing row-level permissions.
      let query=scoped.from("pbx_call_conversations").select("id,linked_id,started_at,answered_at,ended_at,source,destination,direction,disposition,duration_seconds,billable_seconds,call_outcome,source_extension,destination_extension",{count:"exact"})
        .eq("organization_id",organization_id).gte("started_at",from).lt("started_at",to);
      if(outcomes.length)query=query.in("call_outcome",outcomes);
      if(number)query=query.or(`source.ilike.%${number}%,destination.ilike.%${number}%`);
      const {data:rows,count,error}=await query.order("started_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*pageSize,page*pageSize-1);
      if(error)throw error;
      // Resolve each unique external number once per page. Reuse saved identities;
      // never sign or fetch an image in this list request.
      const keyFor=(row:{direction:string;source:string;destination:string})=>row.direction==="internal"?"":phoneKey(row.direction==="inbound"?row.source:row.destination);
      // O WhatsApp pode guardar o celular com ou sem o nono dígito; o PABX discou de uma das formas.
      // Consulta as duas variantes (só celular comprovado) para casar o mesmo contato sem duplicar.
      const keys=[...new Set((rows||[]).flatMap(row=>{const key=keyFor(row);return key?phoneMatchKeys(key):[];}))];
      const batches=Array.from({length:Math.ceil(keys.length/12)},(_,i)=>keys.slice(i*12,(i+1)*12));
      const resolved=await Promise.all(batches.map(batch=>admin.rpc("pbx_resolve_cached_contacts_v2",{p_organization_id:organization_id,p_numbers:batch})));
      const identities=new Map<string,IdentityRow>();
      for(const result of resolved){
        if(result.error)continue;
        for(const row of (result.data||[]) as IdentityRow[])for(const key of phoneMatchKeys(phoneKey(row.number)))if(!identities.has(key))identities.set(key,row);
      }
      return respond({success:true,total:count??0,rows:(rows||[]).map(row=>{
        const identity=phoneMatchKeys(keyFor(row)).map(key=>identities.get(key)).find(Boolean);
        return {...row,contact_name:identity?.display_name||null,contact_source:identity?.source||null};
      })});
    }

    if(action==="context") {
      // Identical CRM customer matching semantics to the WhatsApp customer_match flow,
      // but independent of WhatsApp accounts/channels and restricted to PBX operators.
      const canonical=phoneKey(String(body.phone||""));
      if(!canonical)return respond({success:false,error:"Telefone com DDD inválido."},400);
      const {data:permissionRows,error:permissionError}=await scoped.rpc("my_organization_permissions",{
        p_organization_id:organization_id,
      });
      if(permissionError)return respond({success:false,error:"Não foi possível verificar permissões."},403);
      const permissions=new Set((Array.isArray(permissionRows)?permissionRows:[])
        .map((row:Record<string,unknown>)=>String(row.permission_key||"")));
      if(!permissions.has("customers.view"))
        return respond({success:false,error:"Sem permissão para visualizar clientes."},403);
      const {data:matches,error:matchError}=await admin.rpc("union_whatsapp_find_customer_by_phone",{
        p_organization:organization_id,p_phone:canonical,
      });
      if(matchError)throw matchError;
      if(!Array.isArray(matches)||matches.length!==1)
        return respond({success:true,customer:null,equipments:[],crm_orders:[],
          ambiguous:Array.isArray(matches)&&matches.length>1});
      const customerId=String(matches[0].customer_id);
      const panel=body.panel==="equipments"||body.panel==="orders"?body.panel:null;
      const summaryOnly=body.summary_only===true;
      const page=Number(body.page??1), pageSize=10;
      if(!Number.isInteger(page)||page<1||page>100000)return respond({success:false,error:"Página inválida."},400);
      const canOrders=permissions.has("orders.details.view");
      if(panel==="orders"&&!canOrders)return respond({success:false,error:"Acesso às OS negado."},403);
      const from=(page-1)*pageSize,to=page*pageSize-1;
      const equipmentQuery=admin.from("customer_equipments")
        .select("id,equipment_type_name,equipment_brand_name,equipment_model_name,serial_number,technical_values,created_at,updated_at",{count:"exact",head:summaryOnly})
        .eq("organization_id",organization_id).eq("customer_id",customerId).order("updated_at",{ascending:false}).order("id");
      const orderQuery=admin.from("service_orders")
        .select("id,os_number,created_at,completed_at,cancelled_at,return_root_id,model,order_status:order_statuses(name,color),situation:os_situations(name,color),customer_equipment:customer_equipments(equipment_type_name,equipment_brand_name,equipment_model_name),equipment_type:equipment_types(name),equipment_brand:equipment_brands(name),equipment_model:equipment_models(name)",{count:"exact",head:summaryOnly})
        .eq("organization_id",organization_id).eq("customer_id",customerId).order("created_at",{ascending:false}).order("id");
      const [customerResult,equipmentResult,orderResult]=await Promise.all([
        admin.from("customers").select("id,customer_type,document,cnpj,trade_name,legal_name,email,phone,whatsapp,state_registration,municipal_registration,addresses:customer_addresses(id,street,number,complement,neighborhood,city,state,zip_code,reference,is_default)")
          .eq("organization_id",organization_id).eq("id",customerId).maybeSingle(),
        panel==="orders"?Promise.resolve({data:[],error:null,count:0}):equipmentQuery.range(from,panel||summaryOnly?to:29),
        canOrders&&panel!=="equipments"?orderQuery.range(from,to):Promise.resolve({data:[],error:null,count:0}),
      ]);
      if(customerResult.error||equipmentResult.error||orderResult.error)
        throw customerResult.error||equipmentResult.error||orderResult.error;
      if(!customerResult.data)return respond({success:true,customer:null,equipments:[],crm_orders:[]});
      const addresses=Array.isArray(customerResult.data.addresses)
        ? [...customerResult.data.addresses].sort((a,b)=>Number(Boolean(b.is_default))-Number(Boolean(a.is_default)))
        : [];
      return respond({success:true,customer:{...customerResult.data,
          name:matches[0].customer_name,addresses},
        equipments:equipmentResult.data||[],crm_orders:orderResult.data||[],
        equipments_total:equipmentResult.count??0,orders_total:orderResult.count??0,
        can_view_orders:permissions.has("orders.details.view")});
    }

    if(action==="save") {
      const phone=String(body.phone||"").trim();
      const name=String(body.name||"").trim();
      const notes=String(body.notes||"").trim();
      const typed=phoneKey(phone);
      if(!typed||!/^[-+()0-9\s]{10,32}$/.test(phone)||name.length<2||name.length>160||notes.length>500)
        return respond({success:false,error:"Informe nome e telefone válidos com DDD."},400);
      // Nono dígito: celular brasileiro comprovado é gravado com 9 dígitos. Contato já salvo com a variante
      // antiga (sem o 9) é atualizado em vez de duplicado.
      const normalized=pbxPhoneFor(typed);
      const variants=phoneMatchKeys(normalized);
      const {data:sameContact,error:sameError}=await admin.from("pbx_contacts").select("id,phone_key")
        .eq("organization_id",organization_id).in("phone_key",variants);
      if(sameError)throw sameError;
      // Prefira o cadastro canônico; se só existir a variante antiga, atualize a mesma linha.
      const existing=(sameContact||[]).find(row=>row.phone_key===normalized)||(sameContact||[])[0];
      const {data:known,error:knownError}=await admin.rpc("pbx_resolve_cached_contacts_v2",{
        p_organization_id:organization_id,p_numbers:variants,
      });
      if(knownError)throw knownError;
      if(known?.some((row:IdentityRow)=>row.source==="crm"))
        return respond({success:false,error:"Número já cadastrado no CRM. Edite o cadastro do cliente para manter os dados unificados.",code:"already_crm"},409);
      const contactValues={phone:normalized,display_name:name,notes:notes||null,updated_at:new Date().toISOString()};
      const write=existing
        ? admin.from("pbx_contacts").update(contactValues).eq("organization_id",organization_id).eq("id",existing.id)
        : admin.from("pbx_contacts").upsert({organization_id,...contactValues},{onConflict:"organization_id,phone_key"});
      const {data:saved,error:writeError}=await write.select("id,phone,display_name,notes").single();
      if(writeError)throw writeError;
      return respond({success:true,contact:saved});
    }
    if(action==="list") {
      const query=String(body.search||"").trim().replace(/[^\p{L}\p{N} ]/gu,"").slice(0,45);
      const safe=query.replace(/\s+/g," ").trim();
      const page=Math.max(1,Math.min(100000,Math.floor(Number(body.page)||1)));
      const pageSize=Math.max(1,Math.min(50,Math.floor(Number(body.page_size)||25)));
      const {data:directory,error:directoryError}=await admin.rpc("pbx_directory_page_v3",{
        p_organization_id:organization_id,p_search:safe,p_page:page,p_page_size:pageSize,
      });
      if(directoryError)throw directoryError;
      return respond({success:true,contacts:directory?.contacts||[],total_contacts:directory?.total??0,matched_contacts:directory?.matched??0});
    }
    const {data:rows,error:lookupError}=await admin.rpc("pbx_resolve_cached_contacts_v2",{
      p_organization_id:organization_id,p_numbers:numbers,
    });
    if(lookupError)throw lookupError;
    const candidates=(Array.isArray(rows)?rows:[]) as IdentityRow[];
    const missingKeys=[...new Set(candidates.map(row=>phoneKey(row.number)).filter(Boolean))];
    const savedByPhone=new Map<string,string>();
    if(missingKeys.length) {
      // A cached phone JID can exist without a current directory row. Never match LID/group identifiers as phone numbers.
      const jids=missingKeys.flatMap(key=>[key+"@s.whatsapp.net",key+"@c.us"]);
      const {data:cached}=await admin.from("union_whatsapp_avatar_cache")
        .select("channel_id,chat_jid,storage_path,checked_at")
        .eq("organization_id",organization_id).in("chat_jid",jids)
        .not("storage_path","is",null).order("checked_at",{ascending:false}).limit(120);
      for(const row of cached||[]) {
        const key=phoneKey(String(row.chat_jid).split("@")[0]);
        const path=String(row.storage_path||"");
        if(key && !savedByPhone.has(key) && path.startsWith(organization_id+"/"+row.channel_id+"/avatars/"))
          savedByPhone.set(key,path);
      }
    }
    const result=await Promise.all(candidates.slice(0,12).map(async row=>{
      // Never expose Storage paths or return WhatsApp CDN URLs.
      let avatar_url:string|null=null;
      for(const path of new Set([row.avatar_path,savedByPhone.get(phoneKey(row.number))])) {
        if(path&&path.startsWith(organization_id+"/")&&
          /^[-\w/]+\/[-\w/]+\/avatars\/[-a-f0-9]+$/.test(path)) {
          const {data:link,error}=await admin.storage.from("union-whatsapp-media").createSignedUrl(path,3600);
          if(!error&&link?.signedUrl){avatar_url=link.signedUrl;break;}
        }
      }
      return {number:row.number,name:row.display_name||null,source:row.source||null,avatar_url};
    }));
    // Reuse actual locally imported SAC photographs, not its generic placeholder or expired provider links.
    const unresolved=result.filter(row=>!row.avatar_url && row.source==="crm");
    if(unresolved.length) {
      const {data:permissionRows}=await scoped.rpc("my_organization_permissions",{p_organization_id:organization_id});
      if(Array.isArray(permissionRows)&&permissionRows.some((p:Record<string,unknown>)=>p.permission_key==="customers.view")) {
        const keys=[...new Set(unresolved.map(row=>phoneKey(row.number)).filter(Boolean))];
        const variants=keys.flatMap(key=>[key,key.slice(2),"0"+key,"0"+key.slice(2)]);
        const {data:legacy}=await admin.from("sac_digital_contacts")
          .select("phone,avatar_url,updated_at").eq("organization_id",organization_id)
          .in("phone",variants).like("avatar_url","data:image/%")
          .order("updated_at",{ascending:false}).limit(60);
        const photos=new Map<string,string>();
        for(const row of legacy||[]) {
          const key=phoneKey(String(row.phone||""));
          const value=String(row.avatar_url||"");
          // Strict raster-only data; never accept remote URLs, SVG or arbitrary content.
          if(key && !photos.has(key) && value.length<=270000 &&
            /^data:image\/(?:jpg|jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value))
            photos.set(key,value.replace(/^data:image\/jpg;/,"data:image/jpeg;"));
        }
        for(const row of unresolved) row.avatar_url=photos.get(phoneKey(row.number))||null;
      }
    }
    return respond({success:true,contacts:result});
  } catch {
    return respond({success:false,error:"Não foi possível consultar os contatos salvos."},503);
  }
});
