import test from "node:test";
import assert from "node:assert/strict";
import {preparationForm,buildPreparationPayload,preparationReadbackMatches} from "./preparation-forms.mjs";
import {visibleFields,validateGuidedForm} from "./guided-form.mjs";
import {guidedRaw,productRaw} from "./preparation-forms.fixtures.mjs";
import {validPreparationPayload,safeFieldMessages} from "./fiscontrole-provider.mjs";

const today="2026-12-29";
const productAnswers=(raw,extra={})=>({...preparationForm(raw,"55",{today}).values,confirmed_tax:true,confirmed_numbering:true,confirmed_habilitation:true,confirmed_expanded:true,...extra});
const serviceAnswers=(raw,extra={})=>({...preparationForm(raw,"NFSE",{today}).values,municipal_habilitation_declared:true,operation_confirmed:true,fiscal_confirmed:true,numbering_confirmed:true,...extra});
const names=(form,values)=>visibleFields(form.definition,values).map(f=>f.name);

test("perfil de NF-e é gravado com campos soltos, versão e confirmações",()=>{
  const raw=productRaw();
  const payload=buildPreparationPayload(raw,"55",productAnswers(raw),13,true,{today});
  assert.equal(payload.version,13);
  assert.equal(payload.fiscal_version,"domestic-20261125");
  assert.equal(payload.confirmed_scope,true);
  assert.equal(payload.icms_rate,"19");
  assert.equal(payload.destination_uf,"");
  assert.equal("model" in payload||"fields" in payload||"expected_version" in payload,false);
  assert.equal(validPreparationPayload("prepare_nfe",payload),true);
});

test("campos de NF-e acompanham regime, CST e destino",()=>{
  const form=preparationForm(productRaw(),"55",{today});
  const inside=names(form,form.values);
  assert.ok(inside.includes("icms_rate")&&!inside.includes("destination_rate")&&!inside.includes("st_rate")&&!inside.includes("credit_rate"));
  const outside=names(form,{...form.values,cfop:"6102"});
  assert.ok(["destination_uf","interstate_rate","destination_rate"].every(n=>outside.includes(n)));
  const simples=names(form,{...form.values,crt:"1",icms_code:"102",cfop:"6102"});
  assert.ok(simples.includes("destination_uf")&&!simples.includes("destination_rate")&&!simples.includes("icms_rate"));
});

test("gravação de NF-e recusa revisão antiga, confirmação ausente, campo desconhecido e data vencida",()=>{
  const raw=productRaw();
  const build=(answers,version=13,confirm=true)=>buildPreparationPayload(raw,"55",answers,version,confirm,{today});
  assert.throws(()=>build(productAnswers(raw),12),/GOODS_PREPARATION_VERSION_CHANGED/);
  assert.throws(()=>build(productAnswers(raw),13,false),/GOODS_PREPARATION_NOT_CONFIRMED/);
  assert.throws(()=>build(productAnswers(raw,{confirmed_tax:false})),/GOODS_PREPARATION_NOT_CONFIRMED/);
  assert.throws(()=>build(productAnswers(raw,{token:"segredo"})),/GOODS_PREPARATION_INVALID_FIELDS/);
  assert.throws(()=>build(productAnswers(raw,{valid_until:"2026-01-01"})),/GOODS_PREPARATION_INVALID_FIELDS/);
  assert.throws(()=>build(productAnswers(raw,{icms_rate:""})),/GOODS_PREPARATION_INVALID_FIELDS/);
  assert.throws(()=>build(productAnswers(raw,{cfop:"5949"})),/GOODS_PREPARATION_INVALID_FIELDS/);
});

test("numeração não volta atrás nem repete número já autorizado",()=>{
  const raw=productRaw({fields:{next_number:"1330"}});
  const form=preparationForm(raw,"55",{today,highestUsed:{"1":1332}});
  assert.match(form.warnings.join(" "),/1333 ou superior/);
  assert.throws(()=>buildPreparationPayload(raw,"55",productAnswers(raw),13,true,{today,highestUsed:{"1":1332}}),/GOODS_PREPARATION_NUMBER_ALREADY_USED/);
  assert.throws(()=>buildPreparationPayload(raw,"55",productAnswers(raw,{next_number:"1329"}),13,true,{today}),/GOODS_PREPARATION_NUMBERING_BACKWARDS/);
  assert.equal(buildPreparationPayload(raw,"55",productAnswers(raw,{next_number:"1333"}),13,true,{today,highestUsed:{"1":1332}}).next_number,"1333");
});

test("aviso de vigência próxima do fim",()=>{
  const form=preparationForm(productRaw({fields:{valid_until:"2026-12-31"}}),"55",{today});
  assert.match(form.warnings.join(" "),/vence em 31\/12\/2026/);
});

