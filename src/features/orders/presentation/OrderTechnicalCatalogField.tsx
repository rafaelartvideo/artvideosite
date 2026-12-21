import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {X} from "lucide-react";
import {OrderTechnicalReadout} from "./OrderTechnicalReadout";
import {CatalogSearchSelect} from "@/shared/ui/admin/CatalogCombobox";
import {AdminButton,AdminDialog,BtnPrimary,BtnSecondary} from "@/shared/ui/admin/AdminLayout";
import {FTextarea,FInput,FToggle,AdminFieldLabel} from "@/shared/ui/admin/AdminFormControls";
import {loadTechnicalCatalog,technicalCatalogKey,loadTechnicalRelations,technicalRelationsKey,saveCustomTechnicalOption,type TechnicalCatalogKind} from "@/features/equipment/infrastructure/technical-catalog.repository";
import {parseTechnicalPairs,formatTechnicalPairs,compatibleTechnicalOptions,technicalDropdownOptions,OTHER_TECHNICAL_OPTION,CUSTOM_TECHNICAL_PREFIX,isCustomTechnicalLabel,isValidCustomTechnicalLabel,isInvalidTechnicalDefect,displayTechnicalLabel} from "@/features/equipment/domain/technical-catalog-text.mjs";

import {useAuth} from "@/lib/auth";
import {systemErrorMessage} from "@/shared/domain/error-message";

