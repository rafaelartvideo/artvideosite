import {CatalogSearchSelect} from "@/shared/ui/admin/CatalogCombobox";
import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminDialog,BtnPrimary,BtnSecondary,Section} from "@/shared/ui/admin/AdminLayout";
import {FToggle,FInput} from "@/shared/ui/admin/AdminFormControls";
import {matchesAdminSearch} from "@/shared/ui/admin/AdminInlineSearch";
import {loadTechnicalCatalog,saveTechnicalCatalogEntry,technicalCatalogKey,loadTechnicalRelations,saveTechnicalRelation,technicalRelationsKey,type TechnicalRelation,type TechnicalCatalogEntry,type TechnicalCatalogKind,type TechnicalCatalogScope} from "../infrastructure/technical-catalog.repository";
import {systemErrorMessage} from "@/shared/domain/error-message";
const labels={diagnosis:"Diagnósticos",component:"Componentes",solution:"Soluções",relations:"Relações"};
const blank=(kind:TechnicalCatalogKind)=>({id:undefined as string|undefined,kind,label:"",is_active:true,requires_component:false});
export function EquipmentTechnicalCatalog({scope,canManage}:{scope:TechnicalCatalogScope;canManage:boolean}){
 const [kind,setKind]=useState<TechnicalCatalogKind|"relations">("relations");
 const [search,setSearch]=useState("");
 const [draft,setDraft]=useState<ReturnType<typeof blank>|null>(null);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const queryClient=useQueryClient();
 const query=useQuery({queryKey:technicalCatalogKey(scope),queryFn:()=>loadTechnicalCatalog(scope),enabled:Boolean(scope.officialEquipmentId||scope.organizationId&&scope.equipmentTypeId),staleTime:60_000});
 const rows=(query.data||[]).filter(x=>x.kind===kind&&matchesAdminSearch(x.label,search));
 const own=(entry:TechnicalCatalogEntry)=>scope.officialEquipmentId?entry.source==="official":entry.source==="company";
 const save=async()=>{
  if(!draft||!canManage||saving||!draft.label.trim())return;
  setSaving(true);setError("");
  try{await saveTechnicalCatalogEntry(scope,draft);await queryClient.invalidateQueries({queryKey:["equipment","technical-catalog"]});setDraft(null);}
  catch(e){setError(systemErrorMessage(e));}finally{setSaving(false);}
 };
 return <Section title="Catálogo técnico" actions={canManage&&kind!=="relations"&&<AdminButton variant="tertiary" onClick={()=>{setError("");setDraft(blank(kind));}}>Novo</AdminButton>}>
  <div className="space-y-3">
   <div className="flex flex-wrap gap-2">{(Object.keys(labels) as (TechnicalCatalogKind|"relations")[]).map(k=><AdminButton key={k} variant={kind===k?"primary":"secondary"} onClick={()=>{setKind(k);setSearch("");}}>{labels[k]}</AdminButton>)}</div>
   {kind==="relations"?<EquipmentTechnicalRelations scope={scope} canManage={canManage} entries={query.data||[]}/>:<>
   <input className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" placeholder={"Pesquisar "+labels[kind].toLowerCase()} value={search} onChange={e=>setSearch(e.target.value)}/>
   {query.isPending?<p className="py-3 text-center text-xs text-muted-foreground">Consultando catálogo...</p>:query.isError?<p role="alert" className="text-sm text-destructive">Não foi possível carregar o catálogo. <button type="button" onClick={()=>void query.refetch()}>Tentar novamente</button></p>:
    <div className="max-h-80 overflow-auto divide-y divide-border">{rows.length?rows.map(item=><div key={item.id} className="flex items-center justify-between gap-3 py-2"><div className="min-w-0"><p className="text-sm font-medium">{item.label}</p><p className="text-xs text-muted-foreground">{item.source==="company"?"Empresa":item.source==="official"?"Union":"Padrão geral"}{!item.is_active?" · Inativo":""}{item.requires_component?" · Exige componente":""}</p></div>{canManage&&own(item)&&<AdminButton size="sm" variant="secondary" onClick={()=>{setError("");setDraft({id:item.id,kind:item.kind,label:item.label,is_active:item.is_active,requires_component:item.requires_component});}}>Editar</AdminButton>}</div>):<p className="py-4 text-center text-sm text-muted-foreground">Nenhuma opção encontrada.</p>}</div>}
   </>}
  </div>
  {draft&&<AdminDialog open onClose={()=>{if(!saving)setDraft(null);}} title={draft.id?"Editar opção técnica":"Nova opção técnica"} footer={<div className="flex justify-end gap-2"><BtnSecondary disabled={saving} onClick={()=>setDraft(null)}>Cancelar</BtnSecondary><BtnPrimary loading={saving} disabled={!draft.label.trim()} onClick={()=>void save()}>Salvar</BtnPrimary></div>}><div className="space-y-3">
    <FInput label="Nome" value={draft.label} maxLength={120} onChange={(e:any)=>{const label=String(e.target.value);setDraft(d=>d?{...d,label}:d);}}/>
    {draft.kind==="solution"&&<FToggle label="Exigir componente" checked={draft.requires_component} onChange={requires_component=>setDraft(d=>d?{...d,requires_component}:d)}/>}
    <FToggle label="Ativo" checked={draft.is_active} onChange={is_active=>setDraft(d=>d?{...d,is_active}:d)}/>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </div></AdminDialog>}
 </Section>;
}

