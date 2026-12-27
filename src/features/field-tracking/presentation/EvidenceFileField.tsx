import {Camera} from "lucide-react";
import {AdminFieldLabel} from "@/shared/ui/admin/AdminFormControls";

/** Campo de uma foto de evidência (câmera no celular, arquivo no computador). */
export function EvidenceFileField({id,label,file,onChange,disabled=false}:{id:string;label:string;file:File|null;onChange:(file:File|null)=>void;disabled?:boolean}){
 return <div className="min-w-0">
  <AdminFieldLabel label={label} required htmlFor={id}/>
  <input id={id} type="file" accept="image/*" capture="environment" className="peer sr-only" disabled={disabled} onChange={event=>{const picked=event.target.files?.[0];if(picked)onChange(picked);event.target.value="";}}/>
  <label htmlFor={id} className="flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border p-2 text-sm font-medium motion-interactive hover:border-primary/40 peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 peer-disabled:cursor-default peer-disabled:opacity-60">
   <Camera size={17} className="shrink-0"/><span className="min-w-0 truncate">{file?file.name:"Tirar ou anexar foto"}</span>
  </label>
 </div>;
}
