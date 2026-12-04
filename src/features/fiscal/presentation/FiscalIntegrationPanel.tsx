import { useState } from "react";
import { NfeHomologationPanel } from "./NfeHomologationPanel";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { supabase } from "@/lib/supabase";
type Account={id:string;provider:string;label:string;cnpj_limit:number;is_active:boolean;inventory_verified_at:string|null;used:number};
type Company={name:string;cnpj:string};
type ProfileSummary={id:string|number|null;version:string|number|null;model:string|number|null;catalogCode:string|number|null;status:string|number|null;fields:string[]};
type EmissionDiagnosis={emitterId:number;environment:2;identity:"confirmed"|"unverified";models:unknown;profileCount:number|null;profiles?:ProfileSummary[];profileFields?:string[];productionEnabled:false};
type MunicipalDiagnosis={available?:boolean;status?:string;series?:{series?:string}[];issues?:string[]};
type PreparationModel="55"|"NFSE"|"65";
type NfseReviewField={name:string;label:string;value:string|number|boolean|null;required:boolean;locked?:boolean;declaration?:boolean};
type NfseReview={sections:{title:string;fields:NfseReviewField[]}[];expectedVersion:number|null;canPrepare:boolean;state:string|null;declarations?:string[];modelConfirmed?:boolean;schemaRecognized?:boolean;providerVersion?:number|null;providerSaved?:boolean|null;evidencePresent?:boolean|null;reviewReason?:string|null};
type NfsePreparation={issuerId:number;environment:1|2;serviceDiagnosis:MunicipalDiagnosis|null;consumerDiagnosis:MunicipalDiagnosis|null;serviceProfiles:{id:string|number|null;version:string|number|null;fields?:unknown;label?:string}[];preparation:unknown;commercialSchema?:unknown;review?:NfseReview|null;providerStatus:number|null;providerCode:string|null;productionEnabled:false};
export function FiscalPreparationPanel({accountId,organizationId,fiscalModel,tenant=false,environment,onWriteBusyChange,writeBusy=false}:{accountId?:string;organizationId:string;fiscalModel:PreparationModel;tenant?:boolean;environment?:1|2;onWriteBusyChange?:(busy:boolean)=>void;writeBusy?:boolean}){
  const service=fiscalModel==="NFSE";
  const [production,setProduction]=useState(true);
  const productionRead=environment===undefined?production:environment===1;
  const title=service?"Nota de serviço (NFS-e)":fiscalModel==="55"?"Nota de produto (NF-e)":"Nota de consumidor (NFC-e)";
  const [loading,setLoading]=useState(false);
  const [data,setData]=useState<NfsePreparation|null>(null);
  const [reviewOpen,setReviewOpen]=useState(false);
  const [reviewStep,setReviewStep]=useState(0);
  const [editingReview,setEditingReview]=useState(false);
  const [draft,setDraft]=useState<Record<string,string|number|boolean>>({});
  const [saveNotice,setSaveNotice]=useState("");
  const [saveBlocked,setSaveBlocked]=useState(false);
  const declarations=service?["municipal_habilitation_declared","operation_confirmed","fiscal_confirmed","numbering_confirmed"]:data?.review?.declarations??[];
  const declarationText:Record<string,string>={
    municipal_habilitation_declared:"Confirmei o credenciamento municipal neste ambiente.",
    operation_confirmed:"Confirmei que o perfil corresponde à operação.",
    credentialing_confirmed:"Confirmei o credenciamento neste ambiente.",
    credentialing_declared:"Confirmei o credenciamento neste ambiente.",
    fiscal_confirmed:"Os dados fiscais foram revisados pelo responsável.",
    numbering_confirmed:service?"Confirmei a série exclusiva e o próximo RPS.":"Confirmei a série e a próxima numeração."
  };
  function startEdit(){
    if(writeBusy||tenant&&!productionRead||!data?.review?.canPrepare||data.review.expectedVersion===null)return;
    setDraft(Object.fromEntries(data.review.sections.flatMap(s=>s.fields).map(f=>[f.name,declarations.includes(f.name)?false:f.value??""])));
    setEditingReview(true);setReviewStep(0);setReviewOpen(true);setSaveNotice("");setSaveBlocked(false);
  }
  async function saveReview(){
    if(writeBusy||tenant&&!productionRead||loading||saveBlocked||!editingReview||!data?.review?.canPrepare||data.review.expectedVersion===null||!declarations.every(k=>draft[k]===true))return;
    if(!window.confirm("Salvar e validar a configuração de "+(productionRead?"PRODUÇÃO":"homologação")+" no Fiscontrole, sem emitir nota? Confirme somente informações revisadas pelo responsável fiscal."))return;
    setLoading(true);onWriteBusyChange?.(true);setError("");setSaveNotice("");setSaveBlocked(true);
    try{
      const r=await supabase.functions.invoke(productionRead?"fiscal-read":"fiscal-admin",{body:{action:productionRead?(service?"nfse_production_prepare":"goods_production_prepare"):service?"nfse_prepare":"goods_prepare",...(service?{}:{fiscalModel}),...(productionRead?{}:{accountId}),organizationId,expectedVersion:data.review.expectedVersion,fields:draft,confirm:true}});
      if(r.error||!r.data?.data?.saved){
        let code="";try{const ctx=(r.error as {context?:Response}|null)?.context;const detail=ctx?await ctx.json():r.data;code=typeof detail?.error==="string"?detail.error:"";if(detail?.providerStatus)code+=" · HTTP "+String(detail.providerStatus);}catch{}
        throw Error("Gravação não confirmada. Consulte novamente antes de qualquer nova tentativa."+(code?" ("+code+")":""));
      }
      setData(r.data.data as NfsePreparation);setEditingReview(false);setSaveNotice("Configuração salva e conferida no provedor. Verifique abaixo a disponibilidade de emissão.");
    }catch(e){setError(e instanceof Error?e.message:"Resultado não confirmado. Consulte novamente.");}
    finally{setLoading(false);onWriteBusyChange?.(false);}
  }
  const [error,setError]=useState("");
  async function check(){
    if(loading)return;
    setLoading(true);setError("");setData(null);setReviewOpen(false);setReviewStep(0);setEditingReview(false);setDraft({});setSaveNotice("");setSaveBlocked(false);
    try{
      const r=await supabase.functions.invoke(tenant||productionRead?"fiscal-read":"fiscal-admin",{body:{action:service?(productionRead?"nfse_production_status":"nfse_preparation"):(productionRead?"goods_production_status":"goods_preparation"),...(service?{}:{fiscalModel}),...(tenant||productionRead?{}:{accountId}),organizationId}});
      if(r.error||!r.data?.data)throw Error("Não foi possível consultar a preparação fiscal. Confira o vínculo da empresa.");
      setData(r.data.data as NfsePreparation);
    }catch(e){setError(e instanceof Error?e.message:"Falha na consulta.");}
    finally{setLoading(false);}
  }
  const model=data?.serviceDiagnosis;
  const checkButton=<AdminButton size="sm" variant="secondary" disabled={loading||writeBusy} loading={loading} onClick={()=>void check()}>Consultar preparação</AdminButton>;
  const content=<>
  {!tenant&&<div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h4 className="text-sm font-semibold">{title} · Preparação fiscal</h4><p className="text-xs text-muted-foreground">{productionRead?"Produção":"Homologação"}. A consulta não emite notas nem altera dados fiscais.</p></div>
      {environment===undefined&&<div className="flex gap-2" role="group" aria-label="Ambiente fiscal">{[true,false].map(v=><AdminButton key={String(v)} size="sm" variant={production===v?undefined:"secondary"} disabled={loading} onClick={()=>{setProduction(v);setData(null);setError("");setReviewOpen(false);setEditingReview(false);setSaveNotice("");setDraft({});}}>{v?"Produção":"Homologação"}</AdminButton>)}</div>}
      {checkButton}
    </div></div>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {data&&<div className="space-y-2 text-sm">
      <p role="status" className="font-medium">{model?.available===true&&model.status==="ready"?"Preparação disponível no provedor":model?"Preparação pendente":"Disponibilidade não confirmada"}</p>
      <p className="text-xs text-muted-foreground">Empresa {data.issuerId} · Séries: {Array.isArray(model?.series)?model.series.map(s=>s.series).filter(Boolean).join(", ")||"Não informadas":"Não informadas"} · Perfis {title}: {data.serviceProfiles.length}</p>
      {Array.isArray(model?.issues)&&model.issues.filter(x=>typeof x==="string").map((issue,i)=><p key={i} className="text-sm text-muted-foreground">{issue}</p>)}
      {data.providerStatus!==null&&<p className="text-xs text-muted-foreground">Consulta das opções de preparação não confirmada · HTTP {data.providerStatus||"indisponível"}{data.providerCode?" · "+data.providerCode:""}</p>}
      {saveNotice&&<p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{saveNotice}</p>}
      {data.serviceProfiles.some(p=>p.label)&&<div className="space-y-1"><p className="font-medium">Perfis fiscais existentes</p>{data.serviceProfiles.map((p,i)=><div key={String(p.id)+":"+i} className="rounded-md border border-border px-3 py-2"><span>{p.label||"Perfil fiscal"}</span><span className="ml-2 text-xs text-muted-foreground">Revisão {p.version??"—"}</span></div>)}</div>}
      {fiscalModel==="65"&&!data.review&&<p className="rounded-md border border-border p-3 text-sm text-muted-foreground">O Fiscontrole não retornou uma configuração identificada como modelo 65. Apenas o diagnóstico de nota de consumidor acima está confirmado; os dados de nota de produto não serão reutilizados.</p>}
      {data.review&&<div className="space-y-3 rounded-lg border border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h5 className="font-medium">Configuração fiscal · {title}</h5><p className="text-xs text-muted-foreground">Dados atuais do Fiscontrole · {productionRead?"Produção":"Homologação"}{data.review.expectedVersion!==null?` · Revisão ${data.review.expectedVersion}`:data.review.providerVersion!=null?` · Versão da preparação ${data.review.providerVersion}`:" · Revisão não informada"}</p></div>
          <div className="flex gap-2"><AdminButton size="sm" variant="secondary" disabled={loading} onClick={()=>{setReviewOpen(v=>!v);setReviewStep(0);}}>{reviewOpen?"Fechar revisão":"Revisar dados fiscais"}</AdminButton>
          {(productionRead||!tenant)&&data.review.canPrepare&&data.review.expectedVersion!==null&&!editingReview&&<AdminButton size="sm" disabled={loading||writeBusy} onClick={startEdit}>Editar preparação</AdminButton>}</div>
        </div>
        {data.review.providerSaved!=null&&<p className="text-xs text-muted-foreground">{data.review.providerSaved?"Preparação registrada no provedor.":"O provedor não confirmou uma preparação salva."}</p>}
        {tenant&&!data.review.canPrepare&&<p className="text-xs text-muted-foreground">A alteração depende da autorização do provedor.</p>}
        {productionRead&&<p className="text-xs text-muted-foreground">Configuração de produção. A edição exige autorização fiscal e confirmação do responsável; a numeração permanece protegida.</p>}
        {!productionRead&&!data.review.canPrepare&&<p className="text-xs text-muted-foreground">{fiscalModel==="65"?"Configuração de nota de consumidor em consulta; gravação ainda não validada.":data.review.reviewReason==="expanded_contract"?"Consulta ampliada disponível. Gravação protegida até confirmação do contrato de preparação ampliada (nota de produto).":"A edição depende de um contrato de preparação reconhecido e de autorização fiscal no provedor."}</p>}
        {reviewOpen&&<div className="space-y-3">
          {data.review.evidencePresent!=null&&<p className="text-xs text-muted-foreground">Evidência fiscal: {data.review.evidencePresent?"Informada no provedor":"Não informada"}</p>}
          <div className="flex flex-wrap gap-1.5" aria-label="Etapas da revisão fiscal">{data.review.sections.map((section,index)=><button key={section.title} type="button" aria-current={reviewStep===index?"step":undefined} onClick={()=>setReviewStep(index)} className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${reviewStep===index?"border-primary text-primary":"border-border text-muted-foreground"}`}>{index+1}. {section.title}</button>)}</div>
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {data.review.sections[reviewStep]?.fields.map(field=><div key={field.name} className="min-w-0">
              <div className="text-xs font-medium text-muted-foreground">{field.label}{field.required&&<span className="ml-1 text-destructive">*</span>}</div>
              {editingReview&&!field.locked&&field.name!=="series"&&field.name!=="next_number"?
                typeof draft[field.name]==="boolean"?<label className="mt-1 flex min-h-9 items-center gap-2"><input type="checkbox" disabled={loading||saveBlocked} checked={draft[field.name]===true} onChange={e=>setDraft(v=>({...v,[field.name]:e.target.checked}))}/><span>{declarationText[field.name]??"Sim"}</span></label>:
                <input aria-label={field.label} className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm" maxLength={240} required={field.required} disabled={loading||saveBlocked} value={String(draft[field.name]??"")} onChange={e=>setDraft(v=>({...v,[field.name]:typeof field.value==="number"&&/^-?\d+$/.test(e.target.value)?Number(e.target.value):e.target.value}))}/>:
                <div className="mt-1 min-h-9 break-words rounded-md border border-border bg-muted/20 px-3 py-2 text-sm">{typeof field.value==="boolean"?(field.value?"Confirmado":"Não confirmado"):field.value===null||field.value===""?"Não informado":String(field.value)}</div>}
            </div>)}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <AdminButton size="sm" variant="secondary" disabled={reviewStep===0} onClick={()=>setReviewStep(n=>Math.max(0,n-1))}>Voltar</AdminButton>
            {reviewStep<data.review.sections.length-1?<AdminButton size="sm" disabled={loading} onClick={()=>setReviewStep(n=>n+1)}>Continuar</AdminButton>:editingReview?<AdminButton size="sm" disabled={loading||writeBusy||saveBlocked||!declarations.every(k=>draft[k]===true)||data.review.sections.some(s=>s.fields.some(f=>f.required&&typeof draft[f.name]==="string"&&!String(draft[f.name]).trim()))} onClick={()=>void saveReview()}>{loading?"Validando…":productionRead?"Salvar configuração":"Salvar e validar em homologação"}</AdminButton>:<a href="https://www.fiscontrole.com.br/app/" target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary hover:underline">Abrir Fiscontrole</a>}
          </div>
          <p className="text-xs text-muted-foreground">A preparação não emite notas. Série e próxima numeração são preservadas. Confirme apenas dados verificados.</p>
        </div>}
      </div>}
      <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Diagnóstico da integração</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3">{JSON.stringify({profiles:data.serviceProfiles,options:data.preparation,commercialSchema:data.commercialSchema},null,2)}</pre></details>
      <p className="text-xs text-muted-foreground">{service?"Emissão de nota de serviço depende da preparação e habilitação municipal.":fiscalModel==="65"?"Emissão de nota de consumidor depende da preparação, credenciamento e cobertura do autorizador.":"A emissão depende de perfil, série e autorização fiscal válidos no ambiente selecionado."}</p>
    </div>}
  </>;
  return tenant?<Section title="Preparação fiscal" actions={checkButton} contentClassName="space-y-3">{!data&&!error&&!loading&&<p className="text-xs text-muted-foreground">Consulte a disponibilidade de emissão e a configuração fiscal deste modelo.</p>}{content}</Section>:<section className="space-y-3 rounded-lg border border-border p-4">{content}</section>;
}
export function FiscalPreparationTabs({accountId,organizationId,tenant=false}:{accountId?:string;organizationId:string;tenant?:boolean}){
  const [model,setModel]=useState<PreparationModel>("55");
  return <section className="space-y-3 rounded-lg border border-border p-3">
    <div><h4 className="text-sm font-semibold">Configurações fiscais</h4><p className="text-xs text-muted-foreground">Empresa vinculada · Consulte a preparação por modelo e ambiente para verificar a disponibilidade.</p></div>
    <div role="tablist" aria-label="Modelos fiscais" className="grid grid-cols-3 gap-1 rounded-lg bg-muted/40 p-1">
      {([["55","Nota de produto"],["NFSE","Nota de serviço"],["65","Nota de consumidor"]] as const).map(([value,label])=><button key={value} type="button" role="tab" aria-selected={model===value} onClick={()=>setModel(value)} className={`rounded-md px-3 py-2 text-sm font-medium ${model===value?"bg-background text-foreground shadow-sm":"text-muted-foreground hover:text-foreground"}`}>{label}</button>)}
    </div>
    <div role="tabpanel" aria-label={model==="55"?"Nota de produto":model==="65"?"Nota de consumidor":"Nota de serviço"}><FiscalPreparationPanel key={model} accountId={accountId} organizationId={organizationId} fiscalModel={model} tenant={tenant}/></div>
  </section>;
}
type PartnerProbe={operation:string;ok:boolean;status:number|null;code:string|null;phase:string|null;elapsedMs:number};
type PartnerGrant={managed?:boolean;terminalReason?:string|null;id:string;label:string|null;scopes:string[];active:boolean|null;expiresAt:string|null;revokedAt:string|null};
function PartnerAuthorizationPanel({accountId,organizationId}:{accountId:string;organizationId:string}){
 const [environment,setEnvironment]=useState<1|2>(2);
 const [grants,setGrants]=useState<PartnerGrant[]|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [blocked,setBlocked]=useState(false);
 const [probe,setProbe]=useState<PartnerProbe[]|null>(null);
 async function run(action:"partner_grants"|"partner_register"|"partner_revoke"|"partner_diagnostics",grantId?:string){
  if(busy||action==="partner_register"&&(blocked||!grants||grants.some(g=>g.label==="Union World"&&g.active!==false&&!g.revokedAt&&(!g.expiresAt||Date.parse(g.expiresAt)>Date.now()))))return;
  setBusy(true);setError("");setNotice("");if(action==="partner_diagnostics")setProbe(null);
  try{
   const result=await supabase.functions.invoke("fiscal-admin",{body:{action,accountId,organizationId,environment,...(["partner_register","partner_revoke"].includes(action)?{confirm:true}:{}),...(action==="partner_revoke"?{grantId}:{})}});
   if(result.error||!result.data?.data){
    let details=result.data;
    try{const context=(result.error as {context?:Response}|null)?.context;if(context instanceof Response)details=await context.clone().json();}catch{/* use bounded generic explanation */}
    const code=typeof details?.error==="string"&&/^[A-Z_]{1,80}$/.test(details.error)?details.error:null;
    const status=Number.isInteger(details?.providerStatus)?details.providerStatus:null;
    const providerCode=typeof details?.providerCode==="string"&&/^[A-Za-z0-9_-]{1,40}$/.test(details.providerCode)?details.providerCode:null;
    const message=code==="EMITTER_BINDING_REQUIRED"?"Vínculo fiscal não confirmado.":code==="FISCAL_PARTNER_RESPONSE_UNRECOGNIZED"?"A consulta retornou um formato de autorizações não reconhecido.":status===401||status===403?"A Fiscontrole não autorizou a consulta de aplicações com a sessão atual.":status===404?"Rota de autorizações não encontrada na Fiscontrole.":status===429?"Limite de consultas atingido na Fiscontrole.":code==="FISCAL_PARTNER_STORAGE_UNAVAILABLE_OR_PENDING"?"Armazenamento indisponível ou autorização anterior pendente.":"Operação não confirmada pelo provedor.";
    throw Error(message+" "+[code,status?"HTTP "+status:null,providerCode].filter(Boolean).join(" · "));
   }
   if(action==="partner_diagnostics"){if(!Array.isArray(result.data.data.results)||result.data.data.environment!==environment)throw Error("Diagnóstico não reconhecido.");setProbe(result.data.data.results);}
   else if(action==="partner_grants"){if(!Array.isArray(result.data.data.grants))throw Error("Resposta não reconhecida.");setGrants(result.data.data.grants);setBlocked(false);}
   else if(action==="partner_revoke"){setGrants(null);setBlocked(false);setNotice("Autorização encerrada e credencial desativada. Consulte novamente para autorizar outra aplicação.");}else{setGrants(null);setBlocked(true);setNotice("Autorização registrada. A credencial foi armazenada no servidor. Consulte as autorizações para conferir.");}
  }catch(e){setError(e instanceof Error?e.message:"Consulta indisponível.");if(action==="partner_register"||action==="partner_revoke"){setBlocked(true);setGrants(null);setNotice("Não repita a operação sem consultar as autorizações e conferir o resultado.");}}
  finally{setBusy(false);}
 }
 return <div className="space-y-3 rounded-lg border border-border p-3">
  <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-semibold">Aplicação parceira · Union World</h4><p className="text-xs text-muted-foreground">Autorização de gestão fiscal, sem emissão ou eventos.</p></div><select aria-label="Ambiente da aplicação" className="h-9 rounded-md border border-border bg-card px-2 text-sm" value={environment} disabled={busy} onChange={e=>{setEnvironment(e.target.value==="1"?1:2);setBlocked(false);setGrants(null);setProbe(null);setNotice("");setError("");}}><option value={2}>Homologação</option><option value={1}>Produção</option></select></div>
  <div className="flex flex-wrap gap-2"><AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void run("partner_grants")}>Consultar autorizações</AdminButton><AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void run("partner_diagnostics")}>{busy?"Consultando…":"Testar rotas da API"}</AdminButton><AdminButton size="sm" disabled={busy||blocked||!grants||grants.some(g=>g.label==="Union World"&&g.active!==false&&!g.revokedAt&&(!g.expiresAt||Date.parse(g.expiresAt)>Date.now()))} onClick={()=>{if(window.confirm("Autorizar Union World para gestão fiscal em "+(environment===1?"PRODUÇÃO":"HOMOLOGAÇÃO")+" por 30 dias? Não concede autorização de emissão ou cancelamento."))void run("partner_register");}}>{grants?.some(g=>g.label==="Union World"&&g.managed&&g.terminalReason)?"Renovar autorização":"Autorizar aplicação"}</AdminButton></div>
  {probe&&<div className="overflow-x-auto rounded-lg border border-border"><table className="w-full text-left text-xs"><thead className="border-b border-border text-muted-foreground"><tr><th className="p-2">Operação</th><th className="p-2">Resultado</th><th className="p-2">Código</th><th className="p-2">Tempo</th></tr></thead><tbody className="divide-y divide-border">{probe.map(p=><tr key={p.operation}><td className="p-2 font-mono">{p.operation}</td><td className="p-2">{p.ok?"OK":p.code==="not_tested"?"Não testada":p.status?"HTTP "+p.status:"Falha"}</td><td className="p-2">{p.code==="not_tested"?"—":p.code??"—"}</td><td className="p-2">{p.elapsedMs} ms</td></tr>)}</tbody></table></div>}
  {grants&&(!grants.length?<p className="text-xs text-muted-foreground">Nenhuma autorização retornada.</p>:<div className="divide-y divide-border">{grants.map(g=><div key={g.id} className="py-2"><p className="text-sm font-medium">{g.label||"Aplicação"}</p><p className="text-xs text-muted-foreground">{g.revokedAt?"Revogada":g.terminalReason==="expired"?"Expirada":g.active===false?"Inativa":"Validade: "+(g.expiresAt?new Date(g.expiresAt).toLocaleDateString("pt-BR"):"não informada")}</p><p className="break-words text-xs text-muted-foreground">{g.scopes.join(" · ")}</p>{g.managed&&!g.terminalReason&&<AdminButton size="sm" variant="secondary" disabled={busy} className="mt-2 text-destructive" onClick={()=>{if(window.confirm("Revogar a credencial de gestão fiscal de Union World neste ambiente? O acesso da aplicação será interrompido até nova autorização."))void run("partner_revoke",g.id);}}>Revogar autorização</AdminButton>}</div>)}</div>)}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-xs text-muted-foreground">{notice}</p>}
 </div>;
}
function ManifestationServicePanel({accountId,organizationId}:{accountId:string;organizationId:string}){
 const qc=useQueryClient();
 const [domain,setDomain]=useState(""),[secret,setSecret]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const status=useQuery({queryKey:["fiscal-manifestation-service",accountId,organizationId],queryFn:async()=>{
  const r=await supabase.functions.invoke("fiscal-admin",{body:{action:"manifestation_service_status",accountId,organizationId}});
  if(r.error||typeof r.data?.data?.configured!=="boolean")throw Error("Vincule a empresa antes de configurar a manifestação.");
  return r.data.data as {configured:boolean;serverPaused?:boolean};
 },retry:false,staleTime:30000});
 async function change(disable=false){
  if(busy||!status.isSuccess||!disable&&(!domain.trim()||!secret||status.data.serverPaused))return;
  if(!window.confirm(disable?"Desabilitar a manifestação nesta empresa?":"Confirma que o domínio e a senha de serviço foram fornecidos especificamente pela Fiscontrole para manifestação, e não são o login normal? A consulta de leitura verifica apenas o acesso ao CNPJ. Nenhum evento fiscal será enviado."))return;
  setBusy(true);setError("");setNotice("");
  try{
   const r=await supabase.functions.invoke("fiscal-admin",{body:{action:disable?"manifestation_service_disable":"manifestation_service_save",accountId,organizationId,confirm:true,...(disable?{}:{serviceDomain:domain.trim(),servicePassword:secret,serviceCredentialConfirmed:true})}});
   if(r.error||r.data?.data?.configured!==!disable)throw Error(disable?"Não foi possível desabilitar a credencial.":"Credencial não validada. Confira o domínio de integração, a senha de serviço e o acesso ao CNPJ.");
   setNotice(disable?"Manifestação desabilitada.":"Credencial de serviço cadastrada com segurança. A consulta de leitura verificou o CNPJ, mas não comprova autorização de manifestação. Nenhum evento fiscal foi enviado.");
   setDomain("");await status.refetch();await qc.invalidateQueries({queryKey:["fiscal-documents",organizationId]});
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível concluir.");}finally{setSecret("");setBusy(false);}
 }
 return <Section title="Manifestação do destinatário" contentClassName="space-y-3"><p className="text-xs text-muted-foreground">Use exclusivamente o domínio de integração e a senha de serviço fornecidos pela Fiscontrole para manifestação. Não utilize o e-mail e a senha de acesso normal. Aguarde a disponibilização pelo suporte. A consulta de leitura verifica o CNPJ, mas não comprova autorização de manifestação; nenhum evento fiscal será enviado ao cadastrar.</p>
 <div className="flex items-center gap-2 text-sm"><span>{status.isPending?"Consultando configuração…":status.isError?"Vínculo indisponível":status.data.serverPaused?"Pausada no servidor":status.data.configured?"Credencial cadastrada · acesso de leitura verificado":"Aguardando credenciais de serviço"}</span><AdminButton size="sm" variant="secondary" disabled={busy||status.isFetching} onClick={()=>void status.refetch()}>Consultar situação</AdminButton></div>
 {status.isSuccess&&!status.data.serverPaused&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();void change();}}><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Domínio de integração<input required maxLength={250} autoComplete="off" placeholder="Domínio fornecido pelo suporte" value={domain} disabled={busy} onChange={e=>setDomain(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3"/></label><label className="text-sm">Senha de serviço<input required type="password" autoComplete="new-password" maxLength={4096} value={secret} disabled={busy} onChange={e=>setSecret(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3"/></label></div><div className="flex flex-wrap justify-end gap-2">{status.data.configured&&<AdminButton type="button" size="sm" variant="secondary" disabled={busy} onClick={()=>void change(true)}>Desabilitar</AdminButton>}<AdminButton type="submit" size="sm" disabled={busy||!domain.trim()||!secret} loading={busy}>Validar e salvar</AdminButton></div></form>}
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}<a className="text-xs text-primary hover:underline" href="https://www.fiscontrole.com.br/app/api/v1" target="_blank" rel="noopener noreferrer">Documentação Fiscontrole</a></Section>;
}
export function FiscalIntegrationPanel({organizationId,targetCompany,onActivated}:{organizationId:string;targetCompany:{id:string;name:string}|null;onActivated:(id:string)=>void}){
  const [busy,setBusy]=useState<string|null>(null);
  const [editing,setEditing]=useState<string|null>(null);
  const [label,setLabel]=useState("");
  const [cnpjLimit,setCnpjLimit]=useState("6");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [diagnostic,setDiagnostic]=useState<{accountId:string;companies:Company[]}|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [emitterId,setEmitterId]=useState("");
  const [emission,setEmission]=useState<{accountId:string;result:EmissionDiagnosis}|null>(null);
  const [confirmAccount,setConfirmAccount]=useState<string|null>(null);
  const accounts=useQuery({queryKey:["fiscal-admin-accounts",organizationId],queryFn:async()=>{
    const r=await supabase.functions.invoke("fiscal-admin",{body:{action:"status"}});
    if(r.error||!Array.isArray(r.data?.data))throw new Error("Integração indisponível.");
    return r.data.data as Account[];
  },retry:false,staleTime:15000});
  function startConnect(account?:Account){
    setEditing(account?.id||"new");setLabel(account?.label||"");setCnpjLimit(String(account?.cnpj_limit||6));setEmail("");setPassword("");setError("");setDiagnostic(null);
  }
  async function connect(){
    if(!editing||busy)return;
    setBusy(editing);setError("");setDiagnostic(null);
    try{
      const r=await supabase.functions.invoke("fiscal-admin",{body:{action:"connect",...(editing==="new"?{}:{accountId:editing}),label,cnpjLimit:Number(cnpjLimit),email,password}});
      if(r.error||typeof r.data?.data?.accountId!=="string"||!Array.isArray(r.data?.data?.companies))throw new Error("Não foi possível conectar.");
      setDiagnostic({accountId:r.data.data.accountId,companies:r.data.data.companies});setEditing(null);setEmail("");void accounts.refetch();
    }catch{setError("Não foi possível conectar e salvar a conta. Confira os dados, a disponibilidade do servidor e o limite contratado.");}
    finally{setPassword("");setBusy(null);}
  }
  async function bind(accountId:string){
    if(!targetCompany||busy||confirmAccount!==accountId)return;
    setBusy(accountId);setError("");setNotice("");
    try{
      const r=await supabase.functions.invoke("fiscal-admin",{body:{action:"bind_read",accountId,organizationId:targetCompany.id,confirm:true}});
      if(r.error||r.data?.data?.readEnabled!==true)throw new Error("Vínculo não confirmado.");
      onActivated(targetCompany.id);setNotice("Consulta fiscal habilitada para "+targetCompany.name+". Nenhuma emissão foi autorizada.");void accounts.refetch();
    }catch{setError("Não foi possível habilitar a empresa. Confira o CNPJ, a conta do provedor e as vagas contratadas.");}
    finally{setConfirmAccount(null);setBusy(null);}
  }
  async function checkEmission(accountId:string){
    if(!targetCompany||busy)return;
    setBusy(accountId);setError("");setEmission(null);setNotice("");
    try{
      const numericId=emitterId.trim()?Number(emitterId.trim()):undefined;
      if(numericId!==undefined&&(!Number.isSafeInteger(numericId)||numericId<1)){setError("Informe um ID de empresa válido, com números.");return;}
      const r=await supabase.functions.invoke("fiscal-admin",{body:{action:"emission_diagnosis",accountId,organizationId:targetCompany.id,...(numericId===undefined?{}:{emitterId:numericId})}});
      if(r.error||!r.data?.data){
        let code="";
        try{const response=(r.error as {context?:Response}|null)?.context;if(response instanceof Response)code=(await response.json()).error;}catch{/* no raw error display */}
        const messages:Record<string,string>={
          EMITTER_ID_REQUIRED:"Informe o ID numérico da empresa no Fiscontrole (não é o CNPJ). A API de consulta não retornou esse identificador.",
          EMITTER_ID_MISMATCH:"O ID informado não corresponde à empresa vinculada. Confira o cadastro no Fiscontrole.",
          FISCAL_BINDING_REQUIRED:"Vincule e habilite a empresa antes de consultar a emissão.",
          CNPJ_NOT_AUTHORIZED_BY_PROVIDER:"O CNPJ da empresa não foi localizado entre as empresas acessíveis.",
          FISCAL_BOOTSTRAP_SCHEMA_UNRECOGNIZED:"O Fiscontrole respondeu com um formato de diagnóstico não reconhecido.",
          EMISSION_DIAGNOSIS_FAILED:"Não foi possível consultar a preparação de emissão no Fiscontrole."
        };
        setError(messages[code]||"Não foi possível consultar a preparação fiscal. Confira a conexão e o identificador da empresa.");return;
      }
      setEmission({accountId,result:r.data.data as EmissionDiagnosis});
    }catch{setError("Não foi possível consultar a preparação fiscal.");}
    finally{setBusy(null);}
  }
  async function disconnect(accountId:string){
    if(busy||!window.confirm("Encerrar a sessão fiscal desta conta? Todos os CNPJs vinculados terão a integração pausada. Não faça isso durante uma transmissão."))return;
    setBusy(accountId);setError("");setNotice("");setDiagnostic(null);setEmission(null);
    try{
      const r=await supabase.functions.invoke("fiscal-admin",{body:{action:"disconnect",accountId,confirm:true}});
      if(r.error||r.data?.data?.localPaused!==true)throw new Error("Não foi possível confirmar a pausa da sessão.");
      setNotice(r.data.data.disconnected?"Sessão encerrada. Renove a conexão e verifique os vínculos para retomar.":"Conta pausada. O encerramento no Fiscontrole não foi confirmado. Confira o provedor antes de renovar.");
    }catch{setError("Não foi possível confirmar o encerramento. Confira o estado da conta antes de repetir.");}
    finally{setBusy(null);void accounts.refetch();}
  }
  async function test(accountId:string){
    setBusy(accountId);setDiagnostic(null);setError("");
    try{
      const r=await supabase.functions.invoke("fiscal-admin",{body:{action:"test",accountId}});
      if(r.error||!Array.isArray(r.data?.data?.companies))throw new Error("Não foi possível validar a conexão.");
      setDiagnostic({accountId,companies:r.data.data.companies});
    }catch{setError("Não foi possível validar a conexão. Confira o token de sessão configurado no servidor e o acesso do usuário.");}
    finally{setBusy(null);}
  }
  return <section className="space-y-3 rounded-lg border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Contas fiscais</h2><p className="text-xs text-muted-foreground">Contas compartilhadas, CNPJs e diagnóstico de conexão.</p></div><div className="flex gap-2"><AdminButton variant="secondary" size="sm" disabled={accounts.isFetching} onClick={()=>void accounts.refetch()}>Atualizar</AdminButton><AdminButton size="sm" disabled={!accounts.isSuccess||busy!==null} onClick={()=>startConnect()}>Nova conta</AdminButton></div></div>
    {targetCompany&&<p className="rounded-lg border border-border bg-muted/20 p-3 text-sm">Empresa selecionada: <strong>{targetCompany.name}</strong>. O servidor verificará o CNPJ antes de habilitar a leitura.</p>}
    {editing!==null&&<form onSubmit={e=>{e.preventDefault();void connect();}} className="space-y-3 rounded-lg border border-border p-3">
      <h3 className="font-semibold text-sm">{editing==="new"?"Conectar Fiscontrole":"Renovar sessão"}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Identificação da conta <span className="text-destructive">*</span><input required maxLength={120} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3" value={label} onChange={e=>setLabel(e.target.value)}/></label>
        <label className="text-sm">Limite contratado de CNPJs <span className="text-destructive">*</span><input required type="number" min={1} max={10000} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3" value={cnpjLimit} onChange={e=>setCnpjLimit(e.target.value)}/></label>
        <label className="text-sm">E-mail Fiscontrole <span className="text-destructive">*</span><input required type="email" autoComplete="username" maxLength={254} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3" value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <label className="text-sm">Senha <span className="text-destructive">*</span><input required type="password" autoComplete="current-password" maxLength={512} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3" value={password} onChange={e=>setPassword(e.target.value)}/></label>
      </div>
      <p className="text-xs text-muted-foreground">A senha será usada apenas para obter o token de sessão. A conta não será ativada automaticamente. Renovar a sessão suspende a ativação anterior até nova verificação.</p>
      <div className="flex justify-end gap-2"><AdminButton type="button" variant="secondary" disabled={busy!==null} onClick={()=>{setEditing(null);setPassword("");setEmail("");}}>Cancelar</AdminButton><AdminButton type="submit" disabled={busy!==null}>{busy?"Conectando…":"Conectar e salvar"}</AdminButton></div>
    </form>}
    {accounts.isPending?<p className="text-sm text-muted-foreground">Consultando contas…</p>:accounts.isError?<p role="alert" className="text-sm text-muted-foreground">A administração fiscal ainda não está disponível no servidor.</p>:accounts.data.length===0?<p className="text-sm text-muted-foreground">Nenhuma conta fiscal configurada.</p>:accounts.data.map(a=><div key={a.id} className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><div className="text-sm font-semibold">{a.label}</div><div className="text-xs text-muted-foreground">{a.provider} · {a.used} de {a.cnpj_limit} vagas registradas · {a.is_active?"Ativa":"Inativa"}</div></div>
      {a.provider==="fiscontrole"&&<div className="flex gap-2"><AdminButton variant="secondary" size="sm" disabled={busy!==null} onClick={()=>startConnect(a)}>Renovar sessão</AdminButton>{a.is_active&&<AdminButton variant="secondary" size="sm" disabled={busy!==null} onClick={()=>void disconnect(a.id)}>Encerrar sessão</AdminButton>}<AdminButton variant="secondary" size="sm" disabled={busy!==null} onClick={()=>void test(a.id)}>{busy===a.id?"Consultando…":"Testar conexão"}</AdminButton>{targetCompany&&<AdminButton size="sm" disabled={busy!==null} onClick={()=>setConfirmAccount(a.id)}>Vincular empresa</AdminButton>}</div>}</div>
      {confirmAccount===a.id&&targetCompany&&<div className="space-y-2 rounded-lg border border-border p-3"><p className="text-sm">Habilitar consulta e captura fiscal para <strong>{targetCompany.name}</strong> nesta conta? Nenhuma nota será emitida.</p><div className="flex justify-end gap-2"><AdminButton variant="secondary" size="sm" disabled={busy!==null} onClick={()=>setConfirmAccount(null)}>Cancelar</AdminButton><AdminButton size="sm" disabled={busy!==null} onClick={()=>void bind(a.id)}>Confirmar vínculo</AdminButton></div></div>}
      {a.provider==="fiscontrole"&&a.is_active&&targetCompany&&<div className="space-y-3 border-t border-border pt-3">
        <ManifestationServicePanel key={a.id+":"+targetCompany.id} accountId={a.id} organizationId={targetCompany.id}/>
        <div><h3 className="text-sm font-semibold">Preparação para emissão</h3><p className="text-xs text-muted-foreground">Homologação · {targetCompany.name}. Consulta de certificado, perfis, séries e disponibilidade fiscal.</p></div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void checkEmission(a.id);}}>
          <label className="text-sm flex-1 min-w-[180px]">ID da empresa no Fiscontrole<input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={15} placeholder="Identificador numérico (opcional para busca automática)" className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" value={emitterId} onChange={e=>setEmitterId(e.target.value)}/></label>
          <AdminButton type="submit" size="sm" disabled={busy!==null}>{busy===a.id?"Consultando…":"Verificar emissão"}</AdminButton>
        </form>
        {emission?.accountId===a.id&&<div className="space-y-2 rounded-lg border border-border p-3">
          <p role="status" className="text-sm font-medium">Diagnóstico recebido · ID {emission.result.emitterId}</p>
          <p className="text-xs text-muted-foreground">{emission.result.identity==="confirmed"?"Identidade retornada pelo provedor confirmada.":"O retorno não confirmou explicitamente a identidade fiscal; o vínculo de emissão permanece pendente."}</p>
          {emission.result.profileCount!==null&&<p className="text-sm">Perfis retornados: {emission.result.profileCount}</p>}
          {!!emission.result.profiles?.length&&<div className="space-y-2">
            <h4 className="text-sm font-medium">Perfis fiscais retornados</h4>
            <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="border-b border-border text-muted-foreground"><tr><th className="p-2">Perfil</th><th className="p-2">Versão</th><th className="p-2">Modelo</th><th className="p-2">Código de catálogo</th><th className="p-2">Situação</th></tr></thead><tbody className="divide-y divide-border">{emission.result.profiles.map((p,i)=><tr key={String(p.id)+":"+i}><td className="p-2">{p.id??"—"}</td><td className="p-2">{p.version??"—"}</td><td className="p-2">{p.model??"—"}</td><td className="p-2">{p.catalogCode??"—"}</td><td className="p-2">{p.status??"—"}</td></tr>)}</tbody></table></div>
          </div>}
          {!!emission.result.profileFields?.length&&<details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Campos técnicos dos perfis</summary><p className="mt-2 break-words">{emission.result.profileFields.join(", ")}</p></details>}
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3 text-xs">{JSON.stringify(emission.result.models,null,2)}</pre>
          <p className="text-xs text-muted-foreground">A consulta não cria rascunhos, não habilita produção e não transmite notas.</p>
          <NfeHomologationPanel key={a.id+":"+targetCompany.id+":"+emission.result.emitterId} accountId={a.id} organizationId={targetCompany.id} emitterId={emission.result.emitterId}/>
          <FiscalPreparationTabs key={"fiscal-preparation:"+a.id+":"+targetCompany.id} accountId={a.id} organizationId={targetCompany.id}/>
          <PartnerAuthorizationPanel key={"partner:"+a.id+":"+targetCompany.id} accountId={a.id} organizationId={targetCompany.id}/>
        </div>}
      </div>}
      <p className="text-xs text-muted-foreground">{a.inventory_verified_at?"Inventário verificado em "+new Date(a.inventory_verified_at).toLocaleString("pt-BR"):"Inventário ainda não verificado"}</p>
      {diagnostic?.accountId===a.id&&<div className="space-y-2 border-t border-border pt-2"><p className="text-sm font-medium">CNPJs acessíveis no provedor</p>{diagnostic.companies.length===0?<p className="text-xs text-muted-foreground">Nenhuma empresa retornada.</p>:diagnostic.companies.map((c,i)=><div key={c.cnpj+":"+i} className="flex flex-wrap justify-between gap-2 text-sm"><span>{c.name||"Empresa sem nome"}</span><span className="text-muted-foreground">{c.cnpj}</span></div>)}<p className="text-xs text-muted-foreground">A consulta não cria vínculos, não confirma capacidade de emissão e não modifica o inventário.</p></div>}
    </div>)}
    {notice&&<p role="status" className="text-sm text-foreground">{notice}</p>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    <p className="text-xs text-muted-foreground">O token permanece no servidor. A vinculação e ativação de CNPJs dependem da confirmação do cadastro no provedor.</p>
  </section>;
}
