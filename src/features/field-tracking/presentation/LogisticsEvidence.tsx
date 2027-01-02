import { Images, Video, Signature } from "lucide-react";
import {useEffect,useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminDialog,AdminIconButton,AdminSectionEmpty} from "@/shared/ui/admin/AdminLayout";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {SignaturePad,type SignaturePadHandle} from "@/features/document-signature-public/presentation/SignaturePad";
import {useCrmStorageRotations,rotatedThumbnailStyle} from "@/shared/application/useCrmImageRotation";
import {OrderImageLightbox,type OrderImage} from "@/features/orders/presentation/OrderImages";
import {listEvidence,evidenceUrl,evidenceUrls,uploadEvidence,prepareEvidencePhoto,prepareEvidenceVideo,isEvidenceVideoPath,isEvidenceVideoFile,prepareSignature,type Evidence} from "../infrastructure/logistics-evidence.repository";
import {jobReference,listLogisticsActorNames,type LogisticsJob} from "../infrastructure/logistics-jobs.repository";
// Evidence only becomes relevant after the physical operation begins.
export const canShowLogisticsEvidence=(job:LogisticsJob)=>Boolean(job.loaded_at||job.arrived_at||job.collected_at||["loaded","arrived","collected","received","delivered"].includes(job.status)||(job.events??[]).some(e=>e.status&&["loaded","arrived","collected","received","delivered"].includes(e.status)));
export const canUploadLogisticsEvidence=(job:LogisticsJob)=>job.status==="arrived"||(job.kind==="delivery"&&job.status==="loaded");
export function EvidenceSignatureAction({job,busy,signing,onClick}:{job:LogisticsJob;busy:boolean;signing:boolean;onClick:()=>void}){
 return canUploadLogisticsEvidence(job)?<AdminIconButton variant="tertiary" ariaLabel={signing?"Cancelar assinatura":"Colher assinatura"} title={signing?"Cancelar assinatura":"Colher assinatura"} disabled={busy} onClick={onClick}><Signature size={17}/></AdminIconButton>:null;
}
export const evidenceTitle=(job:LogisticsJob)=>"Evidências · "+jobReference(job);
const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
export function LogisticsEvidence({org,job,controlledOpen,onOpenChange,embedded=false,onBusyChange,signingOpen,onSigningChange}:{org:string;job:LogisticsJob;controlledOpen?:boolean;onOpenChange?:(v:boolean)=>void;embedded?:boolean;onBusyChange?:(busy:boolean)=>void;signingOpen?:boolean;onSigningChange?:(value:boolean)=>void}){
 const [localOpen,setLocalOpen]=useState(false);const open=canShowLogisticsEvidence(job)&&(embedded||(controlledOpen??localOpen));const setOpen=(v:boolean)=>{if(controlledOpen===undefined)setLocalOpen(v);else onOpenChange?.(v);};const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [success,setSuccess]=useState("");
 useEffect(()=>{onBusyChange?.(busy);return()=>onBusyChange?.(false);},[busy,onBusyChange]);
 useEffect(()=>{if(open){setError("");setSuccess("");}},[open]);
 const [localSigning,setLocalSigning]=useState(false);const signing=signingOpen??localSigning;const setSigning=(value:boolean)=>{if(signingOpen===undefined)setLocalSigning(value);else onSigningChange?.(value);};const [signer,setSigner]=useState("");const [accepted,setAccepted]=useState(false);const [ink,setInk]=useState(false);
 const [preview,setPreview]=useState<OrderImage|null>(null);
 const pad=useRef<SignaturePadHandle>(null);const fileInput=useRef<HTMLInputElement>(null);
 const qc=useQueryClient();
 const q=useQuery({queryKey:["logistics-evidence",org,job.id],queryFn:()=>listEvidence(org,job.id),enabled:open,retry:false,refetchOnWindowFocus:true,refetchOnMount:"always"});
 const rows=q.data?.slice(0,50)??[];
 const thumbs=useQuery({queryKey:["logistics-evidence-urls",org,job.id,rows.map(r=>r.path)],queryFn:()=>evidenceUrls(rows.map(r=>r.path)),enabled:open&&rows.length>0,staleTime:180000,gcTime:300000,retry:false});
 const rotations=useCrmStorageRotations("logistics-evidence",rows.filter(r=>r.kind!=="signature"&&!isEvidenceVideoPath(r.path)).map(r=>r.path));
 const canUpload=canUploadLogisticsEvidence(job);
 const actorIds=Array.from(new Set(rows.map(row=>row.actor_id).filter(Boolean))).sort();
 const actors=useQuery({queryKey:["logistics-actor-names",org,actorIds],queryFn:()=>listLogisticsActorNames(org,actorIds),enabled:open&&actorIds.length>0,retry:false,staleTime:300000});
 useEffect(()=>{if(!signing){setSigner("");setAccepted(false);setInk(false);}},[signing]);
 const statement=(job.kind==="pickup"?"Confirmo a entrega do aparelho ao motorista":"Confirmo o recebimento do aparelho")+" — "+(job.order_number?"OS "+job.order_number:"Pré-OS "+job.id.slice(0,8).toUpperCase())+".";
 const save=async(kind:"photo"|"signature",prepare:()=>Promise<Blob>)=>{if(busy||!canUpload)return;setBusy(true);setError("");setSuccess("");try{await uploadEvidence(org,job.id,kind,await prepare());setSuccess("Evidência registrada.");setSigning(false);setSigner("");setAccepted(false);setInk(false);await qc.invalidateQueries({queryKey:["logistics-evidence",org,job.id]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);if(fileInput.current)fileInput.current.value="";}};
 const view=async(row:Evidence)=>{setError("");try{const video=isEvidenceVideoPath(row.path);setPreview({key:row.path,attribution:{actorId:row.actor_id,name:actors.data?.[row.actor_id],createdAt:row.created_at},name:row.kind==="payment"?"Comprovante de pagamento.jpg":row.kind==="signature"?"Confirmação de recebimento.png":row.kind==="label"?"Foto da etiqueta.jpg":video?"Evidência logística."+row.path.split(".").pop():"Evidência logística.jpg",url:await evidenceUrl(row.path),...(row.kind!=="signature"?(video?{}:{storageImage:{bucket:"logistics-evidence",path:row.path}}):{})});}catch(e){setError(systemErrorMessage(e));}};
 const content=( <div className="space-y-3">
 <p className="text-xs text-muted-foreground">{canUpload?"Registre a condição do aparelho e a confirmação do cliente antes de confirmar a coleta ou entrega.":"As fotos da coleta e da entrega são enviadas pelo motorista na confirmação."}</p>
 {canUpload&&<><input ref={fileInput} type="file" accept="image/*,video/mp4,video/quicktime,video/webm" className="sr-only" aria-label="Adicionar foto ou vídeo" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void save("photo",()=>isEvidenceVideoFile(f)?prepareEvidenceVideo(f):prepareEvidencePhoto(f));}}/>
 {signing&&<div className="space-y-3 rounded-lg border border-border p-3"><strong className="text-sm">Confirmação manuscrita</strong><p className="text-sm">{statement}</p><label className="block text-xs">Nome de quem entrega ou recebe<input className={field} maxLength={120} value={signer} disabled={busy} onChange={e=>setSigner(e.target.value)}/></label>
 <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={accepted} disabled={busy} onChange={e=>setAccepted(e.target.checked)}/>Li e confirmo a declaração acima. A assinatura deve ser feita pela própria pessoa identificada.</label>
 <SignaturePad ref={pad} disabled={busy||!accepted} onInkChange={setInk}/>
 <AdminButton variant="primary" disabled={busy||!accepted||!ink||!signer.trim()} onClick={()=>{const data=pad.current?.toPngDataUrl();if(data)void save("signature",()=>prepareSignature(data,signer.trim(),statement));}}>Salvar confirmação</AdminButton><p className="text-xs text-muted-foreground">Registro manuscrito operacional; não realiza verificação de identidade nem certificação digital.</p></div>}</>}
 {busy&&<p role="status" className="text-sm">Salvando evidência...</p>}{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{success&&<p role="status" className="text-sm text-emerald-600">{success}</p>}
 {q.isPending?<p className="text-sm">Carregando evidências...</p>:q.isError?<p role="alert" className="text-sm">Não foi possível consultar as evidências.</p>:!rows.length?<AdminSectionEmpty className="min-h-32">Nenhuma evidência registrada.</AdminSectionEmpty>:<><div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{rows.map(row=><button key={row.path} type="button" onClick={()=>void view(row)} className="overflow-hidden rounded-lg border border-border text-left">
 {isEvidenceVideoPath(row.path)?<div className="flex h-24 items-center justify-center gap-1 bg-muted text-xs"><Video size={18}/> Vídeo</div>:thumbs.data?.[row.path]?<div className="relative h-24 w-full overflow-hidden bg-white" style={{containerType:"size"}}><img src={thumbs.data[row.path]} alt={row.kind==="payment"?"Comprovante de pagamento":row.kind==="signature"?"Assinatura":row.kind==="label"?"Foto da etiqueta":"Foto do aparelho"} loading="lazy" style={rotatedThumbnailStyle(rotations.degrees[row.path]||0)} className="object-contain"/></div>:<div className="flex h-24 items-center justify-center bg-muted text-xs">Visualizar</div>}
 <div className="p-2 text-xs"><strong>{row.kind==="payment"?"Comprovante":row.kind==="signature"?"Assinatura":row.kind==="label"?"Etiqueta":isEvidenceVideoPath(row.path)?"Vídeo":"Foto"}</strong><p className="text-muted-foreground">{new Date(row.created_at).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</p><p className="break-words text-muted-foreground">Registrado por: {actors.isPending&&actorIds.length?"Consultando…":actors.data?.[row.actor_id]??"Usuário não identificado"}</p></div></button>)}</div>{q.data!.length>50&&<p className="text-xs">Exibindo as últimas 50 evidências.</p>}</>}
 {canUpload&&<button type="button" disabled={busy} onClick={()=>fileInput.current?.click()} className="w-full rounded-lg border border-dashed border-border p-3 text-sm disabled:opacity-50">Adicionar foto ou vídeo (até 30 s)</button>}
 </div>);
 return <>{canShowLogisticsEvidence(job)&&!embedded&&controlledOpen===undefined&&<AdminButton variant="secondary" size="sm" onClick={()=>{setOpen(true);setError("");setSuccess("");}}><Images size={15}/> Evidências</AdminButton>}
 {embedded?content:<AdminDialog open={open} onClose={()=>{if(!busy){setOpen(false);setPreview(null);setSigning(false);setSigner("");setAccepted(false);setInk(false);}}} title={evidenceTitle(job)} headerActions={<EvidenceSignatureAction job={job} busy={busy} signing={signing} onClick={()=>setSigning(!signing)}/>} className="max-w-xl h-[min(600px,calc(100dvh-2rem))]">
 {content}</AdminDialog>}
 {preview&&<OrderImageLightbox image={preview} onClose={()=>setPreview(null)}/>}</>;
}

