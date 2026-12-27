import test from "node:test";import assert from "node:assert/strict";
import {planGroupMappings} from "./fiscal-tax-groups.mjs";import {tenantPermission} from "./tenant-workspace.mjs";
const a="11111111-2222-4333-8444-555555555555",b="22222222-3333-4444-8555-666666666666";
const group={model:"55",profile_id:"p",profile_version:2,archived:false},profiles=["A","B"].map(catalogCode=>({model:"55",id:"p",version:2,catalogCode,label:"Profile"})),targets=[a,b].map(id=>({id,is_active:true}));
test("each product receives its own verified catalog code",()=>{const mappings=[{targetId:a,catalogCode:"A"},{targetId:b,catalogCode:"B"}];assert.deepEqual(planGroupMappings(group,profiles,mappings,targets).map(r=>r.catalog_code),["A","B"]);assert.throws(()=>planGroupMappings(group,profiles,[{targetId:a,catalogCode:"C"}],targets));assert.throws(()=>planGroupMappings({...group,profile_version:3},profiles,mappings,targets));assert.throws(()=>planGroupMappings(group,profiles,mappings,targets.slice(0,1)));assert.throws(()=>planGroupMappings(group,profiles,[mappings[0],mappings[0]],targets));});
test("services do not receive merchandise catalog codes",()=>{const g={...group,model:"NFSE"},p=[{model:"NFSE",id:"p",version:2,catalogCode:null}];assert.equal(planGroupMappings(g,p,[{targetId:a}],targets)[0].catalog_code,null);assert.throws(()=>planGroupMappings(g,p,[{targetId:a,catalogCode:"A"}],targets));});
test("group configuration needs fiscal permission",()=>{const p=new Set(["fiscal.documents.view"]);assert.equal(tenantPermission("tax_group_apply",k=>p.has(k)),false);p.add("fiscal.settings.manage");assert.equal(tenantPermission("tax_group_apply",k=>p.has(k)),true);});


test("group revision and exact typed profile version are required",()=>{assert.throws(()=>planGroupMappings({...group,archived:true},profiles,[{targetId:a,catalogCode:"A"}],targets));assert.throws(()=>planGroupMappings({...group,profile_version:"2"},profiles,[{targetId:a,catalogCode:"A"}],targets));assert.throws(()=>planGroupMappings(group,profiles,[{targetId:a,catalogCode:"A"}],[{id:a,is_active:false}]));});

import {projectCatalogReadiness,taxGroupLinkCurrent,suggestCatalogProfile} from "./fiscal-catalog-readiness.mjs";
test("catalog readiness never marks missing or outdated profiles as confirmed",()=>{
 const linked={target_id:a,model:"55",profile_id:"p",profile_version:2,catalog_code:"A",session_revision:5};
 const project=(ls,ps)=>projectCatalogReadiness(targets,ls,ps,"55",5).map(x=>x.status);
 assert.deepEqual(project([linked],profiles),["linked","missing"]);
 assert.deepEqual(project([linked],null),["unverified","missing"]);
 assert.deepEqual(project([{...linked,session_revision:4}],profiles),["review_required","missing"]);
 assert.deepEqual(project([{...linked,profile_version:3}],profiles),["review_required","missing"]);
 assert.deepEqual(project([{...linked,catalog_code:"wrong"}],profiles),["review_required","missing"]);
});
test("catalog readiness requires fiscal settings permission",()=>{assert.equal(tenantPermission("catalog_readiness",k=>k==="fiscal.documents.view"),false);assert.equal(tenantPermission("catalog_readiness",()=>true),true);});

test("persistent group membership stays within company and requires fiscal settings",()=>{assert.equal(tenantPermission("tax_group_members",k=>k==="fiscal.documents.view"),false);assert.equal(tenantPermission("tax_group_members",()=>true),true);});

test("grouped links require active group with matching model, profile and session",()=>{
 const link={target_id:a,tax_group_id:"g",model:"55",profile_id:"p",profile_version:2,catalog_code:"A",session_revision:5};
 const g={...group,id:"g",session_revision:5};
 const status=gs=>projectCatalogReadiness([targets[0]],[link],profiles,"55",5,gs)[0].status;
 assert.equal(status([g]),"linked");
 for(const groups of [[],[g,g],[{...g,archived:true}],[{...g,profile_id:"other"}],[{...g,profile_version:3}],[{...g,session_revision:4}],[{...g,model:"65"}]]){
  assert.equal(status(groups),"review_required");
  assert.equal(taxGroupLinkCurrent(link,groups,5),false);
 }
 assert.equal(taxGroupLinkCurrent({...link,session_revision:4},[g],5),false);
 assert.equal(taxGroupLinkCurrent({...link,tax_group_id:null},[],5),true);
 assert.equal(projectCatalogReadiness([targets[0]],[link],null,"55",5,[g])[0].status,"unverified");
});

test("catalog suggestions require an exact, unique provider description and matching model",()=>{
 const target={id:a,name:"TV LED 55 polegadas"};
 const p={id:"p",version:2,model:"55",catalogCode:"TV55",description:"  TV LED  55 POLEGADAS ",label:"Perfil comércio"};
 const candidate=suggestCatalogProfile(target,[p],"55");
 assert.equal(candidate?.catalogCode,"TV55");
 assert.equal(suggestCatalogProfile(target,[p,{...p,version:3}],"55"),null);
 assert.equal(suggestCatalogProfile(target,[p,{...p,model:"65"}],"55")?.id,"p");
 assert.equal(suggestCatalogProfile(target,[{...p,model:"65"}],"55"),null);
 for(const name of ["TV LED 50 polegadas","TV LED 55","TV LED 55-polegadas",""])assert.equal(suggestCatalogProfile({...target,name},[p],"55"),null);
 assert.equal(suggestCatalogProfile(target,[{...p,description:null,label:target.name}],"55"),null);
 assert.equal(suggestCatalogProfile(target,[{...p,catalogCode:null}],"55"),null);
 assert.equal(suggestCatalogProfile(target,null,"55"),null);
 const [missing]=projectCatalogReadiness([target],[],[p],"55",5);
 assert.equal(missing.status,"missing");
 assert.equal(missing.suggestedProfile.catalogCode,"TV55");
 const link={target_id:a,model:"55",profile_id:"old",profile_version:1,catalog_code:"old",session_revision:5};
 const [review]=projectCatalogReadiness([target],[link],[p],"55",5);
 assert.equal(review.status,"review_required");
 assert.equal(review.suggestedProfile,null);
});
test("service suggestions use exact service profile name without a merchandise code",()=>{
 const service={id:a,name:"Assistência técnica"};
 const p={id:"s",version:1,model:"NFSE",label:"Assistência técnica",catalogCode:null};
 assert.equal(suggestCatalogProfile(service,[p],"NFSE")?.id,"s");
 assert.equal(suggestCatalogProfile(service,[{...p,catalogCode:"A"}],"NFSE"),null);
 assert.equal(suggestCatalogProfile(service,[p,{...p,id:"s2"}],"NFSE"),null);
});
