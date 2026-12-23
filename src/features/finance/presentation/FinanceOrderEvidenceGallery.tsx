import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Children, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X, FileText, Image as ImageIcon, LoaderCircle, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { createPortal } from "react-dom";
import { saveCrmImageRotation, rotatedThumbnailStyle } from "@/shared/application/useCrmImageRotation";
import { UnionWhatsAppMediaViewer } from "@/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer";
import {
  createFinancialAttachmentSignedUrl, listFinancialAttachments,
} from "../infrastructure/finance-documents.repository";
import type { FinancialAttachment } from "../domain/finance.types";

type EvidenceKind = "payment_proof" | "delivery_evidence";
function matchesKind(attachment: FinancialAttachment, kind: EvidenceKind) {
  if (attachment.source_document_kind === kind) return true;
  return kind === "payment_proof" && attachment.source_document_kind == null && attachment.attachment_type === "proof";
}
export function isFinancialEvidenceVideo(document: FinancialAttachment) {
  return Boolean(document.mime_type?.startsWith("video/") || /\.(?:mp4|webm|mov)$/i.test(document.file_name));
}
export function isFinancialEvidencePdf(document: FinancialAttachment) {
  return document.mime_type === "application/pdf" || /\.pdf$/i.test(document.file_name);
}
export function isFinancialEvidenceImage(document: FinancialAttachment) {
  return Boolean(document.mime_type?.startsWith("image/") || /\.(?:jpe?g|png|webp|gif)$/i.test(document.file_name));
}