export function OrderTechnicalPairEditor({order,diagnosis,solution,onChange,disabled=false,maxLength=Infinity,solutionLabel="Solução proposta",solutionVisible=true,diagnosisRequired=true}:{
 order:any;diagnosis:string;solution:string;onChange:(diagnosis:string,solution:string)=>void;disabled?:boolean;maxLength?:number;solutionLabel?:string;solutionVisible?:boolean;diagnosisRequired?:boolean;
}){
 const {hasPermission,activeOrganizationId}=useAuth();
 const queryClient=useQueryClient();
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
 const [other,setOther]=useState<{kind:TechnicalCatalogKind;component:string;defect:string;pairIndex?:number}|null>(null);
 const [otherText,setOtherText]=useState("");
 const [saveToList,setSaveToList]=useState(false);
 const [otherBusy,setOtherBusy]=useState(false);
 const [otherError,setOtherError]=useState("");
 const canSaveOther=Boolean(other&&scope.equipmentTypeId&&scope.organizationId===activeOrganizationId&&hasPermission("equipment.edit")&&hasPermission("equipment.technical_fields.manage")&&!isCustomTechnicalLabel(other.component)&&!isCustomTechnicalLabel(other.defect));
 const openOther=(kind:TechnicalCatalogKind,selectedComponent="",selectedDefect="",pairIndex?:number)=>{
  setOther({kind,component:selectedComponent,defect:selectedDefect,pairIndex});setOtherText("");setSaveToList(false);setOtherError("");
 };
 const selectComponent=(value:string)=>{if(value===OTHER_TECHNICAL_OPTION){openOther("component");return;}setComponent(value);setDefect("");setAction("");};
 const selectDefect=(value:string)=>{if(value===OTHER_TECHNICAL_OPTION){openOther("diagnosis",component);return;}setDefect(value);setAction("");};
 const selectAction=(value:string)=>{if(value===OTHER_TECHNICAL_OPTION){openOther("solution",component,defect);return;}setAction(value);};
 const loading=catalog.isPending||relations.isPending,failed=catalog.isError||relations.isError;
 const locked=disabled||loading||failed;
 const commit=(pairs:typeof parsed.pairs,dNote=parsed.diagnosisNote,sNote=parsed.solutionNote)=>{
  const next=formatTechnicalPairs(pairs,dNote,sNote);
  if(next.diagnosis.length>maxLength||next.solution.length>maxLength){setMessage("Limite de caracteres atingido. Reduza as observações ou remova um diagnóstico.");return false;}
  setMessage("");onChange(next.diagnosis,next.solution);return true;
 };
 const confirmOther=async()=>{
  if(!other||otherBusy||!isValidCustomTechnicalLabel(otherText))return;
  if(other.kind==="diagnosis"&&isInvalidTechnicalDefect(otherText)){setOtherError("Informe o defeito constatado, não a ação de reparo. Ex.: tensão ausente ou curto-circuito.");return;}
  if(other.kind==="solution"&&isInvalidTechnicalDefect(other.defect,otherText)){setOtherError("O defeito e a solução precisam ser distintos. Corrija o defeito antes de cadastrar.");return;}
  setOtherBusy(true);setOtherError("");
  try{
   let value=CUSTOM_TECHNICAL_PREFIX+otherText.trim();
   if(saveToList&&canSaveOther){
    value=await saveCustomTechnicalOption(scope,other.kind,otherText,other.component,other.defect);
    await queryClient.invalidateQueries({queryKey:["equipment","technical-catalog"]});
   }
   if(other.kind==="component")selectComponent(value);
   else if(other.kind==="diagnosis")selectDefect(value);
   else if(other.pairIndex!==undefined){
    if(!commit(parsed.pairs.map((p,i)=>i===other.pairIndex?{...p,action:value}:p)))return;
   }else selectAction(value);
   setOther(null);
  }catch(error){setOtherError(systemErrorMessage(error));}finally{setOtherBusy(false);}
 };
 const add=()=>{
  if(!component||!defect||(solutionVisible&&!action)||parsed.pairs.some(p=>p.component===component&&p.defect===defect))return;
  if(isInvalidTechnicalDefect(defect,action)){setMessage("Informe o defeito real, diferente da solução proposta.");return;}
  if(commit([...parsed.pairs,{component,defect,action:solutionVisible?action:""}])){setComponent("");setDefect("");setAction("");}
 };
 if(disabled||loading||failed)return <div className="space-y-2">
  {!disabled&&(failed?<div role="alert" className="flex items-center gap-2 text-xs text-destructive">Não foi possível carregar as relações técnicas.<AdminButton size="sm" variant="secondary" onClick={()=>{void catalog.refetch();void relations.refetch();}}>Tentar novamente</AdminButton></div>:<p role="status" className="text-xs text-muted-foreground">Consultando catálogo técnico...</p>)}
  <OrderTechnicalReadout diagnosis={diagnosis} solution={solution} solutionLabel={solutionLabel} solutionVisible={solutionVisible} showEmpty/>
 </div>;
 return <div className="min-w-0 space-y-3">
  <div className="grid min-w-0 gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
   <div className="min-w-0"><AdminFieldLabel label="Componente" required={diagnosisRequired||Boolean(component||defect||action)}/><CatalogSearchSelect ariaLabel="Componente" value={component} placeholder="Pesquisar componente" options={technicalDropdownOptions(options.components,component)} onValueChange={selectComponent}/></div>
   <div className="min-w-0"><AdminFieldLabel label="Defeito constatado" required={diagnosisRequired||Boolean(component||defect||action)}/><CatalogSearchSelect ariaLabel="Defeito constatado" value={defect} disabled={!component} placeholder="Pesquisar defeito" options={technicalDropdownOptions(options.defects.filter(d=>!parsed.pairs.some(p=>p.component===component&&p.defect===d)),defect)} onValueChange={selectDefect}/></div>
   {solutionVisible&&<div className="min-w-0"><AdminFieldLabel label={solutionLabel} required={diagnosisRequired||Boolean(component||defect||action)}/><CatalogSearchSelect ariaLabel={solutionLabel} value={action} disabled={!defect} placeholder="Pesquisar ação compatível" options={technicalDropdownOptions(options.actions.filter(a=>!isInvalidTechnicalDefect(defect,a)),action)} onValueChange={selectAction}/></div>}
   <AdminButton variant="tertiary" disabled={locked||!component||!defect||(solutionVisible&&!action)} onClick={add}>Adicionar</AdminButton>
  </div>
  {parsed.pairs.map((pair,index)=>{
   const actions=compatibleTechnicalOptions(entries,links,pair.component,pair.defect).actions;
   const invalidDefect=isInvalidTechnicalDefect(pair.defect,pair.action);
   return <div key={pair.component+" — "+pair.defect} className="grid gap-2 rounded-md border border-border p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center">
    <div className="min-w-0 space-y-2"><div><AdminFieldLabel label="Componente"/><p className="break-words text-sm">{displayTechnicalLabel(pair.component)}</p></div><div><AdminFieldLabel label="Defeito constatado"/><p className="break-words text-sm font-medium">{invalidDefect?"Não informado":displayTechnicalLabel(pair.defect)}</p>{invalidDefect&&<p role="alert" className="text-xs text-destructive">Registro anterior: {displayTechnicalLabel(pair.defect)}. Remova e adicione novamente com o defeito correto.</p>}</div></div>
    {solutionVisible&&<div className="min-w-0"><AdminFieldLabel label={solutionLabel} required/><CatalogSearchSelect ariaLabel={solutionLabel+" — "+pair.defect} value={pair.action} placeholder="Selecionar ação compatível" options={technicalDropdownOptions(actions,pair.action)} onValueChange={v=>{if(v===OTHER_TECHNICAL_OPTION)openOther("solution",pair.component,pair.defect,index);else if(isInvalidTechnicalDefect(pair.defect,v))setMessage("Corrija o defeito constatado antes de vincular uma solução.");else commit(parsed.pairs.map((p,i)=>i===index?{...p,action:v}:p));}}/></div>}
    <button type="button" className="justify-self-end rounded p-1 hover:bg-muted" aria-label={"Remover "+pair.defect} onClick={()=>commit(parsed.pairs.filter((_,i)=>i!==index))}><X size={16}/></button>
   </div>;
  })}
  {!parsed.relational&&(diagnosis||solution)&&<div className="space-y-1 rounded-md border border-border p-2 text-xs text-muted-foreground"><p className="font-semibold">Registro anterior (preservado ao adicionar um diagnóstico)</p><p className="whitespace-pre-wrap">{diagnosis}</p>{solutionVisible&&<p className="whitespace-pre-wrap">{solution}</p>}</div>}
  {parsed.pairs.length>0&&<><FTextarea label="Observação do diagnóstico (opcional)" rows={2} value={parsed.diagnosisNote} onChange={(e:any)=>commit(parsed.pairs,String(e.target.value||""))}/>
    {solutionVisible&&<FTextarea label="Observação da solução (opcional)" rows={2} value={parsed.solutionNote} onChange={(e:any)=>commit(parsed.pairs,parsed.diagnosisNote,String(e.target.value||""))}/>}</>}
  {other&&<AdminDialog open title={other.kind==="component"?"Outro componente":other.kind==="diagnosis"?"Outro defeito":"Outra solução"} onClose={()=>{if(!otherBusy)setOther(null);}}
    footer={<div className="flex justify-end gap-2"><BtnSecondary disabled={otherBusy} onClick={()=>setOther(null)}>Cancelar</BtnSecondary><BtnPrimary loading={otherBusy} disabled={!isValidCustomTechnicalLabel(otherText)} onClick={()=>void confirmOther()}>Confirmar</BtnPrimary></div>}>
    <div className="space-y-3">
      <FInput label={other.kind==="component"?"Nome do componente":other.kind==="diagnosis"?"Defeito constatado":"Ação corretiva"} value={otherText} maxLength={120} onChange={(e:any)=>setOtherText(String(e.target.value||""))} autoFocus/>
      {other.kind==="diagnosis"&&<p className="text-xs text-muted-foreground">Descreva a falha encontrada, não o reparo a executar.</p>}
      <FToggle label="Salvar na lista deste equipamento" checked={saveToList} disabled={!canSaveOther||otherBusy} onChange={setSaveToList}/>
      {!canSaveOther&&<p className="text-xs text-muted-foreground">{isCustomTechnicalLabel(other.component)||isCustomTechnicalLabel(other.defect)?"Para salvar na lista, cadastre primeiro o componente e o defeito relacionados.":"Apenas usuários com permissão de cadastro podem salvar na lista."}</p>}
      {otherError&&<p role="alert" className="text-sm text-destructive">{otherError}</p>}
    </div>
  </AdminDialog>}
  {message&&<p role="alert" className="text-xs text-destructive">{message}</p>}
 </div>;
}
