import { useState,useEffect,useRef,type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { ChevronLeft,ChevronRight,StickyNote,Plus,Pin,PinOff,Check,RotateCcw,Pencil,Trash2,X,LoaderCircle,Move,Grip,Minus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { AdminDialog,AdminButton,AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { INPUT } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { queryKeys } from "@/infrastructure/query/query-keys";

const COLORS={yellow:"#fff3b0",blue:"#dbeafe",green:"#dcfce7",pink:"#fce7f3",purple:"#ede9fe",gray:"#e5e7eb"} as const;
type Color=keyof typeof COLORS;
type Target={id:string;label:string};
type Note={id:string;owner_id:string;note_date:string;content:string|null;color:Color;pinned:boolean;completed:boolean;x:number|null;y:number|null;width:number;height:number;entity_record_id:string|null;order_history_note_id:string|null;entity_record:{content:string;entity_id:string;entity:{name:string}|null}|null;order_note:{content:string;service_order_id:string;order:{os_number:string}|null}|null};
type Patch=Partial<Pick<Note,"content"|"color"|"pinned"|"completed"|"x"|"y"|"width"|"height"|"note_date">>;
const SELECT="id,owner_id,note_date,content,color,pinned,completed,x,y,width,height,entity_record_id,order_history_note_id,entity_record:entity_records!crm_daily_notes_entity_record_id_fkey(content,entity_id,entity:entities!entity_records_entity_organization_fkey(name)),order_note:service_order_history_notes!crm_daily_notes_order_history_note_id_fkey(content,service_order_id,order:service_orders!service_order_history_notes_service_order_id_fkey(os_number))";
const localDay=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const shiftDay=(day:string,offset:number)=>{const d=new Date(day+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);};
const dayLabel=(day:string)=>day===localDay()?"Hoje":new Intl.DateTimeFormat("pt-BR",{weekday:"long",day:"2-digit",month:"long",timeZone:"UTC"}).format(new Date(day+"T12:00:00Z"));
const body=(n:Note)=>n.content??n.entity_record?.content??n.order_note?.content??"Registro indisponível.";
const linkLabel=(n:Note)=>n.entity_record?"Cadastro · "+(n.entity_record.entity?.name||"Registro vinculado"):n.order_note?"OS "+(n.order_note.order?.os_number||"vinculada")+" · Histórico":"Nota pessoal";
const linked=(n:Note)=>Boolean(n.entity_record_id||n.order_history_note_id);
const err=(e:unknown)=>notifyAdmin(systemErrorMessage(e,"Não foi possível salvar a nota."),"error");

function FloatingNote({note,index,onPatch,onEdit}:{note:Note;index:number;onPatch:(id:string,patch:Patch)=>void;onEdit:()=>void}){
 const clamp=(x:number,y:number,w:number,h:number)=>({x:Math.max(0,Math.min(x,window.innerWidth-w-8)),y:Math.max(0,Math.min(y,window.innerHeight-h-8))});
 const [viewport,setViewport]=useState({w:window.innerWidth,h:window.innerHeight});
 const w=Math.min(note.width,Math.max(220,viewport.w-16)),h=Math.min(note.height,Math.max(140,viewport.h-16));
 const initial=()=>({...clamp(note.x??viewport.w-w-24-index*24,note.y??100+index*24,w,h),width:w,height:h});
 const [rect,setRect]=useState(initial);
 const [minimized,setMinimized]=useState(false);
 const drag=useRef<{pointer:number;startX:number;startY:number;rect:typeof rect;resize:boolean}|null>(null);
 const currentRect=useRef(rect);currentRect.current=rect;
 useEffect(()=>{const resize=()=>setViewport({w:window.innerWidth,h:window.innerHeight});window.addEventListener("resize",resize);return()=>window.removeEventListener("resize",resize);},[]);
 useEffect(()=>{if(!drag.current)setRect(initial());},[note.x,note.y,note.width,note.height,viewport.w,viewport.h,index]);
 const begin=(e:PointerEvent<HTMLElement>,resize=false)=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);drag.current={pointer:e.pointerId,startX:e.clientX,startY:e.clientY,rect:currentRect.current,resize};};
 const move=(e:PointerEvent<HTMLElement>)=>{const d=drag.current;if(!d||d.pointer!==e.pointerId)return;const dx=e.clientX-d.startX,dy=e.clientY-d.startY;const r=d.rect;const next=d.resize?{...r,width:Math.max(220,Math.min(640,viewport.w-r.x-8,r.width+dx)),height:Math.max(140,Math.min(640,viewport.h-r.y-8,r.height+dy))}:{...r,...clamp(r.x+dx,r.y+dy,r.width,minimized?46:r.height)};currentRect.current=next;setRect(next);};
 const end=(e:PointerEvent<HTMLElement>)=>{if(drag.current?.pointer!==e.pointerId)return;drag.current=null;const r=currentRect.current;onPatch(note.id,{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)});};
 return createPortal(<section aria-label="Nota fixada" className="fixed z-[75] flex flex-col overflow-hidden rounded-lg border border-black/10 text-slate-800 shadow-xl" style={{left:rect.x,top:rect.y,width:rect.width,height:minimized?46:rect.height,backgroundColor:COLORS[note.color]}}>
  <div className="flex shrink-0 items-center gap-1 border-b border-black/10 px-2 py-1">
   <div onPointerDown={beginDrag} onPointerMove={move} onPointerUp={end} onPointerCancel={end} className="flex min-w-0 flex-1 touch-none cursor-move items-center gap-1.5 py-1 font-semibold text-xs"><Move size={15}/><span className="truncate">{linkLabel(note)}</span></div>
   <button type="button" title="Minimizar ou expandir" aria-label="Minimizar ou expandir nota" onClick={()=>setMinimized(v=>!v)} className="rounded p-1.5 hover:bg-black/10"><Minus size={15}/></button>
   <button type="button" title="Desafixar" aria-label="Desafixar nota" onClick={()=>onPatch(note.id,{pinned:false})} className="rounded p-1.5 hover:bg-black/10"><PinOff size={15}/></button>
  </div>
  {!minimized&&<><p className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-3 py-2 text-sm">{body(note)}</p>
   <div className="flex shrink-0 items-center justify-end gap-1 px-2 pb-2">
    <span className="mr-auto text-[10px] opacity-70">{note.note_date.split("-").reverse().join("/")}</span>
    {!linked(note)&&<button type="button" aria-label="Editar nota" title="Editar" onClick={onEdit} className="rounded p-1.5 hover:bg-black/10"><Pencil size={14}/></button>}
    <button type="button" aria-label="Concluir nota" title="Concluir" onClick={()=>onPatch(note.id,{completed:true,pinned:false})} className="rounded p-1.5 hover:bg-black/10"><Check size={16}/></button>
    <button type="button" aria-label="Redimensionar nota" title="Arraste para redimensionar" onPointerDown={e=>begin(e,true)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} className="touch-none cursor-se-resize rounded p-1.5 hover:bg-black/10"><Grip size={14}/></button>
   </div></>}
 </section>,document.body);
 function beginDrag(e:PointerEvent<HTMLElement>){begin(e);}
}

