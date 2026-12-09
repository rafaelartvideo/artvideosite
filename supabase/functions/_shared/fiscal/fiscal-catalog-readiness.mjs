// Local configuration readiness, not a guarantee of fiscal authorization.
export function projectCatalogReadiness(targets,links,profiles,model,sessionRevision){
 const verified=Array.isArray(profiles);
 return targets.map(target=>{
  const matches=links.filter(l=>l.target_id===target.id&&l.model===model);
  const link=matches.length===1?matches[0]:null;
  const current=link&&link.session_revision===sessionRevision;
  const profile=verified&&current?profiles.find(p=>p.model===model&&p.id===link.profile_id&&p.version===link.profile_version&&p.catalogCode===link.catalog_code):null;
  const status=matches.length===0?"missing":matches.length!==1||!current?"review_required":!verified?"unverified":profile?"linked":"review_required";
  return {id:target.id,name:target.name,status,profileLabel:profile?.label??link?.profile_label??null,catalogCode:link?.catalog_code??null};
 });
}