function EquipmentTechnicalRelations({scope,canManage,entries}:{scope:TechnicalCatalogScope;canManage:boolean;entries:TechnicalCatalogEntry[]}){
 const queryClient=useQueryClient();
 const query=useQuery({queryKey:technicalRelationsKey(scope),queryFn:()=>loadTechnicalRelations(scope),staleTime:60_000});
 const [component,setComponent]=useState("");
 const [defect,setDefect]=useState("");
 const [action,setAction]=useState("");
 const [search,setSearch]=useState("");
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const options=(kind:TechnicalCatalogKind)=>entries.filter(e=>e.kind===kind&&e.is_active).sort((a,b)=>a.label.localeCompare(b.label,"pt-BR")).map(e=>({value:e.id,label:e.label}));
 const names=new Map(entries.map(e=>[e.id,e.label]));
 const rows=(query.data||[]).filter(r=>matchesAdminSearch([names.get(r.component_id),names.get(r.diagnosis_id),names.get(r.solution_id)].join(" "),search));
 const own=(r:TechnicalRelation)=>scope.officialEquipmentId?r.source==="official":r.source==="company";
 const save=async(r:Pick<TechnicalRelation,"component_id"|"diagnosis_id"|"solution_id"|"is_active">)=>{
  if(!canManage||busy)return;setBusy(true);setError("");
  try{await saveTechnicalRelation(scope,r);await queryClient.invalidateQueries({queryKey:["equipment","technical-catalog"]});}
  catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}
 };
 return <div className="space-y-3">
  {canManage&&<div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
   <CatalogSearchSelect ariaLabel="Componente" value={component} options={options("component")} placeholder="Componente" onValueChange={setComponent}/>
   <CatalogSearchSelect ariaLabel="Defeito" value={defect} options={options("diagnosis")} placeholder="Defeito" onValueChange={setDefect}/>
   <CatalogSearchSelect ariaLabel="Ação compatível" value={action} options={options("solution")} placeholder="Ação compatível" onValueChange={setAction}/>
   <AdminButton variant="tertiary" disabled={busy||!component||!defect||!action} onClick={()=>void save({component_id:component,diagnosis_id:defect,solution_id:action,is_active:true})}>Vincular</AdminButton>
  </div>}
  <input className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" placeholder="Pesquisar componente, defeito ou ação" value={search} onChange={e=>setSearch(e.target.value)}/>
  {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
  {query.isPending?<p className="text-center text-xs text-muted-foreground">Consultando relações...</p>:query.isError?<p role="alert" className="text-xs text-destructive">Não foi possível carregar as relações. <button type="button" onClick={()=>void query.refetch()}>Tentar novamente</button></p>:<div className="max-h-80 overflow-auto divide-y divide-border">
   {rows.map(r=><div key={r.id} className="flex items-center justify-between gap-2 py-2"><div className="min-w-0"><p className="text-sm font-medium">{names.get(r.component_id)} · {names.get(r.diagnosis_id)}</p><p className="text-xs text-muted-foreground">{names.get(r.solution_id)} · {r.source==="company"?"Empresa":r.source==="official"?"Union":"Padrão geral"}{!r.is_active?" · Inativa":""}</p></div>{canManage&&own(r)&&<AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void save({...r,is_active:!r.is_active})}>{r.is_active?"Desativar":"Ativar"}</AdminButton>}</div>)}
   {!rows.length&&<p className="py-4 text-center text-sm text-muted-foreground">Nenhuma relação encontrada.</p>}
  </div>}
 </div>;
}
