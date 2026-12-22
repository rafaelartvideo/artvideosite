import {useCallback,useEffect,useRef,useState} from "react";
import {Printer} from "lucide-react";
import {AdminDialog,AdminButton} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect} from "@/shared/ui/admin/AdminFormControls";
import {printerOptions,type SharedPrinterServer} from "../domain/printer-preference";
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
 const dialog=servers?<AdminDialog open onClose={()=>finish(null)} title="Imprimir etiqueta" description={description||"Selecione a impressora da empresa."} className="!max-w-md" footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" onClick={()=>finish(null)}>Cancelar</AdminButton><AdminButton disabled={value==="none"} onClick={()=>finish(value)}><Printer size={15}/> Imprimir</AdminButton></div>}>
  <AdminSelect value={value} onValueChange={setValue} options={[{value:"none",label:"Selecionar impressora"},...printerOptions(servers).filter(p=>p.online).map(p=>({value:p.value,label:p.label})),{value:"browser",label:"Imprimir pelo navegador"}]}/>
 </AdminDialog>:null;
 return {choose,dialog};
}
