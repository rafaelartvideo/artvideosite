import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {X} from "lucide-react";
import {CatalogSearchSelect} from "@/shared/ui/admin/CatalogCombobox";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {FTextarea} from "@/shared/ui/admin/AdminFormControls";
import {loadTechnicalCatalog,technicalCatalogKey} from "@/features/equipment/infrastructure/technical-catalog.repository";
import {COMPONENT_SEPARATOR,formatTechnicalCatalogText,parseTechnicalCatalogText,uniqueCatalogEntries} from "@/features/equipment/domain/technical-catalog-text.mjs";

export function OrderTechnicalCatalogField({order,kind,label,value,onChange,required,disabled=false,maxLength=Infinity,showLabel=true}:{
 order:any;kind:"diagnosis"|"solution";label:string;value:string;onChange:(value:string)=>void;required?:boolean;disabled?:boolean;maxLength?:number;showLabel?:boolean;
}){
 const scope={organizationId:order?.organization_id,equipmentTypeId:order?.equipment_type_id};
 const catalog=useQuery({queryKey:technicalCatalogKey(scope),queryFn:()=>loadTechnicalCatalog(scope),enabled:Boolean(scope.organizationId),staleTime:60_000,retry:false});
 const entries=catalog.data||[];
 const {selected,note}=parseTechnicalCatalogText(value,entries,kind);
 const [action,setAction]=useState("");
 const [component,setComponent]=useState("");
 const [message,setMessage]=useState("");
 const actions=uniqueCatalogEntries(entries,kind);
 const components=uniqueCatalogEntries(entries,"component");
 const currentAction=actions.find(x=>x.id===action);
 const currentComponent=components.find(x=>x.id===component);
 const locked=disabled||catalog.isPending||catalog.isError;
 const commit=(next:string[],nextNote:string)=>{
  const formatted=formatTechnicalCatalogText(next,nextNote);
  if(formatted.length>maxLength){setMessage("Limite de caracteres atingido. Remova uma opção ou reduza a observação.");return false;}
  setMessage("");onChange(formatted);return true;
 };
 const addSolution=()=>{
  if(!currentAction||currentAction.requires_component&&!currentComponent)return;
  const line=currentAction.label+(currentComponent?COMPONENT_SEPARATOR+currentComponent.label:"");
  if(commit([...selected,line],note)){setAction("");setComponent("");}
 };
 if(disabled)return <div className="space-y-1">{showLabel&&<p className="text-xs font-semibold text-muted-foreground">{label}</p>}<p className="whitespace-pre-wrap break-words text-sm text-foreground">{value||"Não informado"}</p></div>;
 return <div className="space-y-2">
  {showLabel&&<p className="text-xs font-bold text-muted-foreground">{label}{required&&<span className="text-destructive"> *</span>}</p>}
  {catalog.isError?<div role="alert" className="flex items-center justify-between gap-2 text-xs text-destructive">Não foi possível carregar o catálogo técnico.<AdminButton size="sm" variant="secondary" onClick={()=>void catalog.refetch()}>Tentar novamente</AdminButton></div>:catalog.isPending?<p role="status" className="text-xs text-muted-foreground">Consultando catálogo técnico...</p>:kind==="diagnosis"?
   <CatalogSearchSelect ariaLabel={label} value="" disabled={locked} required={required&&!selected.length} placeholder="Pesquisar e adicionar diagnóstico" options={actions.filter(x=>!selected.includes(x.label)).map(x=>({value:x.id,label:x.label}))} onValueChange={id=>{const entry=actions.find(x=>x.id===id);if(entry)commit([...selected,entry.label],note);}}/>:
   <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
    <CatalogSearchSelect ariaLabel={label} value={action} disabled={locked} required={required&&!selected.length} placeholder="Pesquisar solução" options={actions.map(x=>({value:x.id,label:x.label}))} onValueChange={id=>{setAction(id);setComponent("");}}/>
    <CatalogSearchSelect ariaLabel="Componente" value={component} disabled={locked||!action} required={Boolean(currentAction?.requires_component)} placeholder={currentAction?.requires_component?"Pesquisar componente *":"Componente (opcional)"} options={[{value:"",label:"Sem componente"},...components.map(x=>({value:x.id,label:x.label}))]} onValueChange={setComponent}/>
    <AdminButton variant="tertiary" disabled={locked||!currentAction||Boolean(currentAction.requires_component&&!currentComponent)} onClick={addSolution}>Adicionar</AdminButton>
   </div>}
  {selected.length>0&&<div className="flex flex-wrap gap-1.5">{selected.map(line=><span key={line} className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-1 text-xs font-medium text-foreground"><span className="break-words">{line}</span><button type="button" className="shrink-0 rounded p-0.5 hover:bg-muted" disabled={locked} aria-label={"Remover "+line} onClick={()=>commit(selected.filter(x=>x!==line),note)}><X size={13}/></button></span>)}</div>}
  {(!catalog.isPending&&!catalog.isError&&(selected.length>0||Boolean(value)))&&<FTextarea label={selected.length?"Observação complementar (opcional)":"Registro anterior / observação"} rows={2} value={note} disabled={locked} onChange={(e:any)=>commit(selected,String(e.target.value||""))}/>}
  {(catalog.isPending||catalog.isError)&&Boolean(value)&&<p className="whitespace-pre-wrap text-sm">{value}</p>}
  {Number.isFinite(maxLength)&&<p className="text-right text-[11px] tabular-nums text-muted-foreground">{value.length}/{maxLength} caracteres</p>}
  {message&&<p role="alert" className="text-xs text-destructive">{message}</p>}
 </div>;
}
