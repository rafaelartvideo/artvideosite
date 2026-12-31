import {useCallback,useEffect,useRef,useState} from "react";
import {Printer} from "lucide-react";
import {AdminDialog,AdminButton} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect} from "@/shared/ui/admin/AdminFormControls";
import {labelPrinterOptions,type SharedPrinterServer} from "../domain/printer-preference";
export function useLabelDestinationDialog(){
 const resolveRef=useRef<((value:string|null)=>void)|null>(null);
 const [servers,setServers]=useState<SharedPrinterServer[]|null>(null);
 const [value,setValue]=useState("none");
 const [description,setDescription]=useState<string>();
 const finish=useCallback((destination:string|null)=>{const resolve=resolveRef.current;resolveRef.current=null;setServers(null);resolve?.(destination);},[]);
 useEffect(()=>()=>{resolveRef.current?.(null);resolveRef.current=null;},[]);
 const choose=useCallback((items:SharedPrinterServer[],message?:string)=>new Promise<string|null>(resolve=>{
  resolveRef.current?.(null);resolveRef.current=resolve;setValue("none");setServers(items);setDescription(message);
 }),[]);
 const dialog=servers?<AdminDialog open onClose={()=>finish(null)} title="Imprimir etiqueta" description={description||"Escolha a impressora de etiquetas. Esta escolha será usada nas próximas impressões."} className="!max-w-md" footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" onClick={()=>finish(null)}>Cancelar</AdminButton><AdminButton disabled={value==="none"} onClick={()=>finish(value)}><Printer size={15}/> Imprimir</AdminButton></div>}>
  <label className="mb-1 block text-xs font-semibold">Impressora de etiquetas</label><AdminSelect ariaLabel="Impressora de etiquetas" value={value} onValueChange={setValue} options={[{value:"none",label:"Selecionar impressora"},...labelPrinterOptions(servers).filter(p=>p.online).map(p=>({value:p.value,label:p.label}))]}/>
  {!labelPrinterOptions(servers).some(p=>p.online)&&<p role="status" className="mt-2 text-xs text-muted-foreground">Nenhuma impressora de etiquetas disponível. Confira o agente e o papel configurado na Central de impressão.</p>}
 </AdminDialog>:null;
 return {choose,dialog};
}
