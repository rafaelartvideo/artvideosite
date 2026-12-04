import {useRef,useState} from "react";
import {Eye,CheckCircle2,HelpCircle,XCircle,History,MoreVertical} from "lucide-react";
import {AdminDialog,AdminButton,Section} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect,AdminFieldLabel,INPUT} from "@/shared/ui/admin/AdminFormControls";
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuLabel,DropdownMenuSeparator,DropdownMenuTrigger} from "@/shared/ui/primitives/dropdown-menu";
import {STATUS_TONE_CLASSES,type StatusTone} from "@/shared/domain/status-tone";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";

export const manifestationOptions=[
 {value:210210,label:"Marcar como ciente",registered:"Ciência da emissão",description:"Declaro que tomei conhecimento da NF-e. Não confirmo a compra.",icon:Eye,tone:"progress"},
 {value:210200,label:"Confirmar operação",registered:"Operação confirmada",description:"Declaro que a operação ocorreu conforme a nota fiscal.",icon:CheckCircle2,tone:"success"},
 {value:210220,label:"Desconhecer operação",registered:"Operação desconhecida",description:"Declaro que não reconheço a operação descrita na NF-e.",icon:HelpCircle,tone:"warning"},
 {value:210240,label:"Operação não realizada",registered:"Operação não realizada",description:"Declaro que a operação não ocorreu. Informe uma justificativa.",icon:XCircle,tone:"danger"},
] as const;
export type ManifestationKind=typeof manifestationOptions[number]["value"];
export type ManifestationRecord={id:string;manifestation:number;state:string;provider_http?:number|null;protocol?:string|null;created_at:string;updated_at:string;source?:string};
export type ManifestationTarget={id:string;number:string;issuer:string;key:string;history:ManifestationRecord[]|null};
const stateLabels:Record<string,string>={sending:"Envio em andamento",submitted_unverified:"Enviada, aguardando confirmação",uncertain:"Envio inconclusivo",captured_unverified:"Evento capturado, a conferir",authorized:"Registrada na SEFAZ"};
const eventName=(code:number)=>manifestationOptions.find(x=>x.value===code)?.registered??"Manifestação";
const eventTone=(code:number):StatusTone=>manifestationOptions.find(x=>x.value===code)?.tone??"neutral";
export function canManifestKind(history:ManifestationRecord[]|null,kind:ManifestationKind){
 return history!==null&&!history.some(r=>r.manifestation===kind||r.manifestation!==210210||r.state!=="authorized");
}
export function ManifestationBadge({history}:{history:ManifestationRecord[]|null|undefined}){
 const list=history??null;
 const row=list?.find(x=>x.manifestation!==210210)??list?.[0];
 let label="Sem registro",tone:StatusTone="neutral";
 if(list===null){label="A consultar";tone="review";}
 else if(row){label=row.state==="authorized"?(row.manifestation===210210?"Ciente":eventName(row.manifestation)):stateLabels[row.state]??"A conferir";tone=row.state==="authorized"?eventTone(row.manifestation):row.state==="sending"?"progress":row.state==="submitted_unverified"?"pending":row.state==="uncertain"||row.state==="captured_unverified"?"review":"waiting";}
 return <span className={"inline-flex w-fit max-w-full items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold "+STATUS_TONE_CLASSES[tone].badge}>{label}</span>;
}
export function ManifestationMenu({target,configured,onOpen}:{target:ManifestationTarget;configured:boolean;onOpen:(kind:ManifestationKind|null)=>void}){
 return <DropdownMenu modal={false}><DropdownMenuTrigger asChild><button type="button" aria-label="Manifestação do destinatário" title="Manifestação do destinatário" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"><MoreVertical size={16}/></button></DropdownMenuTrigger><DropdownMenuContent align="end" sideOffset={6} collisionPadding={12} className="z-[300] min-w-[240px]">{!configured&&<DropdownMenuLabel className="max-w-[240px] whitespace-normal text-xs text-muted-foreground">Envio indisponível: configure as credenciais de serviço da Fiscontrole na administração.</DropdownMenuLabel>}
 {manifestationOptions.map(opt=><DropdownMenuItem key={opt.value} disabled={!configured||!canManifestKind(target.history,opt.value)} onSelect={()=>onOpen(opt.value)}><opt.icon size={15} className={STATUS_TONE_CLASSES[opt.tone].text}/>{opt.label}</DropdownMenuItem>)}
 <DropdownMenuSeparator/><DropdownMenuItem onSelect={()=>onOpen(null)}><History size={15} className={STATUS_TONE_CLASSES.neutral.text}/>Histórico de manifestações</DropdownMenuItem></DropdownMenuContent></DropdownMenu>;
}
type Status={configured:boolean;history:ManifestationRecord[]};
type Preview=Status&{recipientVerified:boolean;canSend:boolean;manifestation:number;fiscalKey:string};
type Result={id:string;message:string;state?:string};
export function FiscalManifestationDialog({organizationId,targets,initialKind,configured,onClose,onChanged}:{organizationId:string;targets:ManifestationTarget[];initialKind:ManifestationKind|null;configured:boolean;onClose:()=>void;onChanged:()=>void}){
 const lock=useRef(false);
 const [kind,setKind]=useState<ManifestationKind|null>(initialKind),[justification,setJustification]=useState(""),[confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[prepared,setPrepared]=useState(false),[finished,setFinished]=useState(false);
 const [enabled,setEnabled]=useState(configured),[results,setResults]=useState<Result[]>([]);
 const [histories,setHistories]=useState<Record<string,ManifestationRecord[]|null>>(()=>Object.fromEntries(targets.map(t=>[t.id,t.history])));
 const option=manifestationOptions.find(x=>x.value===kind);
 const reason=justification.trim();
 const validReason=kind!==210240||(reason.length>=15&&reason.length<=255&&!/[\p{Cc}\p{Cf}]/u.test(reason));
 const canPrepare=!!kind&&enabled&&validReason&&!busy&&!finished&&targets.length>0&&targets.length<=10;
 function reset(){setPrepared(false);setConfirmed(false);setError("");setResults([]);}
 async function refresh(){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setPrepared(false);setConfirmed(false);
  try{
   for(const target of targets){
    const st=await fiscalWorkspaceCall<Status>("manifestation_status",organizationId,{documentId:target.id});
    setEnabled(st.configured);setHistories(h=>({...h,[target.id]:st.history}));
   }
   onChanged();
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível consultar as manifestações.");}
  finally{setBusy(false);lock.current=false;}
 }
 async function prepare(){
  if(!canPrepare||!kind||lock.current)return;lock.current=true;setBusy(true);setError("");setPrepared(false);setConfirmed(false);setResults([]);
  try{
   for(const target of targets){
    const preview=await fiscalWorkspaceCall<Preview>("manifestation_preview",organizationId,{documentId:target.id,reasonCode:kind,eventText:kind===210240?reason:""});
    setEnabled(preview.configured);setHistories(h=>({...h,[target.id]:preview.history}));
    if(!preview.configured||!preview.recipientVerified||!preview.canSend||preview.fiscalKey!==target.key||preview.manifestation!==kind)throw Error("A NF-e "+target.number+" não está liberada para esta manifestação. Confira o histórico.");
   }
   setPrepared(true);
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível conferir o destinatário.");}
  finally{setBusy(false);lock.current=false;}
 }
 async function send(){
  if(!kind||!prepared||!confirmed||!validReason||!enabled||lock.current||finished)return;
  lock.current=true;setBusy(true);setConfirmed(false);setError("");setPrepared(false);setResults([]);setFinished(true);
  let stopped=false;
  try{
   for(const target of targets){
    if(stopped){setResults(r=>[...r,{id:target.id,message:"Não enviada nesta execução"}]);continue;}
    try{
     const result=await fiscalWorkspaceCall<ManifestationRecord>("manifestation_send",organizationId,{documentId:target.id,reasonCode:kind,eventText:kind===210240?reason:"",confirm:true,attest:true});
     setHistories(h=>({...h,[target.id]:[result,...(h[target.id]??[])]}));
     setResults(r=>[...r,{id:target.id,message:stateLabels[result.state]??"Resultado a conferir",state:result.state}]);
     if(result.state!=="submitted_unverified"&&result.state!=="authorized")stopped=true;
    }catch(e){setResults(r=>[...r,{id:target.id,message:e instanceof Error?e.message:"Resultado inconclusivo. Consulte o histórico antes de repetir."}]);stopped=true;}
   }
  }finally{onChanged();setBusy(false);lock.current=false;}
 }
 return <AdminDialog open title={targets.length===1?"Manifestação do destinatário":"Manifestar notas em lote"} description={targets.length===1?"NF-e nº "+targets[0].number:targets.length+" NF-e selecionadas"} className="max-w-2xl" minimizable={false} closable={!busy} onClose={busy?()=>{}:onClose} footer={<div className="flex w-full flex-wrap justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Fechar</AdminButton>{!finished&&kind!==null&&(prepared?<AdminButton disabled={busy||!confirmed||!enabled} loading={busy} onClick={()=>void send()}>Enviar manifestação{targets.length>1?" em lote":""}</AdminButton>:<AdminButton disabled={!canPrepare} loading={busy} onClick={()=>void prepare()}>Conferir destinatário</AdminButton>)}</div>}>
 <div className="space-y-4 text-sm">
 {!enabled&&<p className="rounded-md border border-border bg-muted/40 p-3 text-muted-foreground">O envio está indisponível: configure o domínio de integração e a senha de serviço da Fiscontrole na seção Manifestação do destinatário, em Administração &gt; Integrações. A consulta do histórico permanece disponível.</p>}
 <Section title="Documentos selecionados"><div className="divide-y divide-border">{targets.map(t=><div className="flex flex-wrap items-center justify-between gap-2 py-2" key={t.id}><div className="min-w-0"><strong>NF-e nº {t.number}</strong><p className="break-words text-xs text-muted-foreground">{t.issuer}</p></div><ManifestationBadge history={histories[t.id]}/>{results.find(x=>x.id===t.id)&&<p className="w-full text-xs text-muted-foreground">{results.find(x=>x.id===t.id)?.message}</p>}</div>)}</div></Section>
 {!finished&&(initialKind!==null||targets.length>1)&&<Section title="Manifestação"><div className="space-y-3"><AdminFieldLabel label="Tipo de manifestação" required/><AdminSelect ariaLabel="Tipo de manifestação" disabled={busy} value={kind===null?"":String(kind)} options={[{value:"",label:"Selecione"},...manifestationOptions.map(o=>({value:String(o.value),label:o.label}))]} onValueChange={v=>{setKind((manifestationOptions.find(o=>String(o.value)===v)?.value)??null);setJustification("");reset();}}/>
 {option&&<p className="text-muted-foreground">{option.description}</p>}
 {kind===210240&&<><AdminFieldLabel label="Justificativa" required/><textarea className={INPUT+" min-h-24"} value={justification} maxLength={255} disabled={busy} onChange={e=>{setJustification(e.target.value.replace(/\r?\n/g," "));reset();}}/><p className="text-xs text-muted-foreground">{reason.length}/255 caracteres · mínimo 15{targets.length>1?" · a mesma justificativa será aplicada a todas as notas selecionadas.":""}</p></>}
 {prepared&&<label className="flex items-start gap-2 rounded-md border border-border p-3"><input type="checkbox" className="mt-0.5" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/>Confirmo que a declaração acima é verdadeira para {targets.length===1?"esta nota":"todas as notas selecionadas"} e autorizo a transmissão fiscal.</label>}</div></Section>}
 <Section title="Histórico de manifestações"><div className="space-y-2">{targets.map(t=><div key={t.id}>{targets.length>1&&<p className="mb-1 text-xs font-semibold">NF-e nº {t.number}</p>}{histories[t.id]===null?<p className="text-xs text-muted-foreground">Histórico não consultado.</p>:!histories[t.id]?.length?<p className="text-xs text-muted-foreground">Nenhum evento encontrado no histórico local e nos XMLs sincronizados.</p>:<div className="divide-y divide-border">{histories[t.id]?.map(row=><div key={row.id} className="py-2"><p className="font-medium">{eventName(row.manifestation)} · {stateLabels[row.state]??"A conferir"}</p><p className="text-xs text-muted-foreground">{new Date(row.updated_at).toLocaleString("pt-BR")}{row.protocol?" · Protocolo "+row.protocol:""}</p></div>)}</div>}</div>)}</div><div className="mt-3"><AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void refresh()}>Consultar histórico</AdminButton></div></Section>
 {error&&<p role="alert" className="text-destructive">{error}</p>}
 <p className="text-xs text-muted-foreground">A sincronização não envia manifestações automaticamente. O envio só é considerado registrado quando houver confirmação fiscal verificável. Não repita solicitações inconclusivas.</p>
 </div></AdminDialog>;
}
