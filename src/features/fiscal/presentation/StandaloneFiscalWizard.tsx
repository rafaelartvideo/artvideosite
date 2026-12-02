import {useEffect,useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Plus,Trash2,Eye} from "lucide-react";
import {AdminButton,AdminCard,AdminIconButton,Section} from "@/shared/ui/admin/AdminLayout";
import {FInput,AdminSelect,AdminFieldLabel} from "@/shared/ui/admin/AdminFormControls";
import {useAuth} from "@/lib/auth";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
import {FiscalEmissionWizard,fiscalEmissionStep} from "./FiscalEmissionWizard";

type Model="55"|"NFSE";
type Profile={id:string|number;version:string|number;model:string;catalogCode:string|null;label:string;description?:string};
type Options={profiles:Profile[];models:Record<Model,{ready:boolean;series:string[]}>};
type Item={description:string;catalog_code:string;quantity:string;unit_price:string;discount:string};
type Customer={name:string;tax_id:string;address:{street:string;number:string;district:string;city:string;uf:string;municipality:string;postal_code:string}};
type Commercial={customer:Customer;items:Item[];competence?:string};
type Operation={id:string;state:string;official_number?:string|null;protocol?:string|null;access_key?:string|null;error_code?:string|null;issue_enabled?:boolean;diagnostic?:{validationMessage?:string}};
export type StandaloneDraft={id:string;model:Model;commercial:Commercial;profileId:string|number;profileVersion:string|number;series:string;total:number;createdAt:string;operation:Operation|null};
type Preview={payload:{model:string;series:string;commercial:Commercial};profileLabel:string;profileVersion:string|number;fingerprint:string};
type Recovery={recognized:boolean;truncated:boolean;candidates:{id:string;state:string;series:string;createdAt:string}[]};
const money=(n:number)=>(n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const cents=(v:string)=>/^\d{1,9}(?:[.,]\d{1,2})?$/.test(v)?Math.round(Number(v.replace(",","."))*100):NaN;
const labels:Record<string,string>={draft:"Rascunho",validated:"Validada",authorized:"Emitida",cancelled:"Cancelada",rejected:"Rejeitada",validation_unknown:"Validação inconclusiva",validation_rejected:"Validação rejeitada",create_uncertain:"Criação inconclusiva",creating:"Criando rascunho",validating:"Validando",issuing:"Transmitindo",queued:"Na fila",processing:"Processando",awaiting_confirmation:"Aguardando autorização",issue_uncertain:"Emissão inconclusiva"};
const blankItem=():Item=>({description:"",catalog_code:"",quantity:"1",unit_price:"",discount:"0.00"});
const blankCustomer:Customer={name:"",tax_id:"",address:{street:"",number:"",district:"",city:"",uf:"SE",municipality:"",postal_code:""}};
const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const keyOf=(p:Profile)=>JSON.stringify([p.id,p.version]);
const modelLabel=(m:Model)=>m==="55"?"NF-e":"NFS-e";
export function StandaloneFiscalWizard({organizationId,initial,onClose}:{organizationId:string;initial?:StandaloneDraft;onClose:()=>void}){
 const qc=useQueryClient();const {hasPermission}=useAuth();
 const [draft,setDraft]=useState<StandaloneDraft|null>(initial??null);
 const [op,setOp]=useState<Operation|null>(initial?.operation??null);
 const [model,setModel]=useState<Model>(initial?.model??"55");
 const [customer,setCustomer]=useState<Customer>(initial?.commercial.customer??blankCustomer);
 const [items,setItems]=useState<Item[]>(initial?.commercial.items??[blankItem()]);
 const [competence,setCompetence]=useState(initial?.commercial.competence??today());
 const [profileKey,setProfileKey]=useState("");const [series,setSeries]=useState("");
 const [preview,setPreview]=useState<Preview|null>(null);const [prepareConfirm,setPrepareConfirm]=useState(false);const [issueConfirm,setIssueConfirm]=useState(false);
 const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [phase,setPhase]=useState("");
 const [recovery,setRecovery]=useState<Recovery|null>(null);const [candidate,setCandidate]=useState("");const [recoverConfirm,setRecoverConfirm]=useState(false);
 const lock=useRef(false);const requestId=useRef(initial?.id??crypto.randomUUID());const autoPreview=useRef("");
 const options=useQuery({queryKey:["fiscal-workspace",organizationId,"avulsa-options"],queryFn:()=>fiscalWorkspaceCall<Options>("avulsa_options",organizationId),enabled:!draft,retry:false,staleTime:30000});
 const profiles=(options.data?.profiles??[]).filter(p=>p.model===model);
 const uniqueProfiles=profiles.filter((p,i)=>profiles.findIndex(x=>keyOf(x)===keyOf(p))===i);
 const selected=uniqueProfiles.find(p=>keyOf(p)===profileKey);
 const products=profiles.filter(p=>keyOf(p)===profileKey&&p.catalogCode);
 const available=options.data?.models[model];
 useEffect(()=>{if(draft)return;if(available?.series.length===1)setSeries(available.series[0]);if(uniqueProfiles.length===1&&!profileKey)setProfileKey(keyOf(uniqueProfiles[0]));},[options.data,model,profileKey,draft]);
 const total=items.reduce((sum,i)=>sum+cents(i.unit_price)*Number(i.quantity)-cents(i.discount),0);
 const fieldsReady=!!selected&&!!available?.ready&&available.series.includes(series)&&!!customer.name.trim()&&/^(?:\d{11}|\d{14})$/.test(customer.tax_id.replace(/\D/g,""))&&/^[0-9]{8}$/.test(customer.address.postal_code.replace(/\D/g,""))&&/^28\d{5}$/.test(customer.address.municipality)&&[customer.address.street,customer.address.number,customer.address.district,customer.address.city].every(v=>v.trim())&&items.length>0&&items.every(i=>i.description.trim()&&/^[1-9]\d{0,3}$/.test(i.quantity)&&cents(i.unit_price)>0&&cents(i.discount)>=0&&cents(i.discount)<cents(i.unit_price)*Number(i.quantity)&&(model==="NFSE"||products.some(p=>p.catalogCode===i.catalog_code)))&&Number.isSafeInteger(total)&&total>0&&(model!=="NFSE"||!!competence);
 const refresh=()=>{void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});};
 async function run(action:string){
   if(lock.current||busy)return;
   if(action==="create"&&!fieldsReady)return;
   if(action==="prepare"&&(!draft||!preview||!prepareConfirm))return;
   if(["issue","process"].includes(action)&&(!issueConfirm||!draft))return;
   if(action==="validate"&&!prepareConfirm)return;
   lock.current=true;setBusy(true);setError("");setPhase(({create:"Salvando preparação",preview:"Conferindo dados",prepare:"Preparando e validando",validate:"Validando rascunho",issue:"Transmitindo nota",process:"Processando transmissão",check:"Consultando situação",recovery_list:"Buscando rascunhos",recovery_link:"Vinculando rascunho"} as Record<string,string>)[action]||"Consultando Fiscontrole");
   let saved=draft;
   try{
     if(action==="create"&&selected){
       const commercial={customer,items:items.map(i=>({...i,unit_price:(cents(i.unit_price)/100).toFixed(2),discount:(cents(i.discount)/100).toFixed(2)})),...(model==="NFSE"?{competence}:{})};
       saved=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_create",organizationId,{draftId:requestId.current,model,series,profileId:selected.id,profileVersion:selected.version,commercial,confirm:true});
       setDraft(saved);setOp(saved.operation);refresh();
     }
     if(!saved)return;
     const args={draftId:saved.id};
     if(action==="create"||action==="preview"){
       if(!saved.operation&&!op){autoPreview.current=saved.id;setPhase("Conferindo dados");setPreview(await fiscalWorkspaceCall<Preview>("avulsa_preview",organizationId,args));}
     }else if(action==="recovery_list"){setRecovery(await fiscalWorkspaceCall<Recovery>("avulsa_recovery_list",organizationId,args));setCandidate("");setRecoverConfirm(false);}
     else {
       const next=await fiscalWorkspaceCall<Operation>("avulsa_"+action,organizationId,{...args,...(action==="prepare"?{requestKey:preview?.fingerprint,confirm:true}:["validate","issue","process"].includes(action)?{confirm:true}:action==="recovery_link"?{remoteId:candidate,confirm:recoverConfirm}:{})});
       setOp(next);setPreview(null);refresh();
     }
   }catch(e){
     setError(e instanceof Error?e.message:"Resultado inconclusivo. Consulte o rascunho antes de repetir.");
     if(saved&&action!=="preview"){
       try{const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:saved.id});setDraft(current);setOp(current.operation);if(current.operation)setPreview(null);refresh();}catch{/* mantenha o ID local e não repita a criação remota */}
     }
   }finally{lock.current=false;setBusy(false);setPhase("");setPrepareConfirm(false);setIssueConfirm(false);}
 }
 useEffect(()=>{if(draft&&!op&&!preview&&!busy&&autoPreview.current!==draft.id){autoPreview.current=draft.id;void run("preview");}},[draft,op,preview,busy]);
 const pending=!!op&&["queued","issuing","processing","awaiting_confirmation","issue_uncertain"].includes(op.state);
 const poll=useRef(0);
 useEffect(()=>{if(!pending||busy||poll.current>=6)return;const timer=window.setTimeout(()=>{poll.current++;void run("check");},15000);return()=>window.clearTimeout(timer);},[pending,busy,op]);
 async function download(kind:"pdf"|"authorized"){
   if(!draft||lock.current||busy)return;lock.current=true;setBusy(true);setError("");
   try{const file=await fiscalWorkspaceCall<{contentBase64:string;mime:string;filename:string}>("avulsa_download",organizationId,{draftId:draft.id,kind});const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.contentBase64),c=>c.charCodeAt(0))],{type:file.mime}));const a=document.createElement("a");a.href=url;a.download=file.filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
   catch(e){setError(e instanceof Error?e.message:"Arquivo indisponível.");}finally{lock.current=false;setBusy(false);}
 }
 const changeItem=(index:number,patch:Partial<Item>)=>setItems(prev=>prev.map((item,i)=>i===index?{...item,...patch}:item));
 const changeAddress=(name:keyof Customer["address"],value:string)=>setCustomer(c=>({...c,address:{...c.address,[name]:value}}));
 const changeModel=(value:string)=>{setModel(value as Model);setProfileKey("");setSeries("");setItems([blankItem()]);};
 const canIssue=op?.state==="validated"&&(model==="55"||op.issue_enabled===true)&&hasPermission("fiscal.homologation.issue");
 const canValidate=!!op&&["draft","validation_unknown"].includes(op.state);
 const step=draft?fiscalEmissionStep(op?.state,!!preview):0;
 return <FiscalEmissionWizard step={step} title={"Emissão avulsa · "+modelLabel(model)} description="Produção · Sem vínculo com OS ou venda" busy={busy} onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2">
 <AdminButton variant="secondary" disabled={busy} onClick={onClose}>{draft?"Fechar":"Cancelar"}</AdminButton>
 {!draft&&<AdminButton disabled={busy||!fieldsReady} onClick={()=>void run("create")}>Conferir dados</AdminButton>}
 {draft&&!op&&!preview&&<AdminButton disabled={busy} onClick={()=>void run("preview")}>Conferir dados</AdminButton>}
 {draft&&!op&&preview&&<AdminButton disabled={busy||!prepareConfirm} onClick={()=>void run("prepare")}>Preparar e validar</AdminButton>}
 {canValidate&&<AdminButton disabled={busy||!prepareConfirm} onClick={()=>void run("validate")}>Validar nota</AdminButton>}
 {canIssue&&<AdminButton disabled={busy||!issueConfirm} onClick={()=>void run("issue")}>Emitir {modelLabel(model)}</AdminButton>}
 {op?.state==="queued"&&<AdminButton disabled={busy||!issueConfirm} onClick={()=>void run("process")}>Processar envio</AdminButton>}
 {op&&op.state!=="create_uncertain"&&<AdminButton variant="secondary" disabled={busy} onClick={()=>void run("check")}>Consultar situação</AdminButton>}
 {op?.state==="create_uncertain"&&<AdminButton variant="secondary" disabled={busy} onClick={()=>void run("recovery_list")}>Buscar rascunho</AdminButton>}
 {candidate&&recovery&&<AdminButton disabled={busy||!recoverConfirm} onClick={()=>void run("recovery_link")}>Conferir e vincular</AdminButton>}
 {op?.state==="authorized"&&hasPermission("fiscal.documents.download")&&<><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("pdf")}>Baixar PDF</AdminButton><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("authorized")}>Baixar XML</AdminButton></>}
 </div>}>
 <div className="space-y-4 text-sm">
 {!draft&&<>
 <Section title="Documento fiscal"><div className="grid gap-3 sm:grid-cols-3">
 <div><AdminFieldLabel label="Modelo"/><AdminSelect ariaLabel="Modelo fiscal" value={model} onValueChange={changeModel} options={[{value:"55",label:"NF-e"},{value:"NFSE",label:"NFS-e"}]}/></div>
 <div><AdminFieldLabel label="Perfil fiscal"/><AdminSelect ariaLabel="Perfil fiscal" value={profileKey} options={[{value:"",label:"Selecione"},...uniqueProfiles.map(p=>({value:keyOf(p),label:p.label+" · v"+p.version}))]} onValueChange={v=>{setProfileKey(v);setItems([blankItem()]);}}/></div>
 <div><AdminFieldLabel label="Série"/><AdminSelect ariaLabel="Série fiscal" value={series} options={[{value:"",label:"Selecione"},...(available?.series??[]).map(v=>({value:v,label:v}))]} onValueChange={setSeries}/></div></div>
 {options.isPending&&<p className="mt-2 text-xs text-muted-foreground">Consultando disponibilidade fiscal…</p>}{options.isError&&<p role="alert" className="text-destructive">{options.error.message}</p>}{available&&!available.ready&&<p className="mt-2 text-destructive">Modelo ainda não confirmado para emissão em produção.</p>}
 {model==="NFSE"&&<div className="mt-3"><FInput label="Competência" type="date" value={competence} onChange={e=>setCompetence(e.target.value)}/></div>}
 </Section>
 <Section title="Tomador / destinatário"><div className="grid gap-3 sm:grid-cols-2"><FInput label="Nome ou razão social" value={customer.name} onChange={e=>setCustomer(c=>({...c,name:e.target.value}))}/><FInput label="CPF/CNPJ" value={customer.tax_id} inputMode="numeric" onChange={e=>setCustomer(c=>({...c,tax_id:e.target.value.replace(/\D/g,"").slice(0,14)}))}/>
 {([["postal_code","CEP"],["street","Logradouro"],["number","Número"],["district","Bairro"],["city","Cidade"],["municipality","Código IBGE"]] as const).map(([key,label])=><FInput key={key} label={label} value={customer.address[key]} onChange={e=>changeAddress(key,e.target.value)}/>)}
 <FInput label="UF" value="SE" disabled/></div><p className="mt-2 text-xs text-muted-foreground">Fluxo inicial: endereço em Sergipe; NF-e para destinatário não contribuinte.</p></Section>
 <Section title={model==="55"?"Produtos":"Serviços"} contentClassName="space-y-3">
 {items.map((item,index)=><div key={index} className="space-y-2 rounded-lg border border-border p-3">
 <div className="flex items-center justify-between"><span className="font-medium">Item {index+1}</span>{items.length>1&&<AdminIconButton ariaLabel="Remover item" onClick={()=>setItems(prev=>prev.filter((_,i)=>i!==index))}><Trash2 size={15}/></AdminIconButton>}</div>
 {model==="55"&&<div><AdminFieldLabel label="Produto do perfil fiscal"/><AdminSelect ariaLabel={"Produto "+(index+1)} value={item.catalog_code} options={[{value:"",label:"Selecione"},...products.map(p=>({value:String(p.catalogCode),label:[p.catalogCode,p.description].filter(Boolean).join(" · ")}))]} onValueChange={v=>{const p=products.find(p=>p.catalogCode===v);changeItem(index,{catalog_code:v,description:p?.description||""});}}/></div>}
 <FInput label="Descrição" value={item.description} onChange={e=>changeItem(index,{description:e.target.value})}/>
 <div className="grid grid-cols-3 gap-2"><FInput label="Quantidade" inputMode="numeric" value={item.quantity} onChange={e=>changeItem(index,{quantity:e.target.value})}/><FInput label="Valor unitário" inputMode="decimal" value={item.unit_price} onChange={e=>changeItem(index,{unit_price:e.target.value})}/><FInput label="Desconto" inputMode="decimal" value={item.discount} onChange={e=>changeItem(index,{discount:e.target.value})}/></div>
 </div>)}
 <AdminButton variant="secondary" size="sm" disabled={items.length>=10} onClick={()=>setItems(prev=>[...prev,blankItem()])}><Plus size={15}/> Adicionar item</AdminButton>
 </Section>
 {model==="55"&&<Section title="Pagamento"><p>À vista em dinheiro · {Number.isFinite(total)?money(total):"—"}</p><p className="text-xs text-muted-foreground">Neste fluxo inicial, a NF-e usa apenas dinheiro e perfil comum; não gera cobrança no CRM.</p></Section>}
 </>}
 {draft&&<><Section title="Dados fiscais"><p className="font-semibold">{draft.commercial.customer.name}</p><p>{draft.commercial.customer.tax_id}</p><p className="text-muted-foreground">{Object.values(draft.commercial.customer.address).join(" · ")}</p><p>Série {draft.series} · {preview?.profileLabel||"Perfil "+draft.profileId} · v{draft.profileVersion}</p>{draft.commercial.competence&&<p>Competência: {draft.commercial.competence}</p>}</Section>
 <Section title="Itens">{draft.commercial.items.map((i,index)=><p key={index} className="flex justify-between gap-3 border-b border-border py-2 last:border-0"><span>{i.description} · {i.quantity} × {money(cents(i.unit_price))}</span><strong>{money(cents(i.unit_price)*Number(i.quantity)-cents(i.discount))}</strong></p>)}</Section>
 {preview&&!op&&<Section title="Conferência"><p>Perfil confirmado: {preview.profileLabel} · versão {preview.profileVersion}</p><label className="mt-2 flex gap-2"><input type="checkbox" checked={prepareConfirm} disabled={busy} onChange={e=>setPrepareConfirm(e.target.checked)}/><span>Conferi os dados e confirmo que a operação ainda não foi faturada. Autorizo preparar e validar, sem transmitir.</span></label></Section>}
 {op&&<Section title="Situação"><p className="font-semibold">{labels[op.state]||op.state}</p>{op.error_code&&<p className="text-destructive">Confira o documento existente antes de repetir a operação.</p>}{op.diagnostic?.validationMessage&&<p className="text-destructive">{op.diagnostic.validationMessage}</p>}{op.official_number&&<p>Número: {op.official_number}</p>}{op.protocol&&<p>Protocolo: {op.protocol}</p>}{op.access_key&&<p className="break-all">Chave: {op.access_key}</p>}{canValidate&&<label className="mt-2 flex gap-2"><input type="checkbox" checked={prepareConfirm} disabled={busy} onChange={e=>setPrepareConfirm(e.target.checked)}/>Autorizo validar o mesmo rascunho, sem transmitir.</label>}{(canIssue||op.state==="queued")&&<label className="mt-2 flex gap-2"><input type="checkbox" checked={issueConfirm} disabled={busy} onChange={e=>setIssueConfirm(e.target.checked)}/>Confirmo que a operação é real, não foi faturada e autorizo a transmissão em produção de {money(draft.total)}.</label>}{pending&&<p className="text-muted-foreground">Aguarde a confirmação do mesmo documento. Não repita a emissão.</p>}</Section>}
 {recovery&&op?.state==="create_uncertain"&&<Section title="Recuperar rascunho"><p className="text-xs text-muted-foreground">Não crie uma nova nota se a criação anterior foi inconclusiva.</p>{recovery.candidates.length?<><AdminSelect ariaLabel="Rascunho encontrado" value={candidate} onValueChange={v=>{setCandidate(v);setRecoverConfirm(false);}} options={[{value:"",label:"Selecione"},...recovery.candidates.map(c=>({value:c.id,label:c.id+" · "+c.series}))]}/><label className="flex gap-2"><input type="checkbox" checked={recoverConfirm} onChange={e=>setRecoverConfirm(e.target.checked)}/>Confirmo vincular somente o rascunho selecionado.</label></>:<p>Nenhum candidato confirmado. Confira no Fiscontrole.</p>}</Section>}
 </>}
 <Section title="Valor total"><p className="text-lg font-bold text-emerald-700 dark:text-emerald-400">{draft?money(draft.total):Number.isFinite(total)?money(total):"—"}</p></Section>
 {busy&&<p role="status" className="text-muted-foreground">{phase||"Consultando Fiscontrole"}…</p>}{error&&<p role="alert" className="text-destructive">{error}</p>}
 </div></FiscalEmissionWizard>;
}
export function StandaloneDrafts({organizationId}:{organizationId:string}){
 const qc=useQueryClient();const [selected,setSelected]=useState<StandaloneDraft|null>(null);
 const q=useQuery({queryKey:["fiscal-workspace",organizationId,"avulsa-list"],queryFn:()=>fiscalWorkspaceCall<StandaloneDraft[]>("avulsa_list",organizationId),retry:false,refetchOnWindowFocus:true,refetchInterval:60000});
 return <section className="space-y-3"><h2 className="text-sm font-semibold">Emissões avulsas</h2>{q.isPending?<p className="text-center text-sm text-muted-foreground">Consultando emissões…</p>:q.isError?<p role="alert" className="text-destructive text-sm">{q.error.message}</p>:<AdminCard square>{!q.data.length?<p className="py-6 text-center text-sm text-muted-foreground">Nenhuma emissão avulsa.</p>:<div className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs"><thead className="bg-muted/45 text-muted-foreground"><tr>{["Modelo","Tomador","Valor","Status","Data","Ações"].map(h=><th key={h} className="px-4 py-3">{h}</th>)}</tr></thead><tbody className="divide-y divide-border">{q.data.map(d=><tr key={d.id} className="cursor-pointer hover:bg-muted/25" onClick={()=>setSelected(d)}><td className="px-4 py-3">{modelLabel(d.model)}</td><td className="px-4 py-3 font-medium">{d.commercial.customer.name}</td><td className="px-4 py-3">{money(d.total)}</td><td className="px-4 py-3"><span className="rounded-full bg-muted px-2 py-1 text-xs">{labels[d.operation?.state||""]||"A preparar"}</span></td><td className="px-4 py-3">{new Date(d.createdAt).toLocaleDateString("pt-BR")}</td><td className="px-4 py-3"><AdminIconButton ariaLabel="Consultar emissão avulsa" onClick={e=>{e.stopPropagation();setSelected(d);}}><Eye size={16}/></AdminIconButton></td></tr>)}</tbody></table></div>}</AdminCard>}{selected&&<StandaloneFiscalWizard key={selected.id} organizationId={organizationId} initial={selected} onClose={()=>{setSelected(null);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}</section>;
}
