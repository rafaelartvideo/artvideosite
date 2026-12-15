import { useState, useId } from "react";
import { Eye, EyeOff } from "lucide-react";
import { FInput } from "@/shared/ui/admin/AdminFormControls";

export function FinancePasswordInput({label,value,onChange,numeric=false,disabled=false,autoComplete,error}:{label:string;value:string;onChange:(value:string)=>void;numeric?:boolean;disabled?:boolean;autoComplete?:string;error?:string}){
 const [visible,setVisible]=useState(false);
 const id=useId();
 return <FInput id={id} label={label} required type={visible?"text":"password"} inputMode={numeric?"numeric":undefined} maxLength={72} autoComplete={autoComplete} disabled={disabled} value={value} error={error}
  onChange={(event:any)=>onChange(numeric?event.target.value.replace(/[^0-9]/g,"").slice(0,72):event.target.value)}
  rightAction={<button type="button" disabled={disabled} aria-label={visible?"Ocultar "+label.toLowerCase():"Mostrar "+label.toLowerCase()} aria-pressed={visible} title={visible?"Ocultar senha":"Mostrar senha"} onClick={()=>setVisible(v=>!v)} className="inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50">{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button>}/>;
}
