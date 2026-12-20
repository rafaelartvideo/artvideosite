import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {X} from "lucide-react";
import {CatalogSearchSelect} from "@/shared/ui/admin/CatalogCombobox";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {FTextarea} from "@/shared/ui/admin/AdminFormControls";
import {loadTechnicalCatalog,technicalCatalogKey,loadTechnicalRelations,technicalRelationsKey} from "@/features/equipment/infrastructure/technical-catalog.repository";
import {parseTechnicalPairs,formatTechnicalPairs,compatibleTechnicalOptions} from "@/features/equipment/domain/technical-catalog-text.mjs";

export function OrderTechnicalPairEditor({order,diagnosis,solution,onChange,disabled=false,maxLength=Infinity,solutionLabel="Solução proposta",solutionVisible=true,diagnosisRequired=true}:{
 order:any;diagnosis:string;solution:string;onChange:(diagnosis:string,solution:string)=>void;disabled?:boolean;maxLength?:number;solutionLabel?:string;solutionVisible?:boolean;diagnosisRequired?:boolean;
}){
 const scope={organizationId:order?.organization_id,equipmentTypeId:order?.equipment_type_id};
 const catalog=useQuery({queryKey:technicalCatalogKey(scope),queryFn:()=>loadTechnicalCatalog(scope),enabled:Boolean(scope.organizationId),staleTime:60_000,retry:false});
 const relations=useQuery({queryKey:technicalRelationsKey(scope),queryFn:()=>loadTechnicalRelations(scope),enabled:Boolean(scope.organizationId),staleTime:60_000,retry:false});
 const parsed=parseTechnicalPairs(diagnosis,solution);
 const [component,setComponent]=useState("");
 const [defect,setDefect]=useState("");
 const [action,setAction]=useState("");
 const [message,setMessage]=useState("");
 const entries=catalog.data||[], links=relations.data||[];
 const options=compatibleTechnicalOptions(entries,links,component,defect);
 const opts=(values:string[])=>values.map(label=>({value:label,label}));
 const loading=catalog.isPending||relations.isPending,failed=catalog.isError||relations.isError;
 const locked=disabled||loading||failed;
 const commit=(pairs:typeof parsed.pairs,dNote=parsed.diagnosisNote,sNote=parsed.solutionNote)=>{
  const next=formatTechnicalPairs(pairs,dNote,sNote);
  if(next.diagnosis.length>maxLength||next.solution.length>maxLength){setMessage("Limite de caracteres atingido. Reduza as observações ou remova um diagnóstico.");return false;}
  setMessage("");onChange(next.diagnosis,next.solution);return true;
 };
 const add=()=>{
  if(!component||!defect||(solutionVisible&&!action)||parsed.pairs.some(p=>p.component===component&&p.defect===defect))return;
  if(commit([...parsed.pairs,{component,defect,action:solutionVisible?action:""}])){setComponent("");setDefect("");setAction("");}
 };
 if(disabled||loading||failed)return <div className="space-y-2">
  {!disabled&&(failed?<div role="alert" className="flex items-center gap-2 text-xs text-destructive">Não foi possível carregar as relações técnicas.<AdminButton size="sm" variant="secondary" onClick={()=>{void catalog.refetch();void relations.refetch();}}>Tentar novamente</AdminButton></div>:<p role="status" className="text-xs text-muted-foreground">Consultando catálogo técnico...</p>)}
  <p className="text-xs font-semibold text-muted-foreground">Diagnóstico</p><p className="whitespace-pre-wrap break-words text-sm">{diagnosis||"Não informado"}</p>
  {solutionVisible&&<><p className="text-xs font-semibold text-muted-foreground">{solutionLabel}</p><p className="whitespace-pre-wrap break-words text-sm">{solution||"Não informada"}</p></>}
 </div>;
 return <div className="space-y-3">
  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
   <div><p className="mb-1 text-xs font-semibold">Componente {diagnosisRequired&&<span className="text-destructive">*</span>}</p><CatalogSearchSelect ariaLabel="Componente" value={component} placeholder="Pesquisar componente" options={opts(options.components)} onValueChange={v=>{setComponent(v);setDefect("");setAction("");}}/></div>
   <div><p className="mb-1 text-xs font-semibold">Defeito constatado</p><CatalogSearchSelect ariaLabel="Defeito constatado" value={defect} disabled={!component} placeholder="Pesquisar defeito" options={opts(options.defects.filter(d=>!parsed.pairs.some(p=>p.component===component&&p.defect===d)))} onValueChange={v=>{setDefect(v);setAction("");}}/></div>
   {solutionVisible&&<div><p className="mb-1 text-xs font-semibold">{solutionLabel}</p><CatalogSearchSelect ariaLabel={solutionLabel} value={action} disabled={!defect} placeholder="Pesquisar ação compatível" options={opts(options.actions)} onValueChange={setAction}/></div>}
   <AdminButton variant="tertiary" disabled={locked||!component||!defect||(solutionVisible&&!action)} onClick={add}>Adicionar</AdminButton>
  </div>
  {parsed.pairs.map((pair,index)=>{
   const actions=compatibleTechnicalOptions(entries,links,pair.component,pair.defect).actions;
   return <div key={pair.component+" — "+pair.defect} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center">
    <div className="min-w-0"><p className="text-xs text-muted-foreground">{pair.component}</p><p className="break-words text-sm font-medium">{pair.defect}</p></div>
    {solutionVisible&&<CatalogSearchSelect ariaLabel={solutionLabel+" — "+pair.defect} value={pair.action} placeholder="Selecionar ação compatível" options={opts(pair.action&&!actions.includes(pair.action)?[pair.action,...actions]:actions)} onValueChange={v=>commit(parsed.pairs.map((p,i)=>i===index?{...p,action:v}:p))}/>}
    <button type="button" className="justify-self-end rounded p-1 hover:bg-muted" aria-label={"Remover "+pair.defect} onClick={()=>commit(parsed.pairs.filter((_,i)=>i!==index))}><X size={16}/></button>
   </div>;
  })}
  {!parsed.relational&&(diagnosis||solution)&&<div className="space-y-1 rounded-md border border-border p-2 text-xs text-muted-foreground"><p className="font-semibold">Registro anterior (preservado ao adicionar um diagnóstico)</p><p className="whitespace-pre-wrap">{diagnosis}</p>{solutionVisible&&<p className="whitespace-pre-wrap">{solution}</p>}</div>}
  {parsed.pairs.length>0&&<><FTextarea label="Observação do diagnóstico (opcional)" rows={2} value={parsed.diagnosisNote} onChange={(e:any)=>commit(parsed.pairs,String(e.target.value||""))}/>
    {solutionVisible&&<FTextarea label="Observação da solução (opcional)" rows={2} value={parsed.solutionNote} onChange={(e:any)=>commit(parsed.pairs,parsed.diagnosisNote,String(e.target.value||""))}/>}</>}
  {Number.isFinite(maxLength)&&<p className="text-right text-[11px] text-muted-foreground">Diagnóstico: {diagnosis.length}/{maxLength} · Solução: {solution.length}/{maxLength}</p>}
  {message&&<p role="alert" className="text-xs text-destructive">{message}</p>}
 </div>;
}
