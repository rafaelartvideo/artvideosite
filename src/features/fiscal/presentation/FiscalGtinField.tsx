import {useRef,useState} from "react";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {AdminFieldLabel,FInput} from "@/shared/ui/admin/AdminFormControls";
import {normalizeGtin} from "../../../../supabase/functions/_shared/fiscal/gtin-lookup.mjs";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";

type GtinResult={gtin:string;found:boolean;statusCode:string;statusMessage:string;description:string;ncm:string|null;cest:string[];source:string};
type Current={name:string;ncm:string;cest:string};

// Consulta o cadastro da SEFAZ. Nada é preenchido sem o usuário escolher.
export function FiscalGtinField({organizationId,value,onChange,current,onApply,disabled=false,error}:{organizationId:string;value:string;onChange:(value:string)=>void;current:Current;onApply:(patch:Partial<Current>)=>void;disabled?:boolean;error?:string}){
 const [result,setResult]=useState<GtinResult|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const lock=useRef(false),gtin=normalizeGtin(value);
 async function search(){
  if(disabled||lock.current)return;
  if(!gtin){setResult(null);setMessage("Informe um GTIN válido (8, 12, 13 ou 14 dígitos).");return;}
  lock.current=true;setBusy(true);setMessage("");
  try{setResult(await fiscalWorkspaceCall<GtinResult>("product_gtin",organizationId,{gtin}));}
  catch(e){setResult(null);setMessage(e instanceof Error?e.message:"Consulta indisponível.");}
  finally{lock.current=false;setBusy(false);}
 }
 // O resultado só vale enquanto o campo continuar com o mesmo código.
 const shown=result&&result.gtin===gtin?result:null;
 const row=(label:string,found:string,saved:string,apply:()=>void)=><div key={label+found} className="flex items-center justify-between gap-3 py-2">
  <div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="break-words text-sm text-foreground">{found}</p></div>
  {found===saved?<span className="shrink-0 text-xs text-muted-foreground">No cadastro</span>:<AdminButton size="sm" variant="secondary" disabled={disabled} onClick={apply}>{saved?"Substituir":"Usar"}</AdminButton>}
 </div>;
 return <div className="min-w-0 space-y-2">
  <AdminFieldLabel label="GTIN / EAN"/>
  <div className="flex items-center gap-2"><div className="min-w-0 flex-1"><FInput value={value} maxLength={14} inputMode="numeric" disabled={disabled} placeholder="Código de barras do produto" error={error} onChange={(e:{target:{value:string}})=>{setMessage("");onChange(e.target.value.replace(/\D/g,"").slice(0,14));}}/></div>
   <AdminButton size="sm" variant="secondary" loading={busy} disabled={disabled||busy||!value} onClick={()=>void search()}>Consultar SEFAZ</AdminButton></div>
  {message&&<p role="alert" className="text-xs text-destructive">{message}</p>}
  {shown&&(!shown.found?<p role="status" className="text-xs text-muted-foreground">GTIN não encontrado na SEFAZ.{shown.statusMessage?" "+shown.statusMessage:""}</p>:<div role="status" className="divide-y divide-border rounded-md border border-border px-3">
   {shown.description&&row("Descrição",shown.description,current.name.trim(),()=>onApply({name:shown.description}))}
   {shown.ncm&&row("NCM",shown.ncm,current.ncm,()=>onApply({ncm:shown.ncm!}))}
   {shown.cest.map(cest=>row("CEST",cest,current.cest,()=>onApply({cest})))}
  </div>)}
 </div>;
}
