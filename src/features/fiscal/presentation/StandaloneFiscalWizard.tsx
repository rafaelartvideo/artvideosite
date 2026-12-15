import {FiscalServiceRecoveryDialog,type FiscalServiceRecoveryPreview} from "./FiscalServiceRecoveryDialog";
import {FiscalReviewDetails,FiscalConfirmToggle} from "./FiscalReviewDetails";
import {FiscalAdditionalInformation} from "./FiscalAdditionalInformation";
import {useEffect,useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Plus,Trash2,Eye,FilePenLine,Search} from "lucide-react";
import {AdminButton,AdminCard,AdminIconButton,Section} from "@/shared/ui/admin/AdminLayout";
import {FInput,FCurrencyInput,FDecimalInput,AdminSelect,AdminFieldLabel} from "@/shared/ui/admin/AdminFormControls";
import {useAuth} from "@/lib/auth";
import {QuickCustomerModal} from "@/features/orders/presentation/QuickCustomerModal";
import {NumberStepper} from "@/features/orders/presentation/OrderCommercialControls";
import {searchOrderCustomers,getOrderCustomerById} from "@/features/orders/infrastructure/orders-customer.repository";
import {fetchAddressByZipCode,formatZipCode} from "@/lib/address";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
import {NfeEventPanel} from "./NfeEventPanel";
import {FiscalEmissionWizard,fiscalEmissionStep} from "./FiscalEmissionWizard";

