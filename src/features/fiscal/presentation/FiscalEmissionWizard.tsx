import type {ReactNode} from "react";
import {Check} from "lucide-react";
import {AdminDialog} from "@/shared/ui/admin/AdminLayout";

const steps=["Dados fiscais","Conferência","Emissão","Resultado"] as const;
export function FiscalEmissionWizard({step,title,description,onClose,busy=false,footer,children}:{step:0|1|2|3;title:string;description:string;onClose:()=>void;busy?:boolean;footer:ReactNode;children:ReactNode}){
 return <AdminDialog open title={title} description={description} onClose={busy?()=>{}:onClose} closable={!busy} minimizable={false} disableAnimation className="h-[min(760px,calc(100dvh-1.5rem))] w-[calc(100vw-1.5rem)] max-w-3xl" bodyClassName="!p-0 !overflow-hidden" footer={footer}>
   <div className="flex h-full min-h-0 flex-col">
     <ol aria-label="Etapas da emissão fiscal" className="grid shrink-0 grid-cols-4 border-b border-border bg-card px-3 py-4 sm:px-5">
       {steps.map((label,i)=><li key={label} aria-current={i===step?"step":undefined} className={"relative flex min-w-0 flex-col items-center gap-1.5 text-center text-[10px] font-semibold sm:text-xs "+(i<=step?"text-primary":"text-muted-foreground")}>
         {i>0&&<span aria-hidden="true" className={"absolute right-1/2 top-3.5 h-px w-full "+(i<=step?"bg-primary":"bg-border")}/>}
         <span className={"relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs "+(i<=step?"border-primary bg-primary text-primary-foreground":"border-border bg-card text-muted-foreground")}>{i<step?<Check size={14}/>:i+1}</span>
         <span>{label}</span>
       </li>)}
     </ol>
     <div key={step} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
   </div>
 </AdminDialog>;
}
export function fiscalEmissionStep(state:string|undefined,hasPreview:boolean):0|1|2|3{
 if(!state)return hasPreview?1:0;
 if(["authorized","cancelled","rejected"].includes(state))return 3;
 if(["validated","issuing","queued","processing","awaiting_confirmation","issue_uncertain"].includes(state))return 2;
 return 1;
}
