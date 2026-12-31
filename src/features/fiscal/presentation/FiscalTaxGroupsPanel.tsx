import {useEffect,useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Plus,Pencil,Archive,X,Check,Search} from "lucide-react";
import {AdminButton,AdminIconButton,Section} from "@/shared/ui/admin/AdminLayout";
import {AdminFieldLabel,AdminSelect,FInput,FSelect} from "@/shared/ui/admin/AdminFormControls";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";

type Model="55"|"65"|"NFSE";
type Profile={id:string|number;version:string|number;model:Model;catalogCode:string|null;label?:string};
type Group={id:string;name:string;profile_id:string|number;profile_version:string|number;revision:number;sessionCurrent:boolean};
type Target={id:string;name:string};
type Selected=Target&{catalogCode:string};
type Members={total:number;rows:(Target&{active:boolean;catalogCode:string|null;reviewRequired:boolean})[]};
type Link={target_id:string;profile_id:string|number;profile_version:string|number;catalog_code:string|null;sessionCurrent:boolean};
type Review={fingerprint:string;group:Group;mappings:{target_id:string;profile_label:string;catalog_code:string|null}[];existing:{target_id:string;profile_id:string|number;profile_version:string|number;catalog_code:string|null}[]};
const key=(p:Profile)=>JSON.stringify([p.id,p.version]);
const groupKey=(g:Group)=>JSON.stringify([g.profile_id,g.profile_version]);
const sameProfile=(p:Profile,g:Group)=>key(p)===groupKey(g);
export function FiscalTaxGroupsPanel({organizationId,model,environment,writeBusy,onWriteBusyChange,onEditingChange}:{organizationId:string;model:Model;environment:1|2;writeBusy:boolean;onWriteBusyChange:(v:boolean)=>void;onEditingChange?:(editing:boolean)=>void}){
 const qc=useQueryClient(),base=["fiscal-workspace",organizationId],scope={model,environment};
 const [memberPage,setMemberPage]=useState(1);
 const [groupId,setGroupId]=useState(""),[editing,setEditing]=useState(false),[name,setName]=useState(""),[profileKey,setProfileKey]=useState("");
 const [search,setSearch]=useState(""),[submitted,setSubmitted]=useState(""),[selected,setSelected]=useState<Selected[]>([]),[preview,setPreview]=useState<Review|null>(null),[confirmed,setConfirmed]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const lock=useRef(false),editorRef=useRef<HTMLDivElement>(null);
 const [fieldErrors,setFieldErrors]=useState<{name?:string;profile?:string}>({});
 useEffect(()=>{onEditingChange?.(editing);return()=>onEditingChange?.(false);},[editing,onEditingChange]);
 useEffect(()=>{if(editing)editorRef.current?.scrollIntoView({block:"start",behavior:"smooth"});},[editing]);
 useEffect(()=>{const timer=window.setTimeout(()=>setSubmitted(search.trim()),350);return()=>window.clearTimeout(timer);},[search]);
 const groups=useQuery({queryKey:[...base,"tax-groups",model,environment],queryFn:()=>fiscalWorkspaceCall<Group[]>("tax_group_list",organizationId,scope),retry:false,staleTime:15000});
 const profiles=useQuery({queryKey:[...base,"profiles",environment],queryFn:()=>fiscalWorkspaceCall<{profiles:Profile[]}>("fiscal_profile_catalog",organizationId,{environment}),retry:false,staleTime:30000,refetchOnWindowFocus:false});
 const targets=useQuery({queryKey:[...base,"catalog",model,submitted],queryFn:()=>fiscalWorkspaceCall<Target[]>("catalog_search",organizationId,{model,search:submitted}),enabled:submitted.length>=2,retry:false,staleTime:15000});
 const links=useQuery({queryKey:[...base,"links",model,environment],queryFn:()=>fiscalWorkspaceCall<Link[]>("catalog_links",organizationId,scope),retry:false,staleTime:15000});
 const all=(profiles.data?.profiles??[]).filter(p=>p.model===model);
 const unique=[...new Map(all.map(p=>[key(p),p])).values()];
 const group=groups.data?.find(g=>g.id===groupId);
 const members=useQuery({queryKey:[...base,"tax-group-members",model,environment,groupId,memberPage],queryFn:()=>fiscalWorkspaceCall<Members>("tax_group_members",organizationId,{...scope,groupId,page:memberPage,limit:25}),enabled:!!group&&!editing,retry:false,staleTime:15000});
 const codes=[...new Map(all.filter(p=>group&&sameProfile(p,group)&&p.catalogCode!==null).map(p=>[p.catalogCode!,p])).values()];
 const ready=!!group&&group.sessionCurrent&&all.some(p=>sameProfile(p,group));
 const disabled=busy||writeBusy;
 const resetReview=()=>{setPreview(null);setConfirmed(false);};
 const resetSelection=()=>{setSelected([]);setSearch("");setSubmitted("");resetReview();};
 const changeGroup=(id:string)=>{setMemberPage(1);setGroupId(id);setEditing(false);resetSelection();setError("");setNotice("");};
 const startEdit=(g?:Group)=>{setFieldErrors({});setEditing(true);setGroupId(g?.id??"");setName(g?.name??"");setProfileKey(g?groupKey(g):unique.length===1?key(unique[0]):"");resetSelection();setError("");setNotice("");};
 const run=async(fn:()=>Promise<void>,writing=false)=>{
  if(lock.current||disabled)return;
  lock.current=true;setBusy(true);setError("");setNotice("");if(writing)onWriteBusyChange(true);
  try{await fn();}catch(e){resetReview();setError(e instanceof Error?e.message:"Não foi possível concluir.");}finally{lock.current=false;setBusy(false);if(writing)onWriteBusyChange(false);}
 };
 const refresh=()=>qc.invalidateQueries({queryKey:base});
 const save=()=>{const found={name:!name.trim()?"Informe o nome do grupo.":undefined,profile:!unique.some(p=>key(p)===profileKey)?"Selecione um perfil fiscal vigente.":undefined};setFieldErrors(found);if(found.name||found.profile)return;void run(async()=>{
  const p=unique.find(p=>key(p)===profileKey);
  if(!p||!name.trim())return;
  const saved=await fiscalWorkspaceCall<Group>("tax_group_save",organizationId,{...scope,name:name.trim(),profileId:p.id,profileVersion:p.version,confirm:true,...(group?{groupId:group.id,expectedVersion:group.revision}:{})});
  setGroupId(saved.id);setEditing(false);resetSelection();await refresh();setNotice("Grupo salvo. Revise e reaplique o perfil aos membros se necessário; os vínculos anteriores não foram alterados.");
 },true);};
 const archive=()=>{if(!group||!window.confirm("Arquivar este grupo? Os vínculos fiscais já aplicados permanecerão."))return;void run(async()=>{await fiscalWorkspaceCall("tax_group_archive",organizationId,{...scope,groupId:group.id,expectedVersion:group.revision,confirm:true});changeGroup("");await refresh();setNotice("Grupo arquivado.");},true);};
 const withKnownCode=(t:Target):Selected=>{
  // Reuse only the item's own already-linked code, from this company/model/environment.
  const link=links.data?.find(l=>l.target_id===t.id&&l.sessionCurrent&&group&&l.profile_id===group.profile_id&&l.profile_version===group.profile_version);
  return {...t,catalogCode:link?.catalog_code&&codes.some(p=>p.catalogCode===link.catalog_code)?link.catalog_code:""};
 };
 const toggle=(t:Target)=>{resetReview();setSelected(s=>s.some(x=>x.id===t.id)?s.filter(x=>x.id!==t.id):s.length<100?[...s,withKnownCode(t)]:s);};
 const selectResults=()=>{resetReview();setSelected(s=>[...s,...(targets.data??[]).filter(t=>!s.some(x=>x.id===t.id)).slice(0,100-s.length).map(withKnownCode)]);};
 const payload=()=>({ ...scope,groupId:group!.id,expectedVersion:group!.revision,mappings:selected.map(t=>({targetId:t.id,...(model==="NFSE"?{}:{catalogCode:t.catalogCode})})) });
 const canPreview=ready&&selected.length>0&&(model==="NFSE"||selected.every(t=>codes.some(p=>p.catalogCode===t.catalogCode)))&&!profiles.isFetching;
 const review=()=>void run(async()=>{if(!canPreview)return;resetReview();setPreview(await fiscalWorkspaceCall<Review>("tax_group_preview",organizationId,payload()));});
 const apply=()=>void run(async()=>{if(!preview||!confirmed||!canPreview)return;const r=await fiscalWorkspaceCall<{saved:number}>("tax_group_apply",organizationId,{...payload(),requestKey:preview.fingerprint,confirm:true});resetSelection();await refresh();setNotice(r.saved+" vínculos fiscais atualizados.");},true);
 return <Section title="Grupos tributários" actions={<AdminButton size="sm" variant="tertiary" disabled={disabled} onClick={()=>startEdit()}><Plus size={15}/> Novo grupo</AdminButton>} contentClassName="space-y-3">
  <p className="text-xs text-muted-foreground">Reutilize um perfil fiscal vigente em vários cadastros. Confira o código de cada produto; os vínculos alimentam a emissão sem repetir a configuração.</p>
  {groups.isError&&<p role="alert" className="text-sm text-destructive">{groups.error.message}</p>}
  {profiles.isError&&<p role="alert" className="text-sm text-destructive">{profiles.error.message}</p>}
  {!editing?<div className="flex items-end gap-2"><div className="min-w-0 flex-1"><AdminFieldLabel label="Grupo"/><AdminSelect ariaLabel="Grupo tributário" value={groupId} loading={groups.isFetching} disabled={disabled} options={[{value:"",label:"Selecione um grupo"},...(groups.data??[]).map(g=>({value:g.id,label:g.name+(g.sessionCurrent?"":" · Revisar")}))]} onValueChange={changeGroup}/></div>{group&&<><AdminIconButton variant="tertiary" ariaLabel="Editar grupo" title="Editar grupo" disabled={disabled} onClick={()=>startEdit(group)}><Pencil size={15}/></AdminIconButton><AdminIconButton ariaLabel="Arquivar grupo" title="Arquivar grupo" variant="quaternary" disabled={disabled} onClick={archive}><Archive size={15}/></AdminIconButton></>}</div>:<div ref={editorRef} className="scroll-mt-4 space-y-3 border-t border-border pt-4"><h3 className="text-base font-semibold">{group?"Editar grupo":"Novo grupo"}</h3><div className="grid items-start gap-3 sm:grid-cols-2"><FInput label="Nome do grupo" required value={name} maxLength={100} error={fieldErrors.name} disabled={disabled} onChange={e=>{setName(e.target.value);setFieldErrors(v=>({...v,name:undefined}));}}/><FSelect label="Perfil fiscal" required value={profileKey} error={fieldErrors.profile} loading={profiles.isFetching} disabled={disabled} options={[{value:"",label:"Selecione o perfil"},...unique.map(p=>({value:key(p),label:(p.label||String(p.id))+" · v"+p.version}))]} onChange={(e:{target:{value:string}})=>{setProfileKey(e.target.value);setFieldErrors(v=>({...v,profile:undefined}));}}/></div><div className="flex justify-end gap-2"><AdminButton variant="secondary" size="sm" disabled={disabled} onClick={()=>setEditing(false)}><X size={15}/> Cancelar</AdminButton><AdminButton size="sm" variant="tertiary" disabled={disabled||profiles.isFetching} onClick={save}><Check size={15}/> Salvar grupo</AdminButton></div></div>}
  {!editing&&group&&<>{members.isError&&<p role="alert" className="text-xs text-destructive">{members.error.message}</p>}{members.isSuccess&&<div className="space-y-2 rounded-lg border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium">{members.data.total} cadastros associados</p><AdminButton size="sm" variant="secondary" disabled={disabled||!ready||!members.data.rows.some(r=>r.active)||selected.length>=100} onClick={()=>{resetReview();setSelected(s=>[...s,...members.data.rows.filter(r=>r.active&&!s.some(x=>x.id===r.id)).slice(0,100-s.length).map(r=>({id:r.id,name:r.name,catalogCode:r.catalogCode&&codes.some(p=>p.catalogCode===r.catalogCode)?r.catalogCode:""}))]);}}>Selecionar membros da página</AdminButton></div>{members.data.rows.map(r=><div key={r.id} className="flex justify-between gap-2 border-t border-border pt-2 text-xs"><span>{r.name}{r.catalogCode?" · "+r.catalogCode:""}</span><span className="text-muted-foreground">{!r.active?"Inativo":r.reviewRequired?"Revisar vínculo":"Associado"}</span></div>)}{members.data.total>25&&<div className="flex justify-end gap-2"><AdminButton size="sm" variant="tertiary" disabled={disabled||memberPage===1} onClick={()=>setMemberPage(p=>p-1)}>Anterior</AdminButton><span className="self-center text-xs">{memberPage}</span><AdminButton size="sm" variant="ghost" disabled={disabled||memberPage*25>=members.data.total} onClick={()=>setMemberPage(p=>p+1)}>Próxima</AdminButton></div>}<p className="text-xs text-muted-foreground">Os membros ficam associados ao grupo. Alterar o grupo não modifica a tributação dos itens sem nova conferência.</p></div>}{!ready?<p className="text-xs text-destructive">Revise o perfil do grupo antes de aplicar novos vínculos.</p>:<>
   <form className="flex items-end gap-2" onSubmit={e=>{e.preventDefault();if(disabled||search.trim().length<2)return;setSubmitted(search.trim());if(submitted===search.trim())void targets.refetch();}}><div className="min-w-0 flex-1"><FInput label={model==="NFSE"?"Buscar serviços":"Buscar produtos"} value={search} maxLength={80} loading={targets.isFetching} error={targets.isError?targets.error.message:undefined} disabled={disabled} onChange={e=>setSearch(e.target.value)}/></div><AdminButton variant="secondary" type="submit" disabled={disabled||search.trim().length<2||targets.isFetching}><Search size={15}/> Buscar</AdminButton></form>
   {targets.isSuccess&&<><div className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{targets.data.length} resultados</span><AdminButton size="sm" variant="ghost" disabled={disabled||selected.length>=100||!targets.data.some(t=>!selected.some(x=>x.id===t.id))} onClick={selectResults}>Selecionar resultados</AdminButton></div><div className="max-h-40 overflow-y-auto rounded-lg border border-border">{targets.data.length?targets.data.map(t=><label key={t.id} className="flex items-center gap-2 border-b border-border p-2 text-sm last:border-0"><input type="checkbox" checked={selected.some(x=>x.id===t.id)} disabled={disabled||selected.length>=100&&!selected.some(x=>x.id===t.id)} onChange={()=>toggle(t)}/>{t.name}</label>):<p className="p-3 text-center text-xs text-muted-foreground">Nenhum cadastro encontrado.</p>}</div></>}
   {selected.length>0&&<div className="space-y-2"><div className="flex items-center justify-between"><p className="text-sm font-semibold">{selected.length} selecionados</p><AdminButton size="sm" variant="ghost" disabled={disabled} onClick={resetSelection}>Limpar</AdminButton></div>{selected.map(t=><div key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-border p-2"><div className="min-w-0 space-y-1"><p className="break-words text-sm">{t.name}</p>{model!=="NFSE"&&<AdminSelect ariaLabel={"Código fiscal de "+t.name} value={t.catalogCode} disabled={disabled} options={[{value:"",label:"Selecione o código do produto"},...codes.map(p=>({value:p.catalogCode!,label:p.catalogCode!+" · "+(p.label||"Perfil fiscal")}))]} onValueChange={v=>{resetReview();setSelected(s=>s.map(x=>x.id===t.id?{...x,catalogCode:v}:x));}}/>}</div><AdminIconButton ariaLabel={"Remover "+t.name} variant="ghost" disabled={disabled} onClick={()=>toggle(t)}><X size={15}/></AdminIconButton></div>)}<div className="flex justify-end"><AdminButton size="sm" variant="secondary" disabled={disabled||!canPreview} onClick={review}>Conferir vínculos</AdminButton></div></div>}
   {preview&&<div className="space-y-2 rounded-lg border border-border p-3"><p className="text-sm font-semibold">Conferência de {preview.mappings.length} vínculos</p><div className="max-h-48 overflow-y-auto divide-y divide-border">{preview.mappings.map(m=><div key={m.target_id} className="py-2 text-xs"><p className="font-medium">{selected.find(t=>t.id===m.target_id)?.name}</p><p className="text-muted-foreground">{m.profile_label}{m.catalog_code?" · "+m.catalog_code:""}</p>{preview.existing.some(e=>e.target_id===m.target_id)&&<p className="text-amber-600 dark:text-amber-400">Substitui vínculo existente</p>}</div>)}</div><label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmed} disabled={disabled} onChange={e=>setConfirmed(e.target.checked)}/>Conferi os perfis e códigos fiscais destes cadastros.</label><div className="flex justify-end"><AdminButton variant="tertiary" size="sm" disabled={disabled||!confirmed||!canPreview} onClick={apply}><Check size={15}/> Aplicar vínculos</AdminButton></div></div>}
  </>}</>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
 </Section>;
}
