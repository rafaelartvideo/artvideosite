import {CircleHelp} from "lucide-react";
import {Popover,PopoverTrigger,PopoverContent} from "@/shared/ui/primitives/popover";
import {AdminFieldLabel} from "@/shared/ui/admin/AdminFormControls";
import type {ReactNode} from "react";
export function CrmHelp({label,children}:{label:string;children:ReactNode}){
 return <Popover><PopoverTrigger asChild><button type="button" title={"Ajuda: "+label} aria-label={"Ajuda: "+label} className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-primary focus-visible:outline focus-visible:outline-primary"><CircleHelp size={15}/></button></PopoverTrigger><PopoverContent align="start" className="z-[310] max-w-[calc(100vw-2rem)] border-border bg-popover p-3 text-xs leading-relaxed text-popover-foreground">{children}</PopoverContent></Popover>;
}
export function CrmFieldHeading({label,required,help,htmlFor}:{label:string;required?:boolean;help?:ReactNode;htmlFor?:string}){
 return <div className="flex min-h-6 items-center gap-1"><AdminFieldLabel label={label} required={required} htmlFor={htmlFor} className="mb-0"/>{help&&<CrmHelp label={label}>{help}</CrmHelp>}</div>;
}
