// CRM templates reference provider profiles; they are not a second tax engine.
const fail=code=>{throw Error(code)};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const result=r=>{if(r.error)fail(r.error.code==="23505"?"FISCAL_GROUP_CONFLICT":"FISCAL_WORKSPACE_PERSISTENCE_FAILED");return r.data};
export const groupActions=["tax_group_list","tax_group_save","tax_group_archive","tax_group_members","tax_group_preview","tax_group_apply"];
export function matchingGroupProfiles(group,profiles){
 if(!Array.isArray(profiles))fail("PROFILE_OR_SERIES_UNVERIFIED");
 return profiles.filter(p=>p.model===group.model&&p.id===group.profile_id&&p.version===group.profile_version);
}
export function planGroupMappings(group,profiles,mappings,targets){
 if(group.archived||!Array.isArray(mappings)||!mappings.length||mappings.length>100||!Array.isArray(targets))fail("INVALID_FIELD");
 const matches=matchingGroupProfiles(group,profiles),ids=new Set();
 return mappings.map(m=>{
   if(!m||typeof m!=="object"||Object.keys(m).some(k=>!["targetId","catalogCode"].includes(k))||!uuid.test(m.targetId||"")||ids.has(m.targetId))fail("INVALID_FIELD");
   ids.add(m.targetId);
   if(!targets.some(t=>t.id===m.targetId&&t.is_active===true))fail("FISCAL_ACCESS_DENIED");
   if(group.model==="NFSE"&&m.catalogCode!=null||group.model!=="NFSE"&&(typeof m.catalogCode!=="string"||!m.catalogCode))fail("INVALID_FIELD");
   const found=matches.filter(p=>p.catalogCode===(m.catalogCode??null));
   if(found.length!==1)fail("PROFILE_OR_SERIES_UNVERIFIED");
   return {target_id:m.targetId,profile_id:group.profile_id,profile_version:group.profile_version,catalog_code:found[0].catalogCode,profile_label:found[0].label||""};
 });
}
export async function handleTaxGroups({admin,binding:b,account,body,actorId,getProfiles}){
 const {action}=body,env=body.environment,model=body.model;
 if(![1,2].includes(env)||!["55","65","NFSE"].includes(model))fail("INVALID_MODEL");
 const fields="id,environment,model,name,profile_id,profile_version,session_revision,revision,archived,created_at,updated_at";
 const scope=q=>q.eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("environment",env).eq("model",model);
 const table=()=>admin.from("fiscal_tax_groups");
 if(action==="tax_group_list"){
  const rows=result(await scope(table().select(fields)).eq("archived",false).order("name").limit(100));
  return rows.map(g=>({...g,sessionCurrent:g.session_revision===account.session_revision}));
 }
 if(body.groupId!=null&&!uuid.test(body.groupId))fail("INVALID_FIELD");
 const previous=body.groupId?result(await scope(table().select(fields)).eq("id",body.groupId).maybeSingle()):null;
 if(body.groupId&&!previous)fail("FISCAL_ACCESS_DENIED");
 if(action==="tax_group_save"){
  if(body.confirm!==true||typeof body.name!=="string"||!body.name.trim()||body.name.trim().length>100||previous&&(previous.archived||previous.revision!==body.expectedVersion))fail("FISCAL_GROUP_CONFLICT");
  const next={model,profile_id:body.profileId,profile_version:body.profileVersion};
  const profiles=await getProfiles(env);
  if(!matchingGroupProfiles(next,profiles).length)fail("PROFILE_OR_SERIES_UNVERIFIED");
  const patch={name:body.name.trim(),profile_id:next.profile_id,profile_version:next.profile_version,session_revision:account.session_revision,updated_by:actorId,updated_at:new Date().toISOString()};
  if(!previous)return result(await table().insert({...patch,organization_id:b.organization_id,binding_id:b.id,account_id:b.account_id,cnpj:b.cnpj,environment:env,model,created_by:actorId}).select(fields).single());
  const row=result(await scope(table().update({...patch,revision:previous.revision+1})).eq("id",previous.id).eq("revision",previous.revision).eq("archived",false).select(fields).maybeSingle());
  if(!row)fail("FISCAL_GROUP_CONFLICT");return row;
 }
 if(action==="tax_group_members"){
  if(!previous||previous.archived)fail("FISCAL_GROUP_CONFLICT");
  const page=body.page??1,limit=body.limit??25;
  if(!Number.isSafeInteger(page)||page<1||page>4000||!Number.isSafeInteger(limit)||limit<1||limit>50)fail("INVALID_FIELD");
  const response=await admin.from("fiscal_catalog_links").select("target_id,profile_id,profile_version,catalog_code,session_revision",{count:"exact"}).eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("environment",env).eq("model",model).eq("tax_group_id",previous.id).order("target_id").range((page-1)*limit,page*limit-1);
  const rows=result(response),ids=rows.map(r=>r.target_id);
  const targets=ids.length?result(await admin.from(model==="NFSE"?"general_services":"inventory_items").select("id,name,is_active").eq("organization_id",b.organization_id).in("id",ids)):[];
  return {total:response.count??0,rows:rows.map(r=>{const t=targets.find(x=>x.id===r.target_id);return {id:r.target_id,name:t?.name??"Cadastro indisponível",active:t?.is_active===true,catalogCode:r.catalog_code,reviewRequired:r.session_revision!==account.session_revision||previous.session_revision!==account.session_revision||r.profile_id!==previous.profile_id||r.profile_version!==previous.profile_version};})};
 }
 if(!previous||previous.archived||previous.revision!==body.expectedVersion)fail("FISCAL_GROUP_CONFLICT");
 if(action==="tax_group_archive"){
  if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
  const row=result(await scope(table().update({archived:true,revision:previous.revision+1,updated_by:actorId,updated_at:new Date().toISOString()})).eq("id",previous.id).eq("revision",previous.revision).eq("archived",false).select(fields).maybeSingle());
  if(!row)fail("FISCAL_GROUP_CONFLICT");return row;
 }
 if(!["tax_group_preview","tax_group_apply"].includes(action))fail("INVALID_ACTION");
 if(previous.session_revision!==account.session_revision)fail("FISCAL_GROUP_CONFLICT");
 if(!Array.isArray(body.mappings)||!body.mappings.length||body.mappings.length>100||body.mappings.some(m=>!uuid.test(m?.targetId||"")))fail("INVALID_FIELD");
 const ids=body.mappings.map(m=>m.targetId);
 const targets=result(await admin.from(model==="NFSE"?"general_services":"inventory_items").select("id,is_active").eq("organization_id",b.organization_id).in("id",ids));
 const rows=planGroupMappings(previous,await getProfiles(env),body.mappings,targets);
 const linkScope=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("environment",env).eq("model",model);
 const existing=result(await linkScope(admin.from("fiscal_catalog_links").select("target_id,profile_id,profile_version,catalog_code,session_revision,updated_at,tax_group_id")).in("target_id",ids));
 const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([previous.id,previous.revision,rows,existing.sort((a,b)=>a.target_id.localeCompare(b.target_id))]))))).map(x=>x.toString(16).padStart(2,"0")).join("");
 if(action==="tax_group_preview")return {group:previous,mappings:rows,existing,fingerprint};
 if(body.confirm!==true||body.requestKey!==fingerprint)fail("CONFIRMATION_REQUIRED");
 // The selected catalog code belongs to each individual item. Never copy
 // a single product code across a group implicitly.
 const saved=result(await admin.from("fiscal_catalog_links").upsert(rows.map(r=>({...r,tax_group_id:previous.id,organization_id:b.organization_id,binding_id:b.id,environment:env,model,session_revision:account.session_revision,updated_by:actorId,updated_at:new Date().toISOString()})),{onConflict:"binding_id,environment,model,target_id"}).select("id,target_id,profile_id,profile_version,catalog_code"));
 if(saved.length!==rows.length)fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");
 return {saved:saved.length,links:saved};
}