export function AttendanceDailyNotes({organizationId}:{organizationId:string}){
 const {user,hasPermission}=useAuth();
 const uid=user?.id||"";
 const client=useQueryClient();
 const [open,setOpen]=useState(false);
 const [day,setDay]=useState(localDay);
 const [editor,setEditor]=useState<"new"|Note|null>(null);
 const [text,setText]=useState("");
 const [color,setColor]=useState<Color>("yellow");
 const [pin,setPin]=useState(false);
 const [kind,setKind]=useState<"personal"|"entity"|"order">("personal");
 const [term,setTerm]=useState("");
 const [debounced,setDebounced]=useState("");
 const [target,setTarget]=useState<Target|null>(null);
 const [busy,setBusy]=useState(false);
 const [confirm,setConfirm]=useState<Note|null>(null);
 const gate=useRef(false);
 const key=["crm-daily-notes",organizationId,uid,day];
 const prefix=key.slice(0,3);
 const notesQuery=useQuery({queryKey:key,enabled:Boolean(uid&&organizationId),staleTime:30000,placeholderData:previous=>previous,queryFn:async()=>{
  const {data,error}=await supabase.from("crm_daily_notes").select(SELECT).eq("organization_id",organizationId).eq("owner_id",uid).or("note_date.eq."+day+",and(pinned.eq.true,completed.eq.false)").order("created_at",{ascending:false});
  if(error)throw error;
  return (data||[]) as unknown as Note[];
 }});
 const notes=notesQuery.data||[];
 const today=notes.filter(n=>n.note_date===day);
 const pinned=notes.filter(n=>n.pinned&&!n.completed);
 const canEntity=hasPermission("registrations.records.create");
 const canOrder=hasPermission("orders.history.create")&&hasPermission("orders.view")&&hasPermission("orders.section.history");
 useEffect(()=>{const t=window.setTimeout(()=>setDebounced(term.trim()),350);return()=>window.clearTimeout(t);},[term]);
 const lookup=useQuery({queryKey:["crm-daily-note-target",organizationId,uid,kind,debounced],enabled:Boolean(editor&&kind!=="personal"&&!target&&debounced.length>=(kind==="order"?1:2)&&term.trim()===debounced),staleTime:30000,queryFn:async()=>{
  const s=debounced.replace(/[%_*\\]/g,"").trim();
  if(!s)return [];
  if(kind==="entity"){
   const {data,error}=await supabase.from("entities").select("id,name").eq("organization_id",organizationId).ilike("name","%"+s+"%").order("name").limit(12);
   if(error)throw error;return (data||[]).map(row=>({id:String(row.id),label:String(row.name)}));
  }
  const {data,error}=await supabase.from("service_orders").select("id,os_number").eq("organization_id",organizationId).ilike("os_number","%"+s+"%").limit(12);
  if(error)throw error;return (data||[]).map(row=>({id:String(row.id),label:"OS "+String(row.os_number)}));
 }});
 const begin=(note:Note|"new"="new")=>{if(note!=="new")setDay(note.note_date);setEditor(note);setText(note==="new"?"":body(note));setColor(note==="new"?"yellow":note.color);setPin(note!=="new"&&note.pinned);setKind("personal");setTerm("");setDebounced("");setTarget(null);setOpen(true);};
 const patch=async(id:string,changes:Patch)=>{
  await client.cancelQueries({queryKey:prefix});
  // Only patch the specific fields; never overwrite record content on movement.
  const snapshots=client.getQueriesData<Note[]>({queryKey:prefix});
  client.setQueriesData<Note[]>({queryKey:prefix},old=>old?.map(n=>n.id===id?{...n,...changes}:n));
  try{const {data,error}=await supabase.from("crm_daily_notes").update(changes).eq("id",id).eq("organization_id",organizationId).eq("owner_id",uid).select("id").maybeSingle();if(error||!data)throw error||Error("Nota indisponível.");}
  catch(e){for(const [k,old] of snapshots)client.setQueryData<Note[]>(k,current=>current?.map(n=>n.id===id?(old?.find(x=>x.id===id)||n):n));err(e);}
  finally{void client.invalidateQueries({queryKey:prefix});}
 };
 const save=async()=>{
  if(!editor||!text.trim()||gate.current||(editor==="new"&&kind!=="personal"&&!target))return;
  gate.current=true;setBusy(true);
  try{
   if(editor==="new"){
    const {error}=await supabase.rpc("create_crm_daily_note_v1",{p_organization_id:organizationId,p_note_date:day,p_content:text.trim(),p_color:color,p_pinned:pin,p_entity_id:kind==="entity"?target?.id:null,p_order_id:kind==="order"?target?.id:null});
    if(error)throw error;
    if(kind==="entity"&&target)void client.invalidateQueries({queryKey:queryKeys.registrations.records(organizationId,target.id)});
    if(kind==="order")void client.invalidateQueries({queryKey:["orders"]});
   }else{
    const {data,error}=await supabase.from("crm_daily_notes").update({content:text.trim(),color,pinned:pin}).eq("organization_id",organizationId).eq("owner_id",uid).eq("id",editor.id).select("id").maybeSingle();
    if(error||!data)throw error||Error("Nota indisponível.");
   }
   setEditor(null);await client.invalidateQueries({queryKey:prefix});
  }catch(e){err(e);}finally{gate.current=false;setBusy(false);}
 };
 const remove=async()=>{
  if(!confirm||gate.current)return;gate.current=true;setBusy(true);
  try{const {error}=await supabase.from("crm_daily_notes").delete().eq("organization_id",organizationId).eq("owner_id",uid).eq("id",confirm.id);if(error)throw error;setConfirm(null);await client.invalidateQueries({queryKey:prefix});}catch(e){err(e);}finally{gate.current=false;setBusy(false);}
 };
 if(!uid)return null;
 return <>
  <AdminButton variant="secondary" onClick={()=>{setDay(localDay());setOpen(true);}} title="Notas do dia"><StickyNote size={17}/><span className="hidden sm:inline">Notas</span>{pinned.length>0&&<span className="rounded-full bg-primary/10 px-1.5 text-xs text-primary">{pinned.length}</span>}</AdminButton>
  {pinned.map((note,i)=><FloatingNote key={note.id} note={note} index={i} onPatch={patch} onEdit={()=>begin(note)}/>)}
  {open&&<AdminDialog open onClose={()=>{if(!busy){setOpen(false);setEditor(null);}}} title="Notas do dia" description="Suas notas de trabalho por data. Gestores autorizados podem consultá-las." className="max-w-3xl" bodyClassName="min-h-[320px]" footer={<div className="flex flex-wrap justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>{if(editor)setEditor(null);else setOpen(false);}}>{editor?"Voltar":"Fechar"}</AdminButton>{editor?<AdminButton loading={busy} disabled={busy||!text.trim()||(kind!=="personal"&&!target)} onClick={()=>void save()}>Salvar nota</AdminButton>:<AdminButton onClick={()=>begin()}><Plus size={16}/> Nova nota</AdminButton>}</div>}>
   {!editor&&<div className="mb-3 flex justify-end"><TeamDailyNotesButton organizationId={organizationId}/></div>}
   <div className="mb-4 flex flex-wrap items-center justify-center gap-2 rounded-lg border border-border bg-muted/30 p-2">
    <AdminIconButton ariaLabel="Dia anterior" disabled={Boolean(editor)} onClick={()=>setDay(d=>shiftDay(d,-1))}><ChevronLeft size={17}/></AdminIconButton>
    <div className="min-w-[150px] text-center"><div className="text-sm font-semibold capitalize">{dayLabel(day)}</div><input aria-label="Data das notas" className="max-w-full bg-transparent text-center text-xs text-muted-foreground" type="date" disabled={Boolean(editor)} value={day} onChange={e=>{if(e.target.value)setDay(e.target.value);}}/></div>
    <AdminIconButton ariaLabel="Próximo dia" disabled={Boolean(editor)} onClick={()=>setDay(d=>shiftDay(d,1))}><ChevronRight size={17}/></AdminIconButton>
    <AdminButton size="sm" variant="secondary" disabled={Boolean(editor)} onClick={()=>setDay(localDay())}>Hoje</AdminButton>
   </div>
   {editor?<div className="space-y-3">
    <label className="block text-sm font-semibold">Nota<textarea autoFocus rows={5} maxLength={2000} className={INPUT+" mt-1 h-auto min-h-32 w-full resize-y"} value={text} onChange={e=>setText(e.target.value)}/></label>
    {editor==="new"&&<><label className="block text-sm font-semibold">Vínculo<select className={INPUT+" mt-1 w-full"} value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setTarget(null);setTerm("");setDebounced("");}}><option value="personal">Nota pessoal</option>{canEntity&&<option value="entity">Cadastro</option>}{canOrder&&<option value="order">Ordem de serviço</option>}</select></label>
     {kind!=="personal"&&<div className="space-y-2"><label className="block text-xs font-semibold">{kind==="entity"?"Buscar cadastro":"Buscar número da OS"}</label>{target?<div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">{target.label}<button type="button" aria-label="Remover vínculo" onClick={()=>{setTarget(null);setTerm("");}}><X size={16}/></button></div>:<><div className="relative"><input className={INPUT+" w-full pr-10"} placeholder={kind==="entity"?"Nome do cadastro":"Número da OS"} value={term} onChange={e=>setTerm(e.target.value)}/>{lookup.isFetching&&<LoaderCircle size={16} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-primary"/>}</div>{lookup.isError?<p className="text-xs text-destructive">Não foi possível consultar. <button onClick={()=>void lookup.refetch()} className="underline">Tentar novamente</button></p>:!lookup.isFetching&&term.trim()===debounced&&debounced.length>=(kind==="order"?1:2)&&<div className="max-h-36 overflow-auto rounded-md border border-border">{lookup.data?.length?lookup.data.map(t=><button type="button" key={t.id} onClick={()=>setTarget(t)} className="block w-full px-3 py-2 text-left text-sm hover:bg-muted">{t.label}</button>):<p className="p-2 text-xs text-muted-foreground">Nenhum resultado.</p>}</div>}</>}
      <p className="text-xs text-muted-foreground">O texto será salvo somente no {kind==="entity"?"registro do cadastro":"histórico da OS"}. A nota do dia guardará apenas o vínculo.</p></div>}</>}
    <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold">Cor</span>{Object.entries(COLORS).map(([k,v])=><button key={k} type="button" aria-label={"Cor "+k} aria-pressed={color===k} onClick={()=>setColor(k as Color)} className="grid size-8 place-items-center rounded-full border border-black/15 text-slate-800" style={{background:v}}>{color===k&&<Check size={16}/>}</button>)}<label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" checked={pin} onChange={e=>setPin(e.target.checked)} className="accent-primary"/> Fixar na tela</label></div>
   </div>:notesQuery.isPending||notesQuery.isPlaceholderData?<div role="status" className="py-12 text-center text-sm text-muted-foreground">Carregando notas...</div>:notesQuery.isError?<div className="py-8 text-center text-sm text-destructive">Não foi possível carregar as notas. <button onClick={()=>void notesQuery.refetch()} className="underline">Tentar novamente</button></div>:!today.length?<div className="grid min-h-48 place-items-center text-sm text-muted-foreground">Nenhuma nota nesta data.</div>:<div className="grid gap-3 sm:grid-cols-2">{today.map(note=><article key={note.id} className={"flex min-h-36 flex-col rounded-lg border border-black/10 p-3 text-slate-800 "+(note.completed?"opacity-60":"")} style={{backgroundColor:COLORS[note.color]}}>
    <div className="flex items-center gap-2 text-xs font-semibold"><span className="min-w-0 flex-1 truncate">{linkLabel(note)}</span>{note.completed&&<span>Concluída</span>}</div>
    <p className="my-2 flex-1 whitespace-pre-wrap break-words text-sm">{body(note)}</p>
    <div className="flex flex-wrap items-center justify-end gap-1">
     {!note.completed&&<button type="button" aria-label={note.pinned?"Desafixar":"Fixar"} title={note.pinned?"Desafixar":"Fixar"} onClick={()=>void patch(note.id,{pinned:!note.pinned})} className="rounded p-2 hover:bg-black/10">{note.pinned?<PinOff size={16}/>:<Pin size={16}/>}</button>}
     {!linked(note)&&!note.completed&&<button type="button" aria-label="Editar" title="Editar" onClick={()=>begin(note)} className="rounded p-2 hover:bg-black/10"><Pencil size={16}/></button>}
     <button type="button" aria-label={note.completed?"Reabrir":"Concluir"} title={note.completed?"Reabrir":"Concluir"} onClick={()=>void patch(note.id,{completed:!note.completed,pinned:false})} className="rounded p-2 hover:bg-black/10">{note.completed?<RotateCcw size={16}/>:<Check size={16}/>}</button>
     <button type="button" aria-label="Remover da agenda" title="Remover da agenda" onClick={()=>setConfirm(note)} className="rounded p-2 hover:bg-black/10"><Trash2 size={16}/></button>
    </div></article>)}</div>}
  </AdminDialog>}
  {confirm&&<AdminDialog open title="Remover nota" className="max-w-sm" onClose={()=>{if(!busy)setConfirm(null);}} footer={<><AdminButton variant="secondary" disabled={busy} onClick={()=>setConfirm(null)}>Cancelar</AdminButton><AdminButton variant="danger" loading={busy} onClick={()=>void remove()}>Remover</AdminButton></>}><p className="text-sm">{linked(confirm)?"A nota será removida apenas da agenda. O registro original continuará no cadastro ou na OS.":"Remover esta nota pessoal da agenda?"}</p></AdminDialog>}
 </>;
}