const fiscalUfPrefixes:Record<string,string>={RO:"11",AC:"12",AM:"13",RR:"14",PA:"15",AP:"16",TO:"17",MA:"21",PI:"22",CE:"23",RN:"24",PB:"25",PE:"26",AL:"27",SE:"28",BA:"29",MG:"31",ES:"32",RJ:"33",SP:"35",PR:"41",SC:"42",RS:"43",MS:"50",MT:"51",GO:"52",DF:"53"};
const validFiscalCity=(uf:string,code:string)=>!!fiscalUfPrefixes[uf]&&/^\d{7}$/.test(code)&&code.startsWith(fiscalUfPrefixes[uf]);
type Model="55"|"NFSE";
type Profile={id:string|number;version:string|number;model:string;catalogCode:string|null;label:string;description?:string};
type Options={profiles:Profile[];models:Record<Model,{ready:boolean;series:string[]}>;preferences?:Partial<Record<Model,{profile:{id:string|number;version:string|number}|null;series:string|null;reviewRequired:boolean}>>};
type Item={description:string;catalog_code:string;quantity:string;unit_price:string;discount:string;discountMode?:"amount"|"percentage";profileKey?:string};
type Payment={type:string;amount:string};
const paymentTypes=[{value:"01",label:"Dinheiro"},{value:"03",label:"Cartão de crédito"},{value:"04",label:"Cartão de débito"},{value:"15",label:"Boleto"},{value:"17",label:"PIX"},{value:"90",label:"Sem pagamento"}];
type Customer={name:string;tax_id:string;address:{street:string;number:string;district:string;city:string;uf:string;municipality:string;postal_code:string}};
type Commercial={additional_information?:string;customer:Customer;items:Item[];competence?:string;payments?:Payment[];item_profiles?:Record<string,{id:string|number;version:string|number}>};
type Operation={id:string;state:string;canConsolidateServices?:boolean;fiscalDescription?:string|null;fiscalAdditionalInformation?:string;remote_revision?:number;official_number?:string|null;protocol?:string|null;access_key?:string|null;error_code?:string|null;issue_enabled?:boolean;cancel_state?:string|null;cancelOptions?:{code:string;label:string;restriction?:string;municipal?:boolean;requiresOperationNotCompleted?:boolean}[];diagnostic?:{validationMessage?:string;providerCode?:string|null;retryAllowed?:boolean;retryUnsent?:boolean}};
export type StandaloneDraft={id:string;model:Model;commercial:Commercial;profileId:string|number;profileVersion:string|number;series:string;total:number;createdAt:string;localRevision?:number;discardedAt?:string|null;operation:Operation|null};
type EditPreview={fingerprint:string;revision:number};
type Preview={payload:{model:string;series:string;commercial:Commercial};profileLabel:string;profileVersion:string|number;fingerprint:string};
type Recovery={recognized:boolean;truncated:boolean;candidates:{id:string;state:string;series:string;createdAt:string}[]};
const money=(n:number)=>(n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const cents=(v:string)=>/^\d{1,9}(?:[.,]\d{1,2})?$/.test(v)?Math.round(Number(v.replace(",","."))*100):NaN;
// The API expects a monetary discount per line. Percentages are converted
// to integer cents from quantity times unit price, rounded half up.
const discountCents=(item:Item)=>{
 const raw=cents(item.discount||"0");
 if(item.discountMode!=="percentage")return raw;
 const gross=cents(item.unit_price)*Number(item.quantity);
 if(!Number.isSafeInteger(gross)||!Number.isSafeInteger(raw)||raw<0||raw>10000)return NaN;
 return Number((BigInt(gross)*BigInt(raw)+5000n)/10000n);
};
const labels:Record<string,string>={deleting:"Excluindo rascunho",delete_uncertain:"Exclusão inconclusiva",deleted:"Rascunho excluído",editing:"Salvando alteração",edit_uncertain:"Edição inconclusiva",draft:"Rascunho",validated:"Validada",authorized:"Emitida",cancelled:"Cancelada",rejected:"Rejeitada",validation_unknown:"Validação inconclusiva",validation_rejected:"Validação rejeitada",create_uncertain:"Criação inconclusiva",creating:"Criando rascunho",validating:"Validando",issuing:"Transmitindo",queued:"Na fila",processing:"Processando",awaiting_confirmation:"Aguardando autorização",issue_uncertain:"Emissão inconclusiva"};
const blankItem=():Item=>({description:"",catalog_code:"",quantity:"1",unit_price:"",discount:"0.00"});
const blankCustomer:Customer={name:"",tax_id:"",address:{street:"",number:"",district:"",city:"",uf:"SE",municipality:"",postal_code:""}};
const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const keyOf=(p:Profile)=>JSON.stringify([p.id,p.version]);
const modelLabel=(m:Model)=>m==="55"?"Nota de produto":"Nota de serviço";
export function StandaloneFiscalWizard({organizationId,initial,initialAction="view",onClose}:{organizationId:string;initial?:StandaloneDraft;initialAction?:"view"|"edit"|"discard";onClose:()=>void}){
 const qc=useQueryClient();const {hasPermission,activeOrganizationId}=useAuth();
 const [quickCustomerOpen,setQuickCustomerOpen]=useState(false);
 const [draft,setDraft]=useState<StandaloneDraft|null>(initial??null);
 const [op,setOp]=useState<Operation|null>(initial?.operation??null);
 const [batchDrafts,setBatchDrafts]=useState<StandaloneDraft[]>([]);
 const [serviceRecovery,setServiceRecovery]=useState<FiscalServiceRecoveryPreview|null>(null);
 const batchRequest=useRef<{signature:string;ids:string[]}|null>(null);
 const [editingLocal,setEditingLocal]=useState(initialAction==="edit"&&!!initial&&!initial.operation&&!initial.discardedAt&&hasPermission("fiscal.drafts.edit"));
 const formOpen=!draft||editingLocal;
 const canEditLocal=!!draft&&!op&&!draft.discardedAt&&hasPermission("fiscal.drafts.edit");
 const canDiscardLocal=!!draft&&!op&&!draft.discardedAt&&hasPermission("fiscal.drafts.discard");
 const [model,setModel]=useState<Model>(initial?.model??"55");
 const [customer,setCustomer]=useState<Customer>(initial?.commercial.customer??blankCustomer);
 const [customerSearch,setCustomerSearch]=useState("");const [customerTerm,setCustomerTerm]=useState("");const [customerId,setCustomerId]=useState("");const [addressId,setAddressId]=useState("");const [cepLoading,setCepLoading]=useState(false);const [cepError,setCepError]=useState("");const cepRequest=useRef(0);
 const canSearch=hasPermission("customers.view")&&hasPermission("customers.addresses.view");
 const canCreateCustomer=canSearch&&hasPermission("customers.create")&&activeOrganizationId===organizationId;
 useEffect(()=>{const timer=window.setTimeout(()=>setCustomerTerm(customerSearch.trim()),300);return()=>window.clearTimeout(timer);},[customerSearch]);
 const customerQuery=useQuery({queryKey:["fiscal-avulsa-customers",organizationId,customerTerm],enabled:formOpen&&canSearch&&!customerId&&customerTerm===customerSearch.trim()&&customerTerm.length>=2,retry:false,queryFn:async({signal})=>{const {data,error}=await searchOrderCustomers(organizationId,customerTerm,signal);if(error)throw Error("Não foi possível buscar clientes.");return data??[];}});
 const customerSearching=!customerId&&customerSearch.trim().length>=2&&(customerTerm!==customerSearch.trim()||customerQuery.isFetching);
 const customerDetail=useQuery({queryKey:["fiscal-avulsa-customer",organizationId,customerId],enabled:formOpen&&canSearch&&!!customerId,retry:false,queryFn:async({signal})=>{const {data,error}=await getOrderCustomerById(organizationId,customerId,signal);if(error||!data)throw Error("Não foi possível consultar o cadastro.");return data;}});
 type SavedAddress={id?:string;is_default?:boolean;zip_code?:string|null;street?:string|null;number?:string|null;neighborhood?:string|null;city?:string|null;state?:string|null};
 const savedAddresses=(Array.isArray(customerDetail.data?.addresses)?customerDetail.data.addresses:[]) as SavedAddress[];
 const applyAddress=(a:SavedAddress)=>{cepRequest.current++;setCepLoading(false);setCepError("");setAddressId(a.id??"");setCustomer(c=>({...c,address:{street:a.street??"",number:a.number??"",district:a.neighborhood??"",city:a.city??"",uf:(a.state??"").toUpperCase(),postal_code:formatZipCode(a.zip_code??""),municipality:""}}));};
 useEffect(()=>{
   const data=customerDetail.data;if(!data||!customerId||data.id!==customerId)return;
   cepRequest.current++;setCepLoading(false);setCepError("");
   setCustomer({name:(data.customer_type==="PJ"?data.legal_name||data.full_name||data.trade_name:data.full_name)||"",tax_id:String(data.customer_type==="PJ"?data.cnpj||data.document||"":data.document||""),address:{...blankCustomer.address,uf:"",municipality:""}});
   const addresses=(Array.isArray(data.addresses)?data.addresses:[]) as SavedAddress[];
   const defaults=addresses.filter(a=>a.is_default===true);
   const chosen=defaults.length===1?defaults[0]:addresses.length===1?addresses[0]:null;
   if(chosen)applyAddress(chosen);else setAddressId("");
 },[customerDetail.data,customerId]);
 const cityQuery=useQuery({queryKey:["ibge","fiscal-cities",customer.address.uf],enabled:formOpen&&!!fiscalUfPrefixes[customer.address.uf]&&!!customer.address.city.trim(),retry:false,staleTime:86400000,queryFn:async({signal})=>{const response=await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/estados/"+customer.address.uf+"/municipios",{signal});if(!response.ok)throw Error("Consulta IBGE indisponível.");const rows:unknown=await response.json();if(!Array.isArray(rows))throw Error("Consulta IBGE inválida.");return rows as {id:number;nome:string}[];}});
 useEffect(()=>{if(!formOpen||!fiscalUfPrefixes[customer.address.uf]||customer.address.municipality||!customer.address.city)return;const normalize=(v:string)=>v.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().replace(/\s+/g," ").toLowerCase();const match=cityQuery.data?.filter(c=>normalize(c.nome)===normalize(customer.address.city)&&validFiscalCity(customer.address.uf,String(c.id)));if(match?.length===1)setCustomer(c=>({...c,address:{...c.address,municipality:String(match[0].id)}}));},[cityQuery.data,customer.address.city,customer.address.uf,customer.address.municipality,formOpen]);
 async function lookupCep(value:string){
   const token=++cepRequest.current;setCepError("");
   if(value.replace(/\D/g,"").length!==8){setCepLoading(false);return;}
   setCepLoading(true);
   try{const a=await fetchAddressByZipCode(value);if(token!==cepRequest.current)return;if(!a){setCepError("CEP não encontrado. Confira ou informe o endereço manualmente.");return;}setCustomer(c=>{if(c.address.postal_code.replace(/\D/g,"")!==value.replace(/\D/g,""))return c;return {...c,address:{...c.address,postal_code:a.zip_code,street:a.street||c.address.street,district:a.neighborhood||c.address.district,city:a.city||c.address.city,uf:a.state||c.address.uf,municipality:""}};});}
   catch{if(token===cepRequest.current)setCepError("Não foi possível consultar o CEP. Preencha o endereço manualmente.");}
   finally{if(token===cepRequest.current)setCepLoading(false);}
 }
 const hydrateItems=(d:StandaloneDraft)=>d.commercial.items.map(i=>{const p=d.commercial.item_profiles?.[i.catalog_code];return {...i,catalog_code:i.catalog_code??"",discountMode:"amount" as const,...(p?{profileKey:JSON.stringify([p.id,p.version])}:{})};});
 const [items,setItems]=useState<Item[]>(initial?hydrateItems(initial):[blankItem()]);
 const [additionalInformation,setAdditionalInformation]=useState(initial?.commercial.additional_information??"");const [editInformation,setEditInformation]=useState("");
 const [payments,setPayments]=useState<Payment[]>(initial?.commercial.payments??[{type:"",amount:""}]);
 const [competence,setCompetence]=useState(initial?.commercial.competence??today());
 const [profileChoice,setProfileKey]=useState<string|null>(initial?JSON.stringify([initial.profileId,initial.profileVersion]):null);const [seriesChoice,setSeries]=useState<string|null>(initial?.series??null);
 const [preview,setPreview]=useState<Preview|null>(null);const [prepareConfirm,setPrepareConfirm]=useState(false);const [issueConfirm,setIssueConfirm]=useState(false);
 const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [phase,setPhase]=useState("");
 const [deleteOpen,setDeleteOpen]=useState(initialAction==="discard"&&!!initial&&!initial.discardedAt&&(!initial.operation||initial.operation.state==="draft")&&hasPermission("fiscal.drafts.discard"));const [deleteConfirmed,setDeleteConfirmed]=useState(false);
 const [editDescription,setEditDescription]=useState<string|null>(null);
 const [editCustomer,setEditCustomer]=useState<Customer|null>(null);const [editPreview,setEditPreview]=useState<EditPreview|null>(null);const [editConfirm,setEditConfirm]=useState(false);
 const [cancelOpen,setCancelOpen]=useState(false);const [cancelCode,setCancelCode]=useState("");const [cancelText,setCancelText]=useState("");const [cancelConfirm,setCancelConfirm]=useState(false);
 const [recovery,setRecovery]=useState<Recovery|null>(null);const [candidate,setCandidate]=useState("");const [recoverConfirm,setRecoverConfirm]=useState(false);
 const lock=useRef(false);const requestId=useRef(initial?.id??crypto.randomUUID());
 const options=useQuery({queryKey:["fiscal-workspace",organizationId,"avulsa-options"],queryFn:()=>fiscalWorkspaceCall<Options>("avulsa_options",organizationId),enabled:formOpen,retry:false,staleTime:30000});
 const profiles=(options.data?.profiles??[]).filter(p=>p.model===model);
 const uniqueProfiles=profiles.filter((p,i)=>profiles.findIndex(x=>keyOf(x)===keyOf(p))===i);
 const preferred=options.data?.preferences?.[model];
 const preferredKey=preferred?.profile?JSON.stringify([preferred.profile.id,preferred.profile.version]):"";
 const profileKey=profileChoice??(uniqueProfiles.some(p=>keyOf(p)===preferredKey)?preferredKey:uniqueProfiles.length===1?keyOf(uniqueProfiles[0]):"");
 const available=options.data?.models[model];
 const series=seriesChoice??(available?.ready&&preferred?.series&&available.series.includes(preferred.series)?preferred.series:available?.ready&&available.series.length===1?available.series[0]:"");
 const selected=uniqueProfiles.find(p=>keyOf(p)===profileKey);
 const itemProfile=(i:Item)=>uniqueProfiles.find(p=>keyOf(p)===(i.profileKey||profileKey));
 const profileMap=new Map<string,string>();let profilesConsistent=true;
 for(const i of items){if(!i.catalog_code)continue;const key=i.profileKey||profileKey;if(profileMap.has(i.catalog_code)&&profileMap.get(i.catalog_code)!==key)profilesConsistent=false;profileMap.set(i.catalog_code,key);}
 const paymentTotal=payments.reduce((n,p)=>n+cents(p.amount),0);
 const paymentsReady=payments.length>=1&&payments.length<=10&&payments.every(p=>paymentTypes.some(x=>x.value===p.type)&&Number.isSafeInteger(cents(p.amount)))&&(payments.some(p=>p.type==="90")?payments.length===1&&payments[0].type==="90"&&cents(payments[0].amount)===0:payments.every(p=>cents(p.amount)>0));

 const total=items.reduce((sum,i)=>sum+cents(i.unit_price)*Number(i.quantity)-discountCents(i),0);
 const serviceGroups=Array.from(new Set(items.map(i=>i.profileKey||profileKey))).map(key=>({key,profile:uniqueProfiles.find(p=>keyOf(p)===key),indexes:items.flatMap((i,index)=>(i.profileKey||profileKey)===key?[index]:[]),total:items.filter(i=>(i.profileKey||profileKey)===key).reduce((sum,i)=>sum+cents(i.unit_price)*Number(i.quantity)-discountCents(i),0)}));
 const splitServices=model==="NFSE"&&serviceGroups.length>1;
 const effectiveProfile=model==="NFSE"&&serviceGroups.length===1?serviceGroups[0].profile:selected;
 const batchReady=!splitServices||!draft&&hasPermission("fiscal.drafts.create")&&hasPermission("fiscal.issue.service")&&serviceGroups.every(g=>!!g.profile&&Number.isSafeInteger(g.total)&&g.total>0);
 const fieldsReady=batchReady&&(model==="NFSE"||paymentsReady&&(payments[0].type==="90"||paymentTotal===total)&&profilesConsistent&&(!items[0].profileKey||items[0].profileKey===profileKey) )&&!cepLoading&&!cityQuery.isFetching&&!customerDetail.isFetching&&!!fiscalUfPrefixes[customer.address.uf]&&!!selected&&!!available?.ready&&available.series.includes(series)&&!!customer.name.trim()&&/^(?:\d{11}|\d{14})$/.test(customer.tax_id.replace(/\D/g,""))&&/^[0-9]{8}$/.test(customer.address.postal_code.replace(/\D/g,""))&&validFiscalCity(customer.address.uf,customer.address.municipality)&&[customer.address.street,customer.address.number,customer.address.district,customer.address.city].every(v=>v.trim())&&items.length>0&&items.every(i=>i.description.trim()&&/^[1-9]\d{0,3}$/.test(i.quantity)&&cents(i.unit_price)>0&&discountCents(i)>=0&&discountCents(i)<cents(i.unit_price)*Number(i.quantity)&&(model==="NFSE"?!!itemProfile(i):profiles.some(p=>p.catalogCode===i.catalog_code&&keyOf(p)===(i.profileKey||profileKey))))&&Number.isSafeInteger(total)&&total>0&&(model!=="NFSE"||!!competence);
 const refresh=()=>{void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});};
 async function run(action:string){
   if(lock.current||busy)return;
   if(["create","local_edit"].includes(action)&&!fieldsReady)return;
   if(action==="local_edit"&&(!canEditLocal||!editingLocal))return;
   if(action==="prepare"&&(!draft||!preview||!prepareConfirm))return;
   if(["issue","process"].includes(action)&&(!issueConfirm||!draft))return;
   if(action==="validate"&&!prepareConfirm)return;
   lock.current=true;setBusy(true);setError("");setPhase(({create:"Salvando preparação",preview:"Conferindo dados",prepare:"Preparando e validando",validate:"Validando rascunho",issue:"Transmitindo nota",process:"Processando transmissão",check:"Consultando situação",recovery_list:"Buscando rascunhos",recovery_link:"Vinculando rascunho"} as Record<string,string>)[action]||"Consultando Fiscontrole");
   let saved=draft;
   try{
     if(action==="create"&&batchRequest.current&&!splitServices)throw Error("O lote anterior pode ter sido salvo. Confira as emissões pendentes antes de criar outra nota.");
     if(["create","local_edit"].includes(action)&&selected&&effectiveProfile){
       const item_profiles=Object.fromEntries(items.flatMap(i=>{const p=itemProfile(i);return p&&keyOf(p)!==profileKey?[[i.catalog_code,{id:p.id,version:p.version}]]:[];}));
       const commercial={customer,additional_information:additionalInformation,items:items.map(i=>({description:i.description,catalog_code:i.catalog_code,quantity:i.quantity,unit_price:(cents(i.unit_price)/100).toFixed(2),discount:(discountCents(i)/100).toFixed(2)})),...(model==="NFSE"?{competence}:{payments:payments.map(p=>({...p,amount:(cents(p.amount)/100).toFixed(2)})),item_profiles})};
       if(action==="create"&&splitServices){
         const signature=JSON.stringify({commercial,series,groups:serviceGroups.map(g=>[g.key,g.indexes])});
         if(batchRequest.current&&batchRequest.current.signature!==signature)throw Error("O lote anterior pode ter sido salvo. Confira as emissões pendentes antes de alterar os dados.");
         if(!batchRequest.current)batchRequest.current={signature,ids:serviceGroups.map(()=>crypto.randomUUID())};
         const ids=batchRequest.current.ids;
         const groups=serviceGroups.map((g,i)=>({draftId:ids[i],profileId:g.profile!.id,profileVersion:g.profile!.version,itemIndexes:g.indexes}));
         setPhase("Salvando notas separadas por perfil fiscal");
         const batch=await fiscalWorkspaceCall<StandaloneDraft[]>("avulsa_batch_create",organizationId,{draftId:ids[0],model:"NFSE",series,profileId:selected.id,profileVersion:selected.version,commercial,groups,confirm:true});
         if(batch.length!==groups.length)throw Error("Lote não confirmado. Consulte as emissões pendentes.");
         setBatchDrafts(batch);saved=batch[0];
       }else saved=await fiscalWorkspaceCall<StandaloneDraft>(action==="local_edit"?"avulsa_local_edit":"avulsa_create",organizationId,{draftId:action==="local_edit"?draft!.id:requestId.current,model,series,profileId:effectiveProfile.id,profileVersion:effectiveProfile.version,commercial,confirm:true,...(action==="local_edit"?{expectedVersion:draft!.localRevision}:{} )});
       setDraft(saved);setOp(saved.operation);setEditingLocal(false);setPreview(null);setPrepareConfirm(false);refresh();if(action==="local_edit")return;
     }
     if(!saved)return;
     const args={draftId:saved.id};
     if(action==="create"||action==="preview"){
       if(!saved.operation&&!op){setPhase("Conferindo dados fiscais");setPreview(await fiscalWorkspaceCall<Preview>("avulsa_preview",organizationId,args));}
     }else if(action==="recovery_list"){setRecovery(await fiscalWorkspaceCall<Recovery>("avulsa_recovery_list",organizationId,args));setCandidate("");setRecoverConfirm(false);}
     else {
       const next=await fiscalWorkspaceCall<Operation>("avulsa_"+action,organizationId,{...args,...(action==="prepare"?{requestKey:preview?.fingerprint,confirm:true}:["validate","issue","process","reconcile","retry_unsent"].includes(action)?{confirm:true}:action==="recovery_link"?{remoteId:candidate,confirm:recoverConfirm}:{})});
       let currentOperation=next;
       // A validation/detail response does not include the authoritative repair
       // capability. Never infer it from the original (pre-grouping) source.
       if(saved.model==="NFSE"&&["draft","validation_rejected","validated"].includes(next.state)&&next.canConsolidateServices===undefined){
         try{
           const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,args);
           setDraft(current);
           if(current.operation)currentOperation={...next,...current.operation,diagnostic:next.diagnostic};
         }catch{/* Keep the result; no repair action is offered without a confirmed capability. */}
       }
       setOp(currentOperation);setBatchDrafts(prev=>prev.map(d=>d.id===saved!.id?{...d,operation:currentOperation}:d));setPreview(null);refresh();
     }
   }catch(e){
     setError(e instanceof Error?e.message:"Resultado inconclusivo. Consulte o rascunho antes de repetir.");
     if(saved&&action!=="preview"){
       try{const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:saved.id});setDraft(current);setOp(current.operation);if(current.operation)setPreview(null);refresh();}catch{/* mantenha o ID local e não repita a criação remota */}
     }
   }finally{lock.current=false;setBusy(false);setPhase("");setPrepareConfirm(false);setIssueConfirm(false);}
 }

 async function openBatchDraft(id:string){
   if(busy||lock.current||id===draft?.id)return;
   lock.current=true;setBusy(true);setError("");setPhase("Consultando rascunho");
   try{const next=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:id});setDraft(next);setOp(next.operation);setBatchDrafts(prev=>prev.map(d=>d.id===id?next:d));setPreview(null);setPrepareConfirm(false);setIssueConfirm(false);setEditingLocal(false);setDeleteOpen(false);setEditCustomer(null);setEditPreview(null);setEditConfirm(false);setCancelOpen(false);setCancelConfirm(false);setCancelCode("");setCancelText("");setRecovery(null);setCandidate("");setRecoverConfirm(false);poll.current=0;}
   catch(e){setError(e instanceof Error?e.message:"Não foi possível consultar o rascunho.");}
   finally{lock.current=false;setBusy(false);setPhase("");}
 }
 const pending=!!op&&["queued","issuing","processing","awaiting_confirmation","issue_uncertain"].includes(op.state);
 const poll=useRef(0);
 useEffect(()=>{if(!pending||busy||poll.current>=6)return;const timer=window.setTimeout(()=>{poll.current++;void run("check");},15000);return()=>window.clearTimeout(timer);},[pending,busy,op]);
 async function deleteRemote(){
   if(!draft||!deleteConfirmed||busy||lock.current||!hasPermission("fiscal.drafts.discard"))return;
   if(!op){if(!canDiscardLocal||!Number.isSafeInteger(draft.localRevision))return;lock.current=true;setBusy(true);setError("");try{await fiscalWorkspaceCall("avulsa_local_discard",organizationId,{draftId:draft.id,expectedVersion:draft.localRevision,confirm:true});refresh();onClose();}catch(e){setError(e instanceof Error?e.message:"Não foi possível descartar.");}finally{lock.current=false;setBusy(false);setDeleteConfirmed(false);}return;}
   if(op.state!=="draft"||!Number.isSafeInteger(op.remote_revision))return;
   lock.current=true;setBusy(true);setError("");setPhase("Excluindo rascunho remoto");
   try{const next=await fiscalWorkspaceCall<Operation>("avulsa_delete",organizationId,{draftId:draft.id,expectedVersion:op.remote_revision,confirm:true});setOp(next);setDeleteOpen(false);refresh();}
   catch(e){setError(e instanceof Error?e.message:"Exclusão não confirmada. Consulte antes de repetir.");try{const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:draft.id});setDraft(current);setOp(current.operation);setDeleteOpen(false);refresh();}catch{/* preserve identity */}}
   finally{lock.current=false;setBusy(false);setPhase("");setDeleteConfirmed(false);}
 }
 async function editRemote(save:boolean){
   if(!draft||op?.state!=="draft"||!editCustomer||lock.current||busy||save&&(!editPreview||!editConfirm))return;
   lock.current=true;setBusy(true);setError("");setPhase(save?"Salvando rascunho no Fiscontrole":"Conferindo revisão do rascunho");
   try{
     if(!save){setEditPreview(await fiscalWorkspaceCall<EditPreview>("avulsa_edit_preview",organizationId,{draftId:draft.id,commercial:{customer:editCustomer,additional_information:editInformation}}));setEditConfirm(false);}
     else{await fiscalWorkspaceCall("avulsa_edit_save",organizationId,{draftId:draft.id,commercial:{customer:editCustomer,additional_information:editInformation},confirm:true,requestKey:editPreview?.fingerprint,expectedVersion:editPreview?.revision});const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:draft.id});setDraft(current);setOp(current.operation);setEditCustomer(null);setEditPreview(null);setEditConfirm(false);refresh();}
   }catch(e){setError(e instanceof Error?e.message:"Edição não confirmada. Consulte o mesmo documento.");if(save){try{const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:draft.id});setDraft(current);setOp(current.operation);setEditCustomer(null);setEditPreview(null);refresh();}catch{/* preserve remote identity */}}}
   finally{lock.current=false;setBusy(false);setPhase("");}
 }
 async function repairDescription(save:boolean){
   if(!draft||draft.model!=="NFSE"||!op||!["draft","validation_rejected"].includes(op.state)||!op.fiscalDescription||editDescription===null||!editDescription.trim()||!hasPermission("fiscal.drafts.edit")||busy||lock.current||save&&(!editPreview||!editConfirm))return;
   lock.current=true;setBusy(true);setError("");setPhase(save?"Salvando descrição fiscal":"Conferindo descrição fiscal");
   const args={draftId:draft.id,repairDescription:true,commercial:{description:editDescription,additional_information:editInformation}};
   try{
     if(!save){setEditPreview(await fiscalWorkspaceCall<EditPreview>("avulsa_edit_preview",organizationId,args));setEditConfirm(false);}
     else{await fiscalWorkspaceCall("avulsa_edit_save",organizationId,{...args,confirm:true,requestKey:editPreview?.fingerprint,expectedVersion:editPreview?.revision});const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:draft.id});setDraft(current);setOp(current.operation);setEditDescription(null);setEditPreview(null);setEditConfirm(false);refresh();}
   }catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar a revisão da descrição. Consulte o mesmo documento.");if(save){try{const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:draft.id});setDraft(current);setOp(current.operation);setEditDescription(null);setEditPreview(null);setEditConfirm(false);refresh();}catch{/* preserve remote identity */}}}
   finally{lock.current=false;setBusy(false);setPhase("");setPrepareConfirm(false);}
 }
 async function recoverServices(confirmed?:FiscalServiceRecoveryPreview){
   if(!draft||draft.model!=="NFSE"||!op||!["draft","validation_rejected"].includes(op.state)||op.canConsolidateServices!==true||busy||lock.current||!hasPermission("fiscal.drafts.edit"))return;
   lock.current=true;setBusy(true);setError("");setPhase("Conferindo rascunho rejeitado");
   try{
     const args={draftId:draft.id,consolidateServices:true};
     if(!confirmed){setServiceRecovery(await fiscalWorkspaceCall<FiscalServiceRecoveryPreview>("avulsa_edit_preview",organizationId,args));return;}
     setServiceRecovery(null);
     const check=confirmed;
     setPhase("Corrigindo rascunho");
     await fiscalWorkspaceCall("avulsa_edit_save",organizationId,{...args,confirm:true,requestKey:check.fingerprint,expectedVersion:check.revision});
     const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:draft.id});setDraft(current);setOp(current.operation);refresh();
   }catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar a correção. Consulte o documento antes de repetir.");try{const current=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:draft.id});setDraft(current);setOp(current.operation);refresh();}catch{/* keep identity */}}
   finally{lock.current=false;setBusy(false);setPhase("");setPrepareConfirm(false);}
 }
 async function cancelService(action:"status"|"send"|"process"){
   if(!draft||busy||lock.current||!hasPermission("fiscal.homologation.events")||(action!=="status"&&!cancelConfirm))return;
   lock.current=true;setBusy(true);setError("");setCancelOpen(true);
   try{setOp(await fiscalWorkspaceCall<Operation>("avulsa_cancel_"+action,organizationId,{draftId:draft.id,...(action==="status"?{}:{confirm:true,attest:true,municipalRequirementsConfirmed:op?.cancelOptions?.find(r=>r.code===cancelCode)?.municipal===true&&cancelConfirm,operationNotCompleted:op?.cancelOptions?.find(r=>r.code===cancelCode)?.requiresOperationNotCompleted!==false&&cancelConfirm,reasonCode:cancelCode,eventText:cancelText})}));refresh();}
   catch(e){setError(e instanceof Error?e.message:"Cancelamento não confirmado. Consulte o evento existente.");}
   finally{lock.current=false;setBusy(false);setCancelConfirm(false);}
 }
 async function download(kind:"pdf"|"authorized"){
   if(!draft||lock.current||busy)return;lock.current=true;setBusy(true);setError("");
   try{const file=await fiscalWorkspaceCall<{contentBase64:string;mime:string;filename:string}>("avulsa_download",organizationId,{draftId:draft.id,kind});const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.contentBase64),c=>c.charCodeAt(0))],{type:file.mime}));const a=document.createElement("a");a.href=url;a.download=file.filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
   catch(e){setError(e instanceof Error?e.message:"Arquivo indisponível.");}finally{lock.current=false;setBusy(false);}
 }
 const changeItem=(index:number,patch:Partial<Item>)=>setItems(prev=>prev.map((item,i)=>i===index?{...item,...patch}:item));
 const changeAddress=(name:keyof Customer["address"],value:string)=>{if(name==="postal_code"){const formatted=formatZipCode(value);setCustomer(c=>({...c,address:{...c.address,postal_code:formatted,municipality:""}}));void lookupCep(formatted);return;}cepRequest.current++;setCepLoading(false);setCustomer(c=>({...c,address:{...c.address,[name]:value,...(name==="city"||name==="uf"?{municipality:""}:{})}}));};
 const changeModel=(value:string)=>{setModel(value as Model);setProfileKey(null);setSeries(null);setItems([blankItem()]);};
 const canIssue=op?.state==="validated"&&(model==="55"||op.issue_enabled===true)&&hasPermission("fiscal.homologation.issue")&&hasPermission(model==="55"?"fiscal.issue.product":"fiscal.issue.service");
 const canValidate=!!op&&(["draft","validation_unknown"].includes(op.state)||(model==="NFSE"&&op.state==="validation_rejected"&&op.diagnostic?.retryAllowed===true));
 const startLocalEdit=()=>{if(!draft||!canEditLocal)return;setModel(draft.model);setCustomer(draft.commercial.customer);setCustomerId("");setCustomerSearch("");setAddressId("");setItems(hydrateItems(draft));setPayments(draft.commercial.payments??[{type:"",amount:""}]);setCompetence(draft.commercial.competence??today());setAdditionalInformation(draft.commercial.additional_information??"");setProfileKey(JSON.stringify([draft.profileId,draft.profileVersion]));setSeries(draft.series);setPreview(null);setPrepareConfirm(false);setEditingLocal(true);};
 const step=editingLocal?0:draft?.discardedAt?3:op&&["deleted","delete_uncertain","deleting"].includes(op.state)?3:draft?fiscalEmissionStep(op?.state,true):0;
 return <><FiscalEmissionWizard step={step} title={"Emissão avulsa · "+modelLabel(model)} description="Produção · Sem vínculo com OS ou venda" busy={busy} phase={phase||"Processando solicitação"} onClose={onClose} footer={<div className="w-full space-y-3">
 <div className="flex items-center justify-between gap-3"><span className="text-xs font-semibold text-muted-foreground">Valor total</span><strong className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{draft&&!editingLocal?money(draft.total):Number.isFinite(total)?money(total):"—"}</strong></div>
 <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex flex-wrap items-center gap-2">
 <AdminButton variant="secondary" disabled={busy} onClick={onClose}>{draft?"Fechar":"Cancelar"}</AdminButton>
 {op&&!["create_uncertain","deleting","delete_uncertain","deleted"].includes(op.state)&&!deleteOpen&&!editCustomer&&editDescription===null&&!editingLocal&&<AdminButton variant="tertiary" disabled={busy} onClick={()=>void run("check")}><Search size={16}/> Consultar</AdminButton>}
 </div><div className="flex min-w-0 flex-[1_1_360px] flex-wrap items-center justify-end gap-2">
 {editDescription!==null?<><AdminButton variant="secondary" disabled={busy} onClick={()=>{setEditDescription(null);setEditPreview(null);setEditConfirm(false);}}>Voltar</AdminButton>{editPreview?<AdminButton disabled={busy||!editConfirm} onClick={()=>void repairDescription(true)}>Salvar descrição</AdminButton>:<AdminButton disabled={busy||!editDescription.trim()||editDescription.length>500} onClick={()=>void repairDescription(false)}>Conferir alteração</AdminButton>}</>:<>
 {!draft&&<AdminButton disabled={busy||!fieldsReady} onClick={()=>void run("create")}>Conferir dados</AdminButton>}
 {draft&&!op&&!draft.discardedAt&&!editingLocal&&!deleteOpen&&!preview&&<AdminButton disabled={busy} onClick={()=>void run("preview")}>Conferir dados</AdminButton>}
 {draft&&!op&&!draft.discardedAt&&!editingLocal&&!deleteOpen&&preview&&<AdminButton disabled={busy||!prepareConfirm} onClick={()=>void run("prepare")}>Preparar e validar</AdminButton>}
 {canEditLocal&&!editingLocal&&!deleteOpen&&<AdminButton variant="tertiary" disabled={busy} onClick={startLocalEdit}><FilePenLine size={16}/> Editar</AdminButton>}
 {canDiscardLocal&&!editingLocal&&!deleteOpen&&<AdminButton variant="quaternary" disabled={busy} onClick={()=>{setDeleteOpen(true);setDeleteConfirmed(false);setPrepareConfirm(false);}}><Trash2 size={16}/> Excluir</AdminButton>}
 {editingLocal&&<><AdminButton variant="secondary" disabled={busy} onClick={()=>{setEditingLocal(false);setModel(draft!.model);}}>Cancelar edição</AdminButton><AdminButton disabled={busy||!fieldsReady} onClick={()=>void run("local_edit")}>Salvar rascunho</AdminButton></>}
 {op?.state==="draft"&&hasPermission("fiscal.drafts.discard")&&!editCustomer&&!deleteOpen&&<AdminButton variant="quaternary" disabled={busy} onClick={()=>{setDeleteOpen(true);setDeleteConfirmed(false);setPrepareConfirm(false);}}><Trash2 size={16}/> Excluir</AdminButton>}
 {deleteOpen&&(canDiscardLocal||op?.state==="draft")&&<><AdminButton variant="secondary" disabled={busy} onClick={()=>{setDeleteOpen(false);setDeleteConfirmed(false);}}>Voltar</AdminButton><AdminButton variant="quaternary" disabled={busy||!deleteConfirmed} onClick={()=>void deleteRemote()}><Trash2 size={16}/>{op?"Confirmar exclusão":"Confirmar descarte"}</AdminButton></>}
 {op?.state==="draft"&&hasPermission("fiscal.drafts.edit")&&!editCustomer&&!deleteOpen&&<AdminButton variant="tertiary" disabled={busy} onClick={()=>{setEditCustomer(draft?.commercial.customer??null);setEditInformation(draft?.commercial.additional_information??"");setEditPreview(null);setEditConfirm(false);}}><FilePenLine size={16}/> Editar</AdminButton>}
 {editCustomer&&<><AdminButton variant="secondary" disabled={busy} onClick={()=>{setEditCustomer(null);setEditPreview(null);setEditConfirm(false);}}>Anterior</AdminButton>{editPreview?<AdminButton disabled={busy||!editConfirm} onClick={()=>void editRemote(true)}>Salvar rascunho</AdminButton>:<AdminButton disabled={busy} onClick={()=>void editRemote(false)}>Conferir alteração</AdminButton>}</>}
 {draft?.model==="NFSE"&&op&&["draft","validation_rejected"].includes(op.state)&&op.canConsolidateServices===true&&hasPermission("fiscal.drafts.edit")&&!editCustomer&&!deleteOpen&&<AdminButton disabled={busy} onClick={()=>void recoverServices()}>Corrigir serviços</AdminButton>}
 {draft?.model==="NFSE"&&op&&["draft","validation_rejected"].includes(op.state)&&op.fiscalDescription&&hasPermission("fiscal.drafts.edit")&&!editCustomer&&!deleteOpen&&<AdminButton variant="tertiary" disabled={busy} onClick={()=>{setEditDescription(op.fiscalDescription!);setEditInformation(op.fiscalAdditionalInformation??draft.commercial.additional_information??"");setEditPreview(null);setEditConfirm(false);setPrepareConfirm(false);setError("");}}><FilePenLine size={16}/> Corrigir descrição</AdminButton>}
 {!editCustomer&&!deleteOpen&&canValidate&&<AdminButton disabled={busy||!prepareConfirm} onClick={()=>void run("validate")}>{op?.state==="validation_rejected"?"Revalidar nota":"Validar nota"}</AdminButton>}
 {canIssue&&<AdminButton disabled={busy||!issueConfirm} onClick={()=>void run("issue")}>Emitir {modelLabel(model)}</AdminButton>}
 {op?.state==="queued"&&<AdminButton disabled={busy||!issueConfirm} onClick={()=>void run("process")}>Processar envio</AdminButton>}
 {model==="NFSE"&&op?.diagnostic?.retryUnsent===true&&["issue_uncertain","awaiting_confirmation"].includes(op.state)&&hasPermission("fiscal.recovery.manage")&&hasPermission("fiscal.issue.service")&&!editCustomer&&!deleteOpen&&<AdminButton variant="secondary" disabled={busy} onClick={()=>{if(window.confirm("O provedor confirmou que a tentativa anterior não foi transmitida. Autoriza retomar a emissão do MESMO documento em produção, sem gerar outra nota?"))void run("retry_unsent");}}>Retomar emissão</AdminButton>}
 {model==="NFSE"&&op&&["issue_uncertain","awaiting_confirmation"].includes(op.state)&&hasPermission("fiscal.recovery.manage")&&hasPermission("fiscal.issue.service")&&!deleteOpen&&!editCustomer&&<AdminButton variant="secondary" disabled={busy} onClick={()=>{if(window.confirm("Consultar o RPS original na prefeitura? Esta ação não cria nem reenvia uma nota."))void run("reconcile");}}>Reconciliar RPS</AdminButton>}
 {draft?.model==="NFSE"&&op?.state==="authorized"&&hasPermission("fiscal.homologation.events")&&hasPermission("fiscal.events.cancel")&&<AdminButton variant="secondary" disabled={busy} onClick={()=>void cancelService("status")}>{op.cancel_state?"Consultar cancelamento":"Cancelar nota de serviço"}</AdminButton>}
 {cancelOpen&&op?.state==="authorized"&&op.cancelOptions?.length&&!op.cancel_state?<AdminButton disabled={busy||!cancelConfirm||!cancelCode||new TextEncoder().encode(cancelText.trim()).length<15||new TextEncoder().encode(cancelText.trim()).length>255} onClick={()=>void cancelService("send")}>Solicitar cancelamento</AdminButton>:null}
 {cancelOpen&&op?.cancel_state==="queued"&&<AdminButton disabled={busy||!cancelConfirm} onClick={()=>void cancelService("process")}>Transmitir cancelamento</AdminButton>}
 {op?.state==="create_uncertain"&&<AdminButton variant="secondary" disabled={busy} onClick={()=>void run("recovery_list")}>Buscar rascunho</AdminButton>}
 {candidate&&recovery&&<AdminButton disabled={busy||!recoverConfirm} onClick={()=>void run("recovery_link")}>Conferir e vincular</AdminButton>}
 {op?.state==="authorized"&&hasPermission("fiscal.documents.download")&&<><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("pdf")}>Baixar PDF</AdminButton><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("authorized")}>Baixar XML</AdminButton></>}
 </>}
 </div></div></div>}>
 <div className="space-y-4 text-sm">
 {batchDrafts.length>1&&<Section title={"Notas do lote ("+batchDrafts.length+")"}><p className="mb-2 text-xs text-muted-foreground">Rascunhos locais salvos. Confira, valide e autorize cada nota separadamente.</p>{batchDrafts.map((d,i)=><button key={d.id} type="button" disabled={busy||editingLocal||!!editCustomer||editDescription!==null||deleteOpen} onClick={()=>void openBatchDraft(d.id)} className={"mb-1 flex w-full items-center justify-between rounded-md border p-2 text-left "+(draft?.id===d.id?"border-primary":"border-border")}><span>Nota {i+1} · {draft?.id===d.id?"Em conferência":labels[d.operation?.state??"draft"]}</span><strong>{money(d.total)}</strong></button>)}</Section>}
 {formOpen&&<>
 <Section title="Documento fiscal"><div className="grid gap-3 sm:grid-cols-3">
 <div><AdminFieldLabel label="Modelo"/><AdminSelect ariaLabel="Modelo fiscal" value={model} onValueChange={changeModel} options={[{value:"55",label:"Nota de produto"},{value:"NFSE",label:"Nota de serviço"}]}/></div>
 <div><AdminFieldLabel label="Perfil fiscal"/><AdminSelect ariaLabel="Perfil fiscal" loading={options.isFetching} value={profileKey} options={[{value:"",label:"Selecione"},...uniqueProfiles.map(p=>({value:keyOf(p),label:p.label+" · v"+p.version}))]} onValueChange={v=>{setProfileKey(v);if(model==="55")setItems([blankItem()]);}}/></div>
 <div><AdminFieldLabel label="Série"/><AdminSelect ariaLabel="Série fiscal" loading={options.isFetching} value={series} options={[{value:"",label:"Selecione"},...(available?.series??[]).map(v=>({value:v,label:v}))]} onValueChange={setSeries}/></div></div>
 {options.isError&&<p role="alert" className="text-destructive">{options.error.message}</p>}{available&&!available.ready&&<p className="mt-2 text-destructive">Modelo ainda não confirmado para emissão em produção.</p>}
 {model==="NFSE"&&<div className="mt-3"><FInput label="Competência" type="date" value={competence} onChange={e=>setCompetence(e.target.value)}/></div>}
 </Section>
 <Section title="Tomador / destinatário">
 {canSearch&&<div className="mb-3 space-y-2">
 <div className="flex items-end gap-2"><div className="min-w-0 flex-1"><FInput label="Buscar cliente cadastrado" placeholder="Nome, CPF, CNPJ ou telefone" value={customerId?customer.name||customerSearch:customerSearch} disabled={!!customerId} loading={customerSearching||customerDetail.isFetching} onChange={e=>setCustomerSearch(e.target.value)}/></div>{canCreateCustomer&&!customerId&&<AdminIconButton className="!h-[42px] !w-[42px] shrink-0" variant="tertiary" ariaLabel="Cadastrar tomador / destinatário" title="Cadastrar novo cliente" disabled={busy} onClick={()=>setQuickCustomerOpen(true)}><Plus size={19}/></AdminIconButton>}{customerId&&<AdminButton variant="secondary" className="shrink-0" onClick={()=>{cepRequest.current++;setCepLoading(false);setCustomerId("");setCustomerSearch("");setCustomerTerm("");setAddressId("");setCustomer(blankCustomer);}}>Alterar</AdminButton>}</div>
 {!customerId&&!customerSearching&&customerTerm===customerSearch.trim()&&customerTerm.length>=2&&(customerQuery.isError?<p role="alert" className="text-xs text-destructive">{customerQuery.error.message}</p>:customerQuery.data?.length===0?<p className="text-xs text-muted-foreground">Nenhum cliente encontrado. Cadastre ou preencha os dados manualmente.</p>:customerQuery.data?.map(c=><button key={c.id} type="button" className="block w-full rounded-md border border-border p-2 text-left hover:bg-muted" onClick={()=>setCustomerId(c.id)}>{c.legal_name||c.full_name||c.trade_name}<span className="ml-2 text-xs text-muted-foreground">{c.cnpj||c.document}</span></button>))}

 {customerDetail.isError&&<p role="alert" className="text-xs text-destructive">{customerDetail.error.message}</p>}
 {customerId&&savedAddresses.length>1&&<div><AdminFieldLabel label="Endereço cadastrado"/><AdminSelect ariaLabel="Endereço cadastrado" value={addressId} options={[{value:"",label:"Selecione o endereço"},...savedAddresses.filter(a=>a.id).map(a=>({value:a.id!,label:[a.street,a.number,a.city,a.state].filter(Boolean).join(" · ")}))]} onValueChange={v=>{const a=savedAddresses.find(a=>a.id===v);if(a)applyAddress(a);else{setAddressId("");setCustomer(c=>({...c,address:{...blankCustomer.address,uf:"",municipality:""}}));}}}/></div>}
 </div>}
 <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3"><FInput label="Nome ou razão social" value={customer.name} onChange={e=>setCustomer(c=>({...c,name:e.target.value}))}/><FInput label="CPF/CNPJ" value={customer.tax_id} inputMode="numeric" onChange={e=>setCustomer(c=>({...c,tax_id:e.target.value.replace(/\D/g,"").slice(0,14)}))}/>
 {([["postal_code","CEP"],["street","Logradouro"],["number","Número"],["district","Bairro"],["city","Cidade"],["municipality","Código IBGE"]] as const).map(([key,label])=><FInput key={key} label={label} value={customer.address[key]} loading={key==="postal_code"?cepLoading:key==="municipality"?cityQuery.isFetching:false} onChange={e=>changeAddress(key,e.target.value)}/>)}
 <FInput label="UF" value={customer.address.uf} onChange={e=>changeAddress("uf",e.target.value.toUpperCase().slice(0,2))}/></div>{cepError&&<p role="alert" className="text-xs text-destructive">{cepError}</p>}{customer.address.uf&&!fiscalUfPrefixes[customer.address.uf]&&<p className="text-xs text-destructive">Informe uma UF brasileira válida.</p>}<p className="mt-2 text-xs text-muted-foreground">{model==="55"?"Nota de produto: confirme o perfil adequado à UF de destino. O contrato atual aceita destinatário não contribuinte de ICMS.":"A emissão depende da cobertura da prefeitura do prestador."}</p></Section>
 <Section title={model==="55"?"Produtos":"Serviços"} contentClassName="space-y-3">
 {items.map((item,index)=><div key={index} className="space-y-2 rounded-lg border border-border p-3">
 <div className="flex items-center justify-between gap-2"><span className="font-medium">{model==="NFSE"?"Serviço":"Produto"} {index+1}</span><div className="flex shrink-0 items-center gap-2">{items.length>1&&<AdminIconButton variant="quaternary" ariaLabel={model==="NFSE"?"Remover serviço":"Remover produto"} disabled={busy} onClick={()=>setItems(prev=>prev.length>1?prev.filter((_,i)=>i!==index):prev)}><Trash2 size={15}/></AdminIconButton>}{index===items.length-1&&<AdminIconButton variant="tertiary" ariaLabel={model==="NFSE"?"Adicionar serviço":"Adicionar produto"} title={model==="NFSE"?"Adicionar serviço":"Adicionar produto"} disabled={busy||items.length>=10} onClick={()=>setItems(prev=>prev.length<10?[...prev,blankItem()]:prev)}><Plus size={17}/></AdminIconButton>}</div></div>
 {model==="NFSE"&&!draft&&uniqueProfiles.length>1&&<div><AdminFieldLabel label="Perfil fiscal do serviço"/><AdminSelect ariaLabel={"Perfil fiscal do serviço "+(index+1)} value={item.profileKey||profileKey} options={[{value:"",label:"Selecione"},...uniqueProfiles.map(p=>({value:keyOf(p),label:p.label+" · v"+p.version}))]} onValueChange={v=>changeItem(index,{profileKey:v})}/></div>}
 {model==="55"&&<div className="grid gap-2 sm:grid-cols-2"><div><AdminFieldLabel label="Perfil do item"/><AdminSelect ariaLabel={"Perfil do item "+(index+1)} value={item.profileKey||profileKey} disabled={index===0} options={[{value:"",label:"Selecione"},...uniqueProfiles.map(p=>({value:keyOf(p),label:p.label+" · v"+p.version}))]} onValueChange={v=>changeItem(index,{profileKey:v,catalog_code:"",description:""})}/></div><div><AdminFieldLabel label="Produto do perfil fiscal"/><AdminSelect ariaLabel={"Produto "+(index+1)} value={item.catalog_code} options={[{value:"",label:"Selecione"},...profiles.filter(p=>keyOf(p)===(item.profileKey||profileKey)&&p.catalogCode).map(p=>({value:String(p.catalogCode),label:[p.catalogCode,p.description].filter(Boolean).join(" · ")}))]} onValueChange={v=>{const p=profiles.find(p=>p.catalogCode===v&&keyOf(p)===(item.profileKey||profileKey));changeItem(index,{catalog_code:v,description:p?.description||""});}}/></div></div>}
 <FInput label="Descrição" value={item.description} onChange={e=>changeItem(index,{description:e.target.value})}/>
 <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><NumberStepper label="Quantidade" value={item.quantity} min={1} max={9999} step={1} integer onChange={v=>changeItem(index,{quantity:v})}/><FCurrencyInput label="Valor unitário" value={item.unit_price} onChange={e=>changeItem(index,{unit_price:e.target.value})}/><div><AdminFieldLabel label="Tipo de desconto"/><AdminSelect ariaLabel="Tipo de desconto" className="h-[42px]" value={item.discountMode??"amount"} options={[{value:"amount",label:"Valor (R$)"},{value:"percentage",label:"Porcentagem (%)"}]} onValueChange={v=>changeItem(index,{discountMode:v==="percentage"?"percentage":"amount",discount:"0.00"})}/></div>{item.discountMode==="percentage"?<FDecimalInput label="Desconto (%)" value={item.discount} onChange={e=>changeItem(index,{discount:e.target.value})}/>:<FCurrencyInput label="Desconto" value={item.discount} onChange={e=>changeItem(index,{discount:e.target.value})}/>}</div>
 <div className="flex justify-end gap-3 text-xs"><span className="text-muted-foreground">Desconto do item: {Number.isFinite(discountCents(item))?money(discountCents(item)):"—"}</span><strong className="text-emerald-700 dark:text-emerald-400">Total: {Number.isFinite(cents(item.unit_price)*Number(item.quantity)-discountCents(item))?money(cents(item.unit_price)*Number(item.quantity)-discountCents(item)):"—"}</strong></div>
 </div>)}
 {splitServices&&<div className="space-y-1 border-t border-border pt-3"><p className="font-medium">Serão preparadas {serviceGroups.length} notas de serviço</p>{serviceGroups.map(g=><div key={g.key} className="flex justify-between gap-2 text-xs"><span>{g.profile?.label??"Perfil não selecionado"}</span><strong>{Number.isFinite(g.total)?money(g.total):"—"}</strong></div>)}<p className="text-xs text-muted-foreground">Serviços do mesmo perfil serão agrupados. Tomador, competência e informações complementares serão copiados para cada nota. Nenhuma nota será transmitida automaticamente.</p></div>}
 </Section>
 <Section title="Informações complementares"><FiscalAdditionalInformation organizationId={organizationId} profileId={selected?.id} model={model} value={additionalInformation} disabled={busy} onChange={setAdditionalInformation} showLabel={false}/></Section>
 {model==="55"&&<Section title="Pagamento" contentClassName="space-y-3">{payments.map((p,index)=><div key={index} className="flex items-end gap-2"><div className="flex-1"><AdminFieldLabel label="Forma de pagamento"/><AdminSelect ariaLabel={"Pagamento "+(index+1)} value={p.type} options={[{value:"",label:"Selecione"},...paymentTypes.filter(x=>x.value!=="90"||payments.length===1)]} onValueChange={v=>setPayments(prev=>prev.map((x,i)=>i===index?{type:v,amount:v==="90"?"0.00":x.amount}:x))}/></div><div className="w-32"><FCurrencyInput label="Valor" value={p.amount} disabled={p.type==="90"} onChange={e=>setPayments(prev=>prev.map((x,i)=>i===index?{...x,amount:e.target.value}:x))}/></div>{payments.length>1&&<AdminIconButton variant="quaternary" ariaLabel="Remover pagamento" onClick={()=>setPayments(prev=>prev.filter((_,i)=>i!==index))}><Trash2 size={15}/></AdminIconButton>}</div>)}<div className="flex flex-wrap items-center justify-between gap-2"><AdminButton size="sm" variant="secondary" disabled={payments.length>=10||payments.some(p=>p.type==="90")} onClick={()=>setPayments(prev=>[...prev,{type:"",amount:""}])}><Plus size={15}/> Adicionar pagamento</AdminButton>{payments.length===1&&payments[0].type!=="90"&&<AdminButton size="sm" variant="secondary" disabled={!Number.isFinite(total)||total<=0} onClick={()=>setPayments(prev=>[{...prev[0],amount:(total/100).toFixed(2)}])}>Usar valor total</AdminButton>}</div>{payments[0].type!=="90"&&<p className={paymentTotal===total?"text-emerald-600":"text-destructive"}>Total dos pagamentos: {Number.isFinite(paymentTotal)?money(paymentTotal):"—"} · Valor da nota: {Number.isFinite(total)?money(total):"—"}</p>}{!profilesConsistent&&<p className="text-destructive">O mesmo código de produto deve usar o mesmo perfil em toda a nota.</p>}<p className="text-xs text-muted-foreground">A forma de pagamento é informativa e não gera cobrança. Perfis diferentes dependem da validação de compatibilidade pelo Fiscontrole.</p></Section>}
 </>}
 {draft&&editCustomer&&<><Section title="Editar rascunho" contentClassName="space-y-3"><p className="text-xs text-muted-foreground">Destinatário e informações complementares. Itens, valores, pagamentos, série e perfis permanecem inalterados. A gravação exige revisão do rascunho remoto.</p><div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3"><FInput label="Nome ou razão social" value={editCustomer.name} disabled={busy} onChange={e=>{setEditCustomer(c=>c?{...c,name:e.target.value}:c);setEditPreview(null);setEditConfirm(false);}}/><FInput label="CPF/CNPJ" value={editCustomer.tax_id} disabled={busy} onChange={e=>{setEditCustomer(c=>c?{...c,tax_id:e.target.value}:c);setEditPreview(null);setEditConfirm(false);}}/>{([["postal_code","CEP"],["street","Logradouro"],["number","Número"],["district","Bairro"],["city","Cidade"],["uf","UF"],["municipality","Código IBGE"]] as const).map(([key,label])=><FInput key={key} label={label} value={editCustomer.address[key]} disabled={busy} onChange={e=>{setEditCustomer(c=>c?{...c,address:{...c.address,[key]:e.target.value}}:c);setEditPreview(null);setEditConfirm(false);}}/>)}</div></Section><Section title="Informações complementares"><FiscalAdditionalInformation model={model} value={editInformation} disabled={busy} onChange={v=>{setEditInformation(v);setEditPreview(null);setEditConfirm(false);}} showLabel={false}/>{editPreview&&<label className="flex items-start gap-2"><input type="checkbox" checked={editConfirm} onChange={e=>setEditConfirm(e.target.checked)} disabled={busy}/>Confirmo os dados alterados na revisão {editPreview.revision}, sem transmitir a nota.</label>}</Section></>}
 {draft&&deleteOpen&&(canDiscardLocal||op?.state==="draft")&&<Section title={op?"Excluir rascunho":"Descartar rascunho"}><p>{op?"Somente o rascunho remoto não numerado e não transmitido será excluído.":"Este rascunho local será retirado das emissões pendentes. Nenhuma nota foi transmitida."} O histórico permanecerá no CRM.</p><label className="mt-3 flex items-start gap-2"><input type="checkbox" checked={deleteConfirmed} disabled={busy} onChange={e=>setDeleteConfirmed(e.target.checked)}/>{op?"Confirmo a exclusão definitiva deste rascunho no Fiscontrole.":"Confirmo o descarte do rascunho local."}</label></Section>}
 {draft&&editDescription!==null&&<><Section title="Discriminação dos serviços" contentClassName="space-y-3"><p className="text-xs text-muted-foreground">Corrija apenas os textos do mesmo rascunho fiscal. Tomador, impostos, valores, série e identificação serão preservados.</p><div className="rounded-md border border-border p-3"><p className="text-xs text-muted-foreground">Descrição fiscal atual</p><p className="whitespace-pre-wrap">{op?.fiscalDescription}</p></div><label className="block space-y-1"><span>Nova descrição</span><textarea className="w-full rounded-md border border-border bg-background p-3 text-sm" rows={5} maxLength={500} value={editDescription} disabled={busy} onChange={e=>{setEditDescription(e.target.value);setEditPreview(null);setEditConfirm(false);}}/></label><AdminButton variant="secondary" disabled={busy} onClick={()=>{const proposed=draft.commercial.items.map(item=>(Number(item.quantity)>1?item.quantity+" x ":"")+item.description).join("; ");if(proposed.length>500){setError("A descrição dos serviços excede 500 caracteres. Ajuste o texto manualmente.");return;}setEditDescription(proposed);setEditPreview(null);setEditConfirm(false);}}>Usar descrição original dos serviços</AdminButton></Section><Section title="Informações complementares"><FiscalAdditionalInformation model={model} value={editInformation} disabled={busy} onChange={v=>{setEditInformation(v);setEditPreview(null);setEditConfirm(false);}} showLabel={false}/>{editPreview&&<label className="flex items-start gap-2"><input type="checkbox" checked={editConfirm} onChange={e=>setEditConfirm(e.target.checked)} disabled={busy}/>Confirmo que a descrição representa os serviços prestados e autorizo salvar o rascunho, sem transmitir a nota.</label>}</Section></>}
 {draft&&!editingLocal&&!editCustomer&&editDescription===null&&!deleteOpen&&<>{draft.discardedAt&&<Section title="Situação"><p>Rascunho descartado.</p></Section>}<FiscalReviewDetails commercial={{...draft.commercial,additional_information:op?.fiscalAdditionalInformation??draft.commercial.additional_information}} series={draft.series} profileLabel={preview?.profileLabel} profileVersion={draft.profileVersion} fiscalDescription={draft.model==="NFSE"?op?.fiscalDescription:undefined}/>
 {draft.commercial.payments&&<Section title="Pagamentos">{draft.commercial.payments.map((p,i)=><p key={i}>{paymentTypes.find(x=>x.value===p.type)?.label||p.type} · {money(cents(p.amount))}</p>)}</Section>}{draft.commercial.item_profiles&&Object.keys(draft.commercial.item_profiles).length>0&&<Section title="Perfis adicionais">{Object.entries(draft.commercial.item_profiles).map(([code,p])=><p key={code}>{code} · {p.id} · v{p.version}</p>)}</Section>}
 {preview&&!op&&<Section title="Conferência">{draft?.model==="NFSE"&&draft.commercial.items.length>1&&<p className="text-xs text-muted-foreground">Os serviços deste perfil serão discriminados em um único item fiscal, com o mesmo valor total. Será preparada uma nota de serviço.</p>}<p>Perfil confirmado: {preview.profileLabel} · versão {preview.profileVersion}</p><FiscalConfirmToggle checked={prepareConfirm} disabled={busy} onChange={setPrepareConfirm} label="Confirmar dados fiscais" description="Conferi os dados e confirmo que a operação ainda não foi faturada. Autorizo preparar e validar, sem transmitir."/></Section>}
 {op&&<Section title="Situação"><p className="font-semibold">{labels[op.state]||op.state}</p>{["deleting","delete_uncertain"].includes(op.state)?<p className="text-destructive">Não repita a exclusão nem emita outra nota até conferir a situação no Fiscontrole. A operação permanece bloqueada para conciliação.</p>:op.error_code&&<p className="text-destructive">Confira o documento existente antes de repetir a operação.</p>}{op.diagnostic?.validationMessage&&<p className="text-destructive">{op.diagnostic.validationMessage}</p>}{op.diagnostic?.providerCode&&<p className="text-destructive">{op.diagnostic.providerCode==="aracaju_mapping"?"O Fiscontrole encontrou divergência no mapeamento municipal de Aracaju. Confira o campo indicado no retorno da validação.":"Código da rejeição: "+op.diagnostic.providerCode}</p>}{draft.model==="NFSE"&&op.state==="validation_rejected"&&<p className="text-muted-foreground">{op.diagnostic?.retryAllowed===true?"O mesmo rascunho foi conferido e não possui emissão registrada. Após corrigir a configuração fiscal, autorize a revalidação, sem transmitir outra nota.":"Consulte a situação para verificar se o mesmo rascunho pode ser revalidado com segurança."}</p>}{draft.model==="NFSE"&&op.state==="validation_rejected"&&op.canConsolidateServices===false&&<p className="text-muted-foreground">Não há outro agrupamento de serviços disponível neste rascunho fiscal. Consulte o motivo da rejeição antes de tentar corrigir ou emitir novamente.</p>}{op.official_number&&<p>Número: {op.official_number}</p>}{op.protocol&&<p>Protocolo: {op.protocol}</p>}{op.access_key&&<p className="break-all">Chave: {op.access_key}</p>}{canValidate&&<FiscalConfirmToggle checked={prepareConfirm} disabled={busy} onChange={setPrepareConfirm} label="Autorizar validação" description="Validar o mesmo rascunho, sem transmitir."/>}{(canIssue||op.state==="queued")&&<FiscalConfirmToggle checked={issueConfirm} disabled={busy} onChange={setIssueConfirm} label="Autorizar emissão em produção" description={"Confirmo que a operação é real, não foi faturada e autorizo transmitir "+money(draft.total)+"."}/>}{pending&&<p className="text-muted-foreground">Aguarde a confirmação do mesmo documento. Não repita a emissão.</p>}</Section>}
 {draft.model==="55"&&op&&["authorized","cancelled"].includes(op.state)&&hasPermission("fiscal.homologation.events")&&<NfeEventPanel organizationId={organizationId} operationId={op.id} draftId={draft.id} sourceType="standalone"/>}
 {draft.model==="NFSE"&&cancelOpen&&op&&<Section title="Cancelamento da nota de serviço">{op.cancel_state?<><p>Situação do cancelamento: {op.cancel_state}</p>{op.cancel_state==="queued"&&<label className="flex gap-2"><input type="checkbox" checked={cancelConfirm} disabled={busy} onChange={e=>setCancelConfirm(e.target.checked)}/>Confirmo a transmissão do evento existente.</label>}</>:op.cancelOptions?.length?<div className="space-y-2"><AdminSelect ariaLabel="Motivo do cancelamento" value={cancelCode} options={[{value:"",label:"Selecione o motivo"},...op.cancelOptions.map(x=>({value:x.code,label:x.label}))]} onValueChange={v=>{setCancelCode(v);setCancelConfirm(false);}}/><label className="block">Justificativa<textarea maxLength={255} className="mt-1 w-full rounded-md border border-border bg-background p-2" value={cancelText} onChange={e=>{setCancelText(e.target.value);setCancelConfirm(false);}}/></label><label className="flex gap-2"><input type="checkbox" checked={cancelConfirm} disabled={busy} onChange={e=>setCancelConfirm(e.target.checked)}/>{op.cancelOptions.find(r=>r.code===cancelCode)?.municipal?"Confirmo os requisitos e documentos municipais"+(op.cancelOptions.find(r=>r.code===cancelCode)?.requiresOperationNotCompleted?" e que o serviço não foi prestado":"")+". Autorizo solicitar o cancelamento.":"Confirmo que a operação não foi realizada e autorizo solicitar o cancelamento."}</label></div>:<p>Nenhum motivo de cancelamento confirmado pelo provedor.</p>}</Section>}
 {recovery&&op?.state==="create_uncertain"&&<Section title="Recuperar rascunho"><p className="text-xs text-muted-foreground">Não crie uma nova nota se a criação anterior foi inconclusiva.</p>{recovery.candidates.length?<><AdminSelect ariaLabel="Rascunho encontrado" value={candidate} onValueChange={v=>{setCandidate(v);setRecoverConfirm(false);}} options={[{value:"",label:"Selecione"},...recovery.candidates.map(c=>({value:c.id,label:c.id+" · "+c.series}))]}/><label className="flex gap-2"><input type="checkbox" checked={recoverConfirm} onChange={e=>setRecoverConfirm(e.target.checked)}/>Confirmo vincular somente o rascunho selecionado.</label></>:<p>Nenhum candidato confirmado. Confira no Fiscontrole.</p>}</Section>}
 </>}
{error&&<p role="alert" className="text-destructive">{error}</p>}
 </div></FiscalEmissionWizard>{serviceRecovery&&draft&&<FiscalServiceRecoveryDialog total={money(draft.total)} onClose={()=>setServiceRecovery(null)} onConfirm={()=>void recoverServices(serviceRecovery)}/>}{quickCustomerOpen&&canCreateCustomer&&formOpen&&<QuickCustomerModal description="Cadastre o cliente para a emissão fiscal." onClose={()=>setQuickCustomerOpen(false)} onSaved={c=>{if(c?.id){setCustomerId(c.id);setCustomerSearch(c.legal_name||c.full_name||c.trade_name||"");setQuickCustomerOpen(false);void qc.invalidateQueries({queryKey:["fiscal-avulsa-customers",organizationId]});}}}/>}</>;
}
export function StandaloneDrafts({organizationId}:{organizationId:string}){
 const qc=useQueryClient();const [selected,setSelected]=useState<StandaloneDraft|null>(null);
 const q=useQuery({queryKey:["fiscal-workspace",organizationId,"avulsa-list"],queryFn:()=>fiscalWorkspaceCall<StandaloneDraft[]>("avulsa_list",organizationId),retry:false,refetchOnWindowFocus:true,refetchInterval:60000});
 return <section className="space-y-3"><h2 className="text-sm font-semibold">Emissões avulsas</h2>{q.isPending?<p className="text-center text-sm text-muted-foreground">Consultando emissões…</p>:q.isError?<p role="alert" className="text-destructive text-sm">{q.error.message}</p>:<AdminCard square>{!q.data.length?<p className="py-6 text-center text-sm text-muted-foreground">Nenhuma emissão avulsa.</p>:<div className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs"><thead className="bg-muted/45 text-muted-foreground"><tr>{["Modelo","Tomador","Valor","Status","Data","Ações"].map(h=><th key={h} className="px-4 py-3">{h}</th>)}</tr></thead><tbody className="divide-y divide-border">{q.data.map(d=><tr key={d.id} className="cursor-pointer hover:bg-muted/25" onClick={()=>setSelected(d)}><td className="px-4 py-3">{modelLabel(d.model)}</td><td className="px-4 py-3 font-medium">{d.commercial.customer.name}</td><td className="px-4 py-3">{money(d.total)}</td><td className="px-4 py-3"><span className="rounded-full bg-muted px-2 py-1 text-xs">{labels[d.operation?.state||""]||"A preparar"}</span></td><td className="px-4 py-3">{new Date(d.createdAt).toLocaleDateString("pt-BR")}</td><td className="px-4 py-3"><AdminIconButton ariaLabel="Consultar emissão avulsa" onClick={e=>{e.stopPropagation();setSelected(d);}}><Eye size={16}/></AdminIconButton></td></tr>)}</tbody></table></div>}</AdminCard>}{selected&&<StandaloneFiscalWizard key={selected.id} organizationId={organizationId} initial={selected} onClose={()=>{setSelected(null);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}</section>;
}