test("NFS-e guiada envia só os campos visíveis com a versão do formulário",()=>{
  const raw=guidedRaw();
  const payload=buildPreparationPayload(raw,"NFSE",serviceAnswers(raw,{iss_rate:"2,5"}),3,true,{today});
  assert.equal(payload.guided_version,"aracaju-guided-1");
  assert.equal(payload.expected_version,3);
  assert.equal(payload.iss_rate,"2.5");
  assert.equal("sn_apportionment" in payload,false);
  assert.equal(validPreparationPayload("prepare_nfse",payload),true);
  assert.throws(()=>buildPreparationPayload(raw,"NFSE",serviceAnswers(raw),2,true,{today}),/NFSE_PREPARATION_VERSION_CHANGED/);
  assert.throws(()=>buildPreparationPayload(raw,"NFSE",serviceAnswers(raw,{fiscal_confirmed:false}),3,true,{today}),/NFSE_PREPARATION_CONFIRMATION_REQUIRED/);
});

test("opções em lista do provedor viram valores pela posição",()=>{
  const form=preparationForm(guidedRaw(),"NFSE",{today});
  assert.deepEqual(form.definition.fields.find(f=>f.name==="personal_consumption").options,{"0":"Não","1":"Sim"});
  assert.equal(Object.keys(validateGuidedForm(form.definition,serviceAnswers(guidedRaw()),{today})).length,0);
});

test("releitura exige revisão nova e ignora confirmações que o provedor devolve desmarcadas",()=>{
  const before=guidedRaw();
  const payload=buildPreparationPayload(before,"NFSE",serviceAnswers(before,{iss_rate:"5"}),3,true,{today});
  assert.equal(preparationReadbackMatches(before,guidedRaw({expected_version:4}),"NFSE",payload),true);
  assert.equal(preparationReadbackMatches(before,guidedRaw({expected_version:3}),"NFSE",payload),false);
  assert.equal(preparationReadbackMatches(before,guidedRaw({expected_version:4,fields:{iss_rate:"2.0000"}}),"NFSE",payload),false);
});

test("contrato desconhecido não abre formulário",()=>{
  const raw=productRaw();
  assert.equal(preparationForm({...raw,expanded:{...raw.expanded,version:"outra"}},"55",{today}),null);
  assert.equal(preparationForm({...guidedRaw(),preparation_mode:"national"},"NFSE",{today}),null);
  assert.equal(preparationForm(raw,"65",{today}),null);
});

test("mensagens por campo do provedor são curtas e sem dados sensíveis",()=>{
  const out=safeFieldMessages({error:{fields:{ncm:"NCM inexistente.","../x":"a",token:"Bearer abc"}}});
  assert.deepEqual(out,{ncm:"NCM inexistente."});
  assert.equal(safeFieldMessages({error:"x"}),null);
});

test("NFS-e protege série e próximo RPS já salvos e permite o primeiro preenchimento",()=>{
  const raw=guidedRaw();
  const form=preparationForm(raw,"NFSE",{today});
  assert.deepEqual(form.definition.fields.filter(f=>f.locked).map(f=>f.name),["series","next_number"]);
  for(const change of [{series:"54"},{next_number:"11"},{next_number:"9"}])
    assert.throws(()=>buildPreparationPayload(raw,"NFSE",serviceAnswers(raw,change),3,true,{today}),/NFSE_PREPARATION_NUMBERING_LOCKED/);
  const first=guidedRaw({fields:{series:"",next_number:""}});
  assert.equal(buildPreparationPayload(first,"NFSE",serviceAnswers(first,{series:"1",next_number:"1"}),3,true,{today}).next_number,"1");
});

test("série de NF-e é comparada como número",()=>{
  const raw=productRaw({fields:{series:"1",next_number:"1333"}});
  assert.throws(()=>buildPreparationPayload(raw,"55",productAnswers(raw,{series:"001",next_number:"1000"}),13,true,{today}),/GOODS_PREPARATION_NUMBERING_BACKWARDS/);
});

test("só administrador fiscal confirmado abre a gravação",()=>{
  for(const fiscal_admin of [false,"f","t",0,null,undefined])
    assert.equal(preparationForm({...guidedRaw(),fiscal_admin},"NFSE",{today}),null);
  for(const fiscal_admin of [false,"f",0,null])
    assert.equal(preparationForm({...productRaw(),fiscal_admin},"55",{today}),null);
  assert.ok(preparationForm(productRaw(),"55",{today}));
  assert.ok(preparationForm({...productRaw(),fiscal_admin:true},"55",{today}));
});
