// Local configuration readiness, not a guarantee of fiscal authorization.
// Individual links have no group dependency. Grouped links must match the
// currently active group, not merely an old profile still listed by the provider.
export function taxGroupLinkCurrent(link,groups,sessionRevision){
 if(!link?.tax_group_id)return true;
 const matches=Array.isArray(groups)?groups.filter(g=>g.id===link.tax_group_id&&g.model===link.model):[];
 if(matches.length!==1)return false;
 const group=matches[0];
 return group.archived===false&&group.session_revision===sessionRevision&&link.session_revision===sessionRevision&&group.profile_id===link.profile_id&&group.profile_version===link.profile_version;
}
// A suggestion is only a candidate for human review, not a tax classification.
// Match the complete description, preserving numbers, punctuation and units.
const normalizedDescription=v=>typeof v==="string"?v.normalize("NFC").trim().replace(/\s+/g," ").toLocaleLowerCase("pt-BR"):"";
export function suggestCatalogProfile(target,profiles,model){
 if(!Array.isArray(profiles)||!["55","65","NFSE"].includes(model))return null;
 const name=normalizedDescription(target?.name);
 if(name.length<4)return null;
 const candidates=profiles.filter(p=>p.model===model&&(normalizedDescription(p.description)===name||model==="NFSE"&&normalizedDescription(p.label)===name)&&(typeof p.id==="string"&&p.id.trim()||Number.isSafeInteger(p.id))&&(typeof p.version==="string"&&p.version.trim()||Number.isSafeInteger(p.version))&&(model==="NFSE"?p.catalogCode===null:typeof p.catalogCode==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(p.catalogCode)));
 // Multiple matches, including several versions of a profile, need manual review.
 if(candidates.length!==1)return null;
 const p=candidates[0];
 return {id:p.id,version:p.version,catalogCode:p.catalogCode,label:p.label??null,description:p.description??null};
}
export function projectCatalogReadiness(targets,links,profiles,model,sessionRevision,groups=[]){
 const verified=Array.isArray(profiles);
 return targets.map(target=>{
  const matches=links.filter(l=>l.target_id===target.id&&l.model===model);
  const link=matches.length===1?matches[0]:null;
  const current=link&&link.session_revision===sessionRevision&&taxGroupLinkCurrent(link,groups,sessionRevision);
  const profile=verified&&current?profiles.find(p=>p.model===model&&p.id===link.profile_id&&p.version===link.profile_version&&p.catalogCode===link.catalog_code):null;
  const status=matches.length===0?"missing":matches.length!==1||!current?"review_required":!verified?"unverified":profile?"linked":"review_required";
  return {id:target.id,name:target.name,status,profileLabel:profile?.label??link?.profile_label??null,catalogCode:link?.catalog_code??null,suggestedProfile:status==="missing"?suggestCatalogProfile(target,profiles,model):null};
 });
}