export function EvidencePhoto({ document, organizationId, label, large = false, compact = false }: { document: FinancialAttachment; organizationId: string; label: string; large?: boolean; compact?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible,setVisible] = useState(false);
  const [loaded,setLoaded] = useState(false);
  const [failed,setFailed] = useState(false);
  useEffect(()=>{
    if(!ref.current)return;
    if(typeof IntersectionObserver==="undefined"){setVisible(true);return;}
    const observer=new IntersectionObserver(entries=>{if(entries.some(item=>item.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:"100px"});
    observer.observe(ref.current);
    return ()=>observer.disconnect();
  },[]);
  const query=useQuery({
    queryKey:["finance",organizationId,"evidence-original",document.id,document.storage_path],
    enabled:visible,staleTime:240_000,gcTime:300_000,retry:false,refetchOnWindowFocus:false,
    queryFn:()=>createFinancialAttachmentSignedUrl(document.storage_path,document.storage_bucket||"financial-documents",true),
  });
  const url=query.data;
  return <div ref={ref} style={{containerType:"size"}} className={`relative w-full overflow-hidden rounded-md bg-muted/30 ${compact ? "h-10" : large ? "h-48" : "h-24"}`}>
    {!loaded && !failed && !query.isError && <div role="status" aria-label="Carregando miniatura" className="absolute inset-0 flex items-center justify-center text-muted-foreground">
      {visible ? <LoaderCircle size={18} className="animate-spin"/> : <ImageIcon size={20}/>}
    </div>}
    {failed || query.isError ? <div className="flex h-full flex-col items-center justify-center gap-1 text-[10px] text-muted-foreground"><ImageIcon size={20}/>{!compact && " Abrir imagem"}</div> : url && <img src={url} alt={label} crossOrigin="anonymous" loading="lazy" decoding="async" onLoad={()=>setLoaded(true)} onError={()=>setFailed(true)} style={rotatedThumbnailStyle(document.rotation_degrees||0)} className={`object-contain transition-opacity ${loaded?"opacity-100":"opacity-0"}`}/>}
  </div>;
}

/** Visible evidence photos reuse the original URL and browser image cache. */
export function FinanceEvidenceViewer({ document, organizationId, onClose }: { document: FinancialAttachment; organizationId:string; onClose:()=>void }) {
  const query=useQuery({
    queryKey:["finance",organizationId,"evidence-original",document.id,document.storage_path],
    enabled:Boolean(organizationId),staleTime:240_000,gcTime:300_000,retry:false,refetchOnWindowFocus:false,
    queryFn:()=>createFinancialAttachmentSignedUrl(document.storage_path,document.storage_bucket||"financial-documents",true),
  });
  const {hasPermission}=useAuth();
  const client=useQueryClient();
  const [degrees,setDegrees]=useState(document.rotation_degrees||0);
  useEffect(()=>setDegrees(document.rotation_degrees||0),[document.id,document.rotation_degrees]);
  const canRotate=hasPermission("finance.documents.manage");
  const anchorRef=useRef<HTMLSpanElement>(null);
  const [host,setHost]=useState<HTMLElement|null>(null);
  useLayoutEffect(()=>{
    const anchor=anchorRef.current;
    if(anchor)setHost(anchor.closest<HTMLElement>('[data-admin-dialog-content="true"]') || anchor.ownerDocument.body);
  },[]);
  return <><span ref={anchorRef} hidden />{host && (query.data && !query.isError
    ? createPortal(<UnionWhatsAppMediaViewer url={query.data} name={document.file_name}
      type={isFinancialEvidenceImage(document)?"image":isFinancialEvidenceVideo(document)?"video":"file"}
      pdfSource={isFinancialEvidencePdf(document)?query.data:undefined} onClose={onClose}
      placement={host===host.ownerDocument.body?"viewport":"drawer"} initialRotation={degrees}
      onSaveRotation={canRotate&&isFinancialEvidenceImage(document)?async angle=>{
        await saveCrmImageRotation(organizationId,angle,{attachmentId:document.id});
        setDegrees(angle);
        if(document.source_media_id)void client.invalidateQueries({queryKey:["crm-image-rotation",organizationId,document.source_media_id]});
        await client.invalidateQueries({queryKey:["finance"]});
      }:undefined}/>,host)
    : createPortal(<div data-crm-media-overlay="true" role="dialog" aria-modal="true" aria-label="Visualizar arquivo"
      className={`${host===host.ownerDocument.body?"fixed z-[200]":"absolute z-50"} pointer-events-auto inset-0 flex items-center justify-center bg-black/55`}>
      <button type="button" onClick={onClose} aria-label="Fechar visualização" className="absolute right-4 top-4 z-10 rounded-full bg-black/65 p-2 text-white hover:bg-black/80"><X size={23}/></button>
      {query.isError
        ? <button type="button" onClick={()=>void query.refetch()} className="rounded-md bg-card px-3 py-2 text-sm font-semibold text-card-foreground">Tentar novamente</button>
        : <LoaderCircle size={28} className="animate-spin text-white" role="status" aria-label="Carregando arquivo"/>}
    </div>,host))}</>;
}

/** Miniaturas de tamanho padrão; quando passam da largura, viram carrossel com < e >. */
export function EvidenceCarousel({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    // Sem novo objeto quando nada mudou: evita re-renderizar em laço.
    setEdge(current => current.left === left && current.right === right ? current : { left, right });
  }, []);
  const count = Children.count(children);
  useEffect(() => {
    update();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [update, count]);
  const scroll = (direction: -1 | 1) => ref.current?.scrollBy({ left: direction * Math.max(120, ref.current.clientWidth * 0.8), behavior: "smooth" });
  const arrow = "absolute top-9 z-10 grid size-7 -translate-y-1/2 place-items-center rounded-full border border-border bg-card text-foreground shadow-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";
  return <div className="relative min-h-0 flex-1">
    <div ref={ref} onScroll={update} role="group" aria-label={label} className="flex h-full gap-3 overflow-x-auto scroll-smooth snap-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{children}</div>
    {edge.left && <button type="button" aria-label="Anterior" onClick={() => scroll(-1)} className={`${arrow} left-1`}><ChevronLeft size={16} aria-hidden="true"/></button>}
    {edge.right && <button type="button" aria-label="Próximo" onClick={() => scroll(1)} className={`${arrow} right-1`}><ChevronRight size={16} aria-hidden="true"/></button>}
  </div>;
}

export function FinanceOrderEvidenceGallery({ entryId, kind, statement = false }: { entryId: string; kind: EvidenceKind; statement?: boolean }) {
  const {activeOrganizationId,hasPermission}=useAuth();
  const canView=hasPermission("finance.documents.view")||hasPermission("finance.documents.manage");
  const organizationId=activeOrganizationId||"";
  const label=kind==="payment_proof"?"Comprovante de pagamento":"Evidência de entrega";
  const [selected,setSelected]=useState<FinancialAttachment|null>(null);
  const query=useQuery({
    queryKey:queryKeys.finance.attachments(organizationId||"none",entryId),
    enabled: Boolean(canView && organizationId && entryId),staleTime:60_000,
    queryFn:()=>listFinancialAttachments(organizationId, entryId),
  });
  useEffect(()=>setSelected(null),[organizationId,entryId]);
  if(!canView||!organizationId)return null;
  if(query.isError)return <p role="alert" className="text-xs text-destructive">Não foi possível consultar os documentos.</p>;
  const evidence=(query.data||[]).filter(document=>matchesKind(document,kind));
  // No empty proof section, including warranty accounts and old entries without attachments.
  if(!evidence.length)return null;
  return <section aria-label={label} className="flex h-48 min-w-0 flex-col gap-2 overflow-hidden rounded-xl border border-border bg-card p-3 sm:p-4">
    <div className="flex shrink-0 items-center gap-2"><ImageIcon size={17} className="text-primary"/><h3 className="text-sm font-bold text-foreground">{label}</h3></div>
    <EvidenceCarousel label={label}>
      {evidence.map(document=><button key={document.id} type="button" onClick={()=>setSelected(document)} title={document.file_name} aria-label={`Abrir ${document.file_name}`}
        className="w-28 shrink-0 snap-start rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        {isFinancialEvidenceImage(document)
          ?<EvidencePhoto document={document} organizationId={organizationId} label={label}/>
          :<div className="flex h-24 w-full items-center justify-center rounded-md bg-muted/40 text-muted-foreground">{isFinancialEvidenceVideo(document)?<Play size={28} aria-hidden="true"/>:<FileText size={28} aria-hidden="true"/>}</div>}
        <span className="mt-1 block truncate text-xs font-semibold text-foreground">{document.file_name}</span>
      </button>)}
    </EvidenceCarousel>
    {selected&&<FinanceEvidenceViewer document={selected} organizationId={organizationId} onClose={()=>setSelected(null)}/>}
  </section>;
}
