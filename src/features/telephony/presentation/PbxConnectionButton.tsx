import { LoaderCircle, Phone } from "lucide-react";

export type PbxConnectionStatus = "offline" | "connecting" | "registered" | "error";

type Props = {
  status: PbxConnectionStatus;
  extension?: number | null;
  checking?: boolean;
  header?: boolean;
  title: string;
  "aria-label": string;
  onClick: () => void;
};

const tones: Record<PbxConnectionStatus, string> = {
  registered: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  connecting: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  offline: "border-[var(--admin-button-border)] bg-card text-muted-foreground hover:border-[var(--admin-button-border-hover)] hover:text-foreground",
  error: "border-[var(--admin-button-border)] bg-card text-muted-foreground hover:border-[var(--admin-button-border-hover)] hover:text-foreground",
};

/** O cabeçalho e o discador usam a mesma apresentação e os mesmos estados visuais. */
export function PbxConnectionButton({status,extension,checking=false,header=false,title,"aria-label":ariaLabel,onClick}: Props) {
  const consulting=checking&&status==="offline";
  const loading=status==="connecting"||consulting;
  const label=status==="registered"?"Conectado":status==="connecting"?"Conectando...":consulting?"Consultando...":"Conectar";
  return <button type="button" data-pbx-header-connection={header?"true":undefined}
    aria-label={ariaLabel} title={title} disabled={consulting} onClick={onClick}
    className={`relative inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-50 ${tones[status]}`}>
    {loading?<LoaderCircle size={16} className="shrink-0 animate-spin"/>:<span className="relative flex shrink-0 items-center"><Phone size={17}/><span aria-hidden="true" className="absolute -right-1 -top-1 h-2 w-2">{status!=="registered"&&<span className="absolute inset-0 rounded-full bg-red-500/70 motion-safe:animate-ping"/>}<span className={`absolute inset-0 rounded-full ring-1 ring-card ${status==="registered"?"bg-emerald-500":"bg-red-500"}`}/></span></span>}
    <span className={header?"hidden lg:inline":"inline"}>{label}{extension?" "+extension:""}</span>
  </button>;
}
