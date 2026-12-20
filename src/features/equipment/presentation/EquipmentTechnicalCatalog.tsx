import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminDialog,BtnPrimary,BtnSecondary,Section} from "@/shared/ui/admin/AdminLayout";
import {FToggle,FInput} from "@/shared/ui/admin/AdminFormControls";
import {matchesAdminSearch} from "@/shared/ui/admin/AdminInlineSearch";
import {loadTechnicalCatalog,saveTechnicalCatalogEntry,technicalCatalogKey,type TechnicalCatalogEntry,type TechnicalCatalogKind,type TechnicalCatalogScope} from "../infrastructure/technical-catalog.repository";
import {systemErrorMessage} from "@/shared/domain/error-message";
const labels={diagnosis:"Diagnósticos",component:"Componentes",solution:"Soluções"};
const blank=(kind:TechnicalCatalogKind)=>({id:undefined as string|undefined,kind,label:"",is_active:true,requires_component:false});
export function EquipmentTechnicalCatalog({scope,canManage}:{scope:TechnicalCatalogScope;canManage:boolean}){
 const [kind,setKind]=useState<TechnicalCatalogKind>("diagnosis");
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
 return <Section title="Catálogo técnico" actions={canManage&&<AdminButton variant="tertiary" onClick={()=>{setError("");setDraft(blank(kind));}}>Novo</AdminButton>}>
  <div className="space-y-3">
   <div className="flex flex-wrap gap-2">{(Object.keys(labels) as TechnicalCatalogKind[]).map(k=><AdminButton key={k} variant={kind===k?"primary":"secondary"} onClick={()=>{setKind(k);setSearch("");}}>{labels[k]}</AdminButton>)}</div>
   <input className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" placeholder={"Pesquisar "+labels[kind].toLowerCase()} value={search} onChange={e=>setSearch(e.target.value)}/>
   {query.isPending?<p className="py-3 text-center text-xs text-muted-foreground">Consultando catálogo...</p>:query.isError?<p role="alert" className="text-sm text-destructive">Não foi possível carregar o catálogo. <button type="button" onClick={()=>void query.refetch()}>Tentar novamente</button></p>:
    <div className="max-h-80 overflow-auto divide-y divide-border">{rows.length?rows.map(item=><div key={item.id} className="flex items-center justify-between gap-3 py-2"><div className="min-w-0"><p className="text-sm font-medium">{item.label}</p><p className="text-xs text-muted-foreground">{item.source==="company"?"Empresa":item.source==="official"?"Union":"Padrão geral"}{!item.is_active?" · Inativo":""}{item.requires_component?" · Exige componente":""}</p></div>{canManage&&own(item)&&<AdminButton size="sm" variant="secondary" onClick={()=>{setError("");setDraft({id:item.id,kind:item.kind,label:item.label,is_active:item.is_active,requires_component:item.requires_component});}}>Editar</AdminButton>}</div>):<p className="py-4 text-center text-sm text-muted-foreground">Nenhuma opção encontrada.</p>}</div>}
  </div>
  {draft&&<AdminDialog open onClose={()=>{if(!saving)setDraft(null);}} title={draft.id?"Editar opção técnica":"Nova opção técnica"} footer={<div className="flex justify-end gap-2"><BtnSecondary disabled={saving} onClick={()=>setDraft(null)}>Cancelar</BtnSecondary><BtnPrimary loading={saving} disabled={!draft.label.trim()} onClick={()=>void save()}>Salvar</BtnPrimary></div>}><div className="space-y-3">
    <FInput label="Nome" value={draft.label} maxLength={120} onChange={(e:any)=>{const label=String(e.target.value);setDraft(d=>d?{...d,label}:d);}}/>
    {draft.kind==="solution"&&<FToggle label="Exigir componente" checked={draft.requires_component} onChange={requires_component=>setDraft(d=>d?{...d,requires_component}:d)}/>}
    <FToggle label="Ativo" checked={draft.is_active} onChange={is_active=>setDraft(d=>d?{...d,is_active}:d)}/>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </div></AdminDialog>}
 </Section>;
}