/** A mesma agenda em modo de consulta. A autorização real é verificada no banco. */
export function TeamDailyNotesButton({organizationId,operatorId,operatorName,compact=false}:{organizationId:string;operatorId?:string|null;operatorName?:string;compact?:boolean}){
 const {user,activeOrganizationId}=useAuth();
 const [open,setOpen]=useState(false);
 const access=useQuery({queryKey:["crm-daily-notes-manager-access",organizationId,user?.id],enabled:Boolean(user?.id&&organizationId&&organizationId===activeOrganizationId),staleTime:30_000,retry:false,queryFn:async()=>{
  const {data,error}=await supabase.rpc("can_view_team_daily_notes_v1",{p_organization_id:organizationId});if(error)throw error;return data===true;
 }});
 if(!access.data||organizationId!==activeOrganizationId)return null;
 return <>
  <AdminButton size="sm" variant="secondary" title={operatorId?"Consultar notas do operador":"Consultar notas da equipe"} aria-label={operatorId?"Notas de "+(operatorName||"operador"):"Notas da equipe"} onClick={()=>setOpen(true)}><StickyNote size={15}/>{!compact&&(operatorId?"Notas":"Notas da equipe")}</AdminButton>
  {open&&<TeamDailyNotesDialog key={organizationId+":"+(operatorId||"all")} organizationId={organizationId} operatorId={operatorId||undefined} operatorName={operatorName} onClose={()=>setOpen(false)}/>}
 </>;
}
const TEAM_PAGE_SIZE=50;
function TeamDailyNotesDialog({organizationId,operatorId,operatorName,onClose}:{organizationId:string;operatorId?:string;operatorName?:string;onClose:()=>void}){
 const {user}=useAuth();
 const [day,setDay]=useState(localDay);
 const [author,setAuthor]=useState(operatorId||"");
 const [page,setPage]=useState(0);
 const [status,setStatus]=useState<"all"|"pending"|"completed">("all");
 const authors=useQuery({queryKey:["crm-daily-note-authors",organizationId,user?.id],staleTime:30_000,queryFn:async()=>{
  const {data,error}=await supabase.rpc("list_crm_daily_note_authors_v1",{p_organization_id:organizationId});if(error)throw error;return (data||[]) as {id:string;name:string}[];
 }});
 const entries=useQuery({queryKey:["crm-daily-notes-team",organizationId,user?.id,day,author,status,page],staleTime:15_000,queryFn:async()=>{
  let request=supabase.from("crm_daily_notes").select(SELECT,{count:"exact"}).eq("organization_id",organizationId).eq("note_date",day);
  if(author)request=request.eq("owner_id",author);
  if(status!=="all")request=request.eq("completed",status==="completed");
  const {data,error,count}=await request.order("created_at",{ascending:false}).order("id",{ascending:false}).range(page*TEAM_PAGE_SIZE,(page+1)*TEAM_PAGE_SIZE-1);
  if(error)throw error;return {notes:(data||[]) as unknown as Note[],total:count||0};
 }});
 const names=new Map((authors.data||[]).map(item=>[item.id,item.name]));
 const changeDay=(value:string)=>{if(value){setDay(value);setPage(0);}};
 return <AdminDialog open onClose={onClose} title={operatorId?"Notas do dia · "+(operatorName||"Operador"):"Notas do dia · Equipe"} description="Consulta gerencial, somente leitura." className="max-w-3xl" bodyClassName="min-h-[320px]" footer={<AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton>}>
  <div className="mb-3 flex flex-wrap items-center justify-center gap-2 rounded-lg border border-border bg-muted/30 p-2">
   <AdminIconButton ariaLabel="Dia anterior" onClick={()=>changeDay(shiftDay(day,-1))}><ChevronLeft size={17}/></AdminIconButton>
   <div className="min-w-[150px] text-center"><div className="text-sm font-semibold capitalize">{dayLabel(day)}</div><input aria-label="Data das notas da equipe" className="max-w-full bg-transparent text-center text-xs text-muted-foreground" type="date" value={day} onChange={e=>changeDay(e.target.value)}/></div>
   <AdminIconButton ariaLabel="Próximo dia" onClick={()=>changeDay(shiftDay(day,1))}><ChevronRight size={17}/></AdminIconButton>
   <AdminButton size="sm" variant="secondary" onClick={()=>changeDay(localDay())}>Hoje</AdminButton>
  </div>
  <div className="mb-3 grid gap-2 sm:grid-cols-2">
   {!operatorId&&<label className="text-xs font-semibold">Operador<select className={INPUT+" mt-1 w-full"} aria-label="Filtrar por operador" value={author} disabled={authors.isPending} onChange={e=>{setAuthor(e.target.value);setPage(0);}}><option value="">Todos os operadores</option>{(authors.data||[]).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
   <label className="text-xs font-semibold">Situação<select className={INPUT+" mt-1 w-full"} value={status} onChange={e=>{setStatus(e.target.value as typeof status);setPage(0);}}><option value="all">Todas as notas</option><option value="pending">Pendentes</option><option value="completed">Concluídas</option></select></label>
  </div>
  {authors.isError&&<p className="mb-2 text-xs text-destructive">Não foi possível consultar os autores. <button onClick={()=>void authors.refetch()} className="underline">Tentar novamente</button></p>}
  {entries.isPending?<div role="status" className="py-12 text-center text-sm text-muted-foreground">Carregando notas...</div>:entries.isError?<div className="py-8 text-center text-sm text-destructive">Não foi possível consultar as notas. <button onClick={()=>void entries.refetch()} className="underline">Tentar novamente</button></div>:!entries.data?.notes.length?<div className="grid min-h-48 place-items-center text-sm text-muted-foreground">Nenhuma nota nesta data.</div>:<>
   <div className="mb-2 text-xs text-muted-foreground">{entries.data.total} {entries.data.total===1?"nota":"notas"}</div>
   <div className="grid gap-3 sm:grid-cols-2">{entries.data.notes.map(note=><article key={note.id} className="flex min-h-36 flex-col rounded-lg border border-black/10 p-3 text-slate-800" style={{backgroundColor:COLORS[note.color]}}>
    <div className="flex items-start gap-2 text-xs font-semibold"><span className="min-w-0 flex-1 break-words">{names.get(note.owner_id)||(note.owner_id===operatorId?operatorName:undefined)||"Operador"}</span><span>{note.completed?"Concluída":"Pendente"}</span></div>
    <p className="mt-1 text-xs opacity-75">{linkLabel(note)}</p><p className="my-2 flex-1 whitespace-pre-wrap break-words text-sm">{body(note)}</p>
    {note.pinned&&<span className="flex items-center gap-1 text-xs opacity-75"><Pin size={13}/> Fixada pelo autor</span>}
   </article>)}</div>
   {entries.data.total>TEAM_PAGE_SIZE&&<div className="mt-3 flex items-center justify-end gap-2 text-xs"><AdminButton size="sm" variant="secondary" disabled={!page} onClick={()=>setPage(p=>p-1)}>Anterior</AdminButton><span>{page+1} de {Math.ceil(entries.data.total/TEAM_PAGE_SIZE)}</span><AdminButton size="sm" variant="secondary" disabled={(page+1)*TEAM_PAGE_SIZE>=entries.data.total} onClick={()=>setPage(p=>p+1)}>Próxima</AdminButton></div>}
  </>}
 </AdminDialog>;
}
