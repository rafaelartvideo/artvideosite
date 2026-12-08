import { useState,useEffect,useRef,type PointerEvent,type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { ChevronLeft,ChevronRight,StickyNote,Plus,Pin,PinOff,Check,RotateCcw,Pencil,Trash2,X,LoaderCircle,Move,Grip,Minus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { AdminDialog,AdminButton,AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { INPUT } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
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

const NOTES_MODAL_CLASS="!w-[min(48rem,calc(100vw-1.5rem))] !max-w-3xl h-[min(38rem,calc(100dvh-1.5rem))]";
const NOTES_BODY_CLASS="!flex min-h-0 flex-col !overflow-hidden !px-5 !py-3";
const PAGE_SIZE=20;
type NotePage={items:Note[];total:number};
type PatchNote=(id:string,changes:Patch)=>Promise<boolean>;
const editClass="!border-0 !bg-transparent !shadow-none !text-blue-700 hover:!bg-transparent hover:!text-blue-700 focus-visible:ring-2 focus-visible:ring-blue-600 rounded p-1.5";
const completeClass="rounded p-1.5 !text-green-700 hover:bg-green-700/10";
const deleteClass="rounded p-1.5 !text-red-700 hover:bg-red-700/10";
function useInlineEdit(note:Note,onPatch:PatchNote){
 const [editing,setEditing]=useState(false),[draft,setDraft]=useState(""),[color,setColor]=useState<Color>(note.color),[saving,setSaving]=useState(false);
 const field=useRef<HTMLTextAreaElement>(null);
 const gate=useRef(false);
 const start=()=>{setDraft(body(note));setColor(note.color);setEditing(true);};
 useEffect(()=>{if(editing&&field.current){field.current.focus({preventScroll:true});field.current.setSelectionRange(field.current.value.length,field.current.value.length);}},[editing]);
 const cancel=()=>{if(!gate.current)setEditing(false);};
 const save=async()=>{if(gate.current||!draft.trim())return;gate.current=true;setSaving(true);
  try{if(await onPatch(note.id,{content:draft.trim(),color}))setEditing(false);}finally{gate.current=false;setSaving(false);}
 };
 return {editing,draft,setDraft,color,setColor,saving,field,start,cancel,save};
}
function InlineNoteField({edit}:{edit:ReturnType<typeof useInlineEdit>}){
 return <textarea ref={edit.field} aria-label="Texto da nota" maxLength={2000} value={edit.draft} disabled={edit.saving} onChange={e=>edit.setDraft(e.target.value)}
  onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();edit.cancel();}else if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();void edit.save();}}}
  className="min-h-0 w-full flex-1 resize-none rounded-sm border-0 bg-transparent p-0 text-sm leading-relaxed text-slate-800 outline-none ring-0 focus:ring-0"/>;
}
function InlineEditActions({edit}:{edit:ReturnType<typeof useInlineEdit>}){
 return <><select aria-label="Cor da nota" value={edit.color} disabled={edit.saving} onChange={e=>edit.setColor(e.target.value as Color)} className="mr-auto max-w-[92px] rounded border border-black/10 bg-transparent text-xs text-slate-800">{Object.entries({yellow:"Amarelo",blue:"Azul",green:"Verde",pink:"Rosa",purple:"Roxo",gray:"Cinza"}).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>
  <button type="button" aria-label="Cancelar edição" title="Cancelar edição" disabled={edit.saving} onClick={edit.cancel} className="rounded p-1.5 text-slate-600"><X size={16}/></button>
  <button type="button" aria-label="Salvar edição" title="Salvar edição" disabled={edit.saving||!edit.draft.trim()} onClick={()=>void edit.save()} className={completeClass+" disabled:opacity-40"}><Check size={16}/></button></>;
}
function DateBar({day,onChange,disabled=false}:{day:string;onChange:(day:string)=>void;disabled?:boolean}){
 return <div className="mb-2 flex shrink-0 flex-wrap items-center justify-center gap-1.5 py-1">
  <AdminIconButton ariaLabel="Dia anterior" disabled={disabled} onClick={()=>onChange(shiftDay(day,-1))}><ChevronLeft size={16}/></AdminIconButton>
  <div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 text-center"><span className="text-xs font-semibold capitalize">{dayLabel(day)}</span><input aria-label="Data das notas" className="max-w-[138px] bg-transparent text-center text-xs text-muted-foreground" type="date" disabled={disabled} value={day} onChange={e=>{if(e.target.value)onChange(e.target.value);}}/></div>
  <AdminIconButton ariaLabel="Próximo dia" disabled={disabled} onClick={()=>onChange(shiftDay(day,1))}><ChevronRight size={16}/></AdminIconButton>
  <AdminButton size="sm" variant="tertiary" disabled={disabled||day===localDay()} onClick={()=>onChange(localDay())}>Hoje</AdminButton>
 </div>;
}
function NotesScroll({children,scope}:{children:ReactNode;scope:string}){
 const root=useRef<HTMLDivElement>(null),inner=useRef<HTMLDivElement>(null);
 const [fade,setFade]=useState({top:false,bottom:false});
 useEffect(()=>{const el=root.current;if(!el)return;el.scrollTop=0;const update=()=>setFade({top:el.scrollTop>3,bottom:el.scrollHeight-el.clientHeight-el.scrollTop>3});update();el.addEventListener("scroll",update,{passive:true});const ro=new ResizeObserver(update);ro.observe(el);if(inner.current)ro.observe(inner.current);return()=>{el.removeEventListener("scroll",update);ro.disconnect();};},[scope]);
 return <div className="relative min-h-0 flex-1"><div ref={root} className="h-full overflow-y-auto overscroll-contain pr-1"><div ref={inner} className="min-h-full pb-3">{children}</div></div>
  {fade.top&&<div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-10 h-5 bg-gradient-to-b from-card to-transparent"/>}
  {fade.bottom&&<div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-6 bg-gradient-to-t from-card to-transparent"/>}
 </div>;
}
function PersonalNoteCard({note,onPatch,onRemove}:{note:Note;onPatch:PatchNote;onRemove:()=>void}){
 const edit=useInlineEdit(note,onPatch);
 return <article className={"flex min-h-36 flex-col rounded-lg border border-black/10 p-3 text-slate-800 "+(note.completed?"opacity-60":"")} style={{backgroundColor:COLORS[edit.editing?edit.color:note.color]}}>
  <div className="flex items-center gap-2 text-xs font-semibold"><span className="min-w-0 flex-1 truncate">{linkLabel(note)}</span>{note.completed&&<span>Concluída</span>}</div>
  {edit.editing?<div className="my-2 flex min-h-20 flex-1"><InlineNoteField edit={edit}/></div>:<p className="my-2 flex-1 whitespace-pre-wrap break-words text-sm">{body(note)}</p>}
  <div className="flex flex-wrap items-center justify-end gap-1">
   {edit.editing?<InlineEditActions edit={edit}/>:<>
    {!note.completed&&<button type="button" aria-label={note.pinned?"Desafixar":"Fixar"} title={note.pinned?"Desafixar":"Fixar"} onClick={()=>void onPatch(note.id,{pinned:!note.pinned})} className="rounded p-1.5 hover:bg-black/10">{note.pinned?<PinOff size={16}/>:<Pin size={16}/>}</button>}
    {!linked(note)&&!note.completed&&<button type="button" aria-label="Editar nota" title="Editar nota" onClick={edit.start} className={editClass}><Pencil size={16}/></button>}
    <button type="button" aria-label={note.completed?"Reabrir":"Concluir"} title={note.completed?"Reabrir":"Concluir"} onClick={()=>void onPatch(note.id,{completed:!note.completed,pinned:false})} className={completeClass}>{note.completed?<RotateCcw size={16}/>:<Check size={16}/>}</button>
    <button type="button" aria-label="Remover da agenda" title="Remover da agenda" onClick={onRemove} className={deleteClass}><Trash2 size={16}/></button>
   </>}
  </div>
 </article>;
}
function readViewport(){
 const header=document.querySelector("[data-attendance-notes-header]");
 const raw=getComputedStyle(document.documentElement).getPropertyValue("--admin-shell-header-height").trim();
 const shell=(parseFloat(raw)||4)*(raw.endsWith("rem")||!raw?parseFloat(getComputedStyle(document.documentElement).fontSize)||16:1);
 return {w:window.innerWidth,h:window.innerHeight,top:Math.max(64,shell,header?.getBoundingClientRect().bottom||0)+8};
}

function FloatingNote({note,index,onPatch,onRemove,hidden}:{note:Note;index:number;onPatch:PatchNote;onRemove:()=>void;hidden:boolean}){
 const edit=useInlineEdit(note,onPatch);
 const [viewport,setViewport]=useState(readViewport);
 const clamp=(x:number,y:number,w:number,h:number)=>({x:Math.max(8,Math.min(x,viewport.w-w-8)),y:Math.max(viewport.top,Math.min(y,viewport.h-h-8))});
 const w=Math.min(note.width,Math.max(220,viewport.w-16)),h=Math.min(note.height,Math.max(140,viewport.h-viewport.top-8));
 const initial=()=>({...clamp(note.x??viewport.w-w-24-index*24,note.y??viewport.top+index*24,w,h),width:w,height:h});
 const [rect,setRect]=useState(initial);
 const [minimized,setMinimized]=useState(false);
 const drag=useRef<{pointer:number;startX:number;startY:number;rect:typeof rect;resize:boolean}|null>(null);
 const currentRect=useRef(rect);currentRect.current=rect;
 useEffect(()=>{const resize=()=>{const next=readViewport();setViewport(old=>old.w===next.w&&old.h===next.h&&old.top===next.top?old:next);};window.addEventListener("resize",resize);window.addEventListener("scroll",resize,true);const ro=new ResizeObserver(resize);const header=document.querySelector("[data-attendance-notes-header]");if(header)ro.observe(header);resize();return()=>{window.removeEventListener("resize",resize);window.removeEventListener("scroll",resize,true);ro.disconnect();};},[]);
 useEffect(()=>{if(!drag.current)setRect(initial());},[note.x,note.y,note.width,note.height,viewport.w,viewport.h,viewport.top,index]);
 const begin=(e:PointerEvent<HTMLElement>,resize=false)=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);drag.current={pointer:e.pointerId,startX:e.clientX,startY:e.clientY,rect:currentRect.current,resize};};
 const move=(e:PointerEvent<HTMLElement>)=>{const d=drag.current;if(!d||d.pointer!==e.pointerId)return;const dx=e.clientX-d.startX,dy=e.clientY-d.startY;const r=d.rect;const next=d.resize?{...r,width:Math.max(220,Math.min(640,viewport.w-r.x-8,r.width+dx)),height:Math.max(140,Math.min(640,viewport.h-r.y-8,r.height+dy))}:{...r,...clamp(r.x+dx,r.y+dy,r.width,minimized?46:r.height)};currentRect.current=next;setRect(next);};
 const end=(e:PointerEvent<HTMLElement>)=>{if(drag.current?.pointer!==e.pointerId)return;drag.current=null;const r=currentRect.current;onPatch(note.id,{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)});};
 return createPortal(<section aria-label="Nota fixada" className="fixed z-[40] flex flex-col overflow-hidden rounded-lg border border-black/10 text-slate-800 shadow-xl" style={{left:rect.x,top:rect.y,width:rect.width,height:minimized?46:rect.height,backgroundColor:COLORS[edit.editing?edit.color:note.color],visibility:hidden?"hidden":"visible"}}>
  <div className="flex shrink-0 items-center gap-1 border-b border-black/10 px-2 py-1">
   <div onPointerDown={beginDrag} onPointerMove={move} onPointerUp={end} onPointerCancel={end} className="flex min-w-0 flex-1 touch-none cursor-move items-center gap-1.5 py-1 font-semibold text-xs"><Move size={15}/><span className="truncate">{linkLabel(note)}</span></div>
   <button type="button" title="Minimizar ou expandir" aria-label="Minimizar ou expandir nota" onClick={()=>setMinimized(v=>!v)} className="rounded p-1.5 hover:bg-black/10"><Minus size={15}/></button>
   <button type="button" title="Desafixar" aria-label="Desafixar nota" onClick={()=>onPatch(note.id,{pinned:false})} className="rounded p-1.5 hover:bg-black/10"><PinOff size={15}/></button>
  </div>
  {!minimized&&<>{edit.editing?<div className="flex min-h-0 flex-1 px-3 py-2"><InlineNoteField edit={edit}/></div>:<p className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-3 py-2 text-sm">{body(note)}</p>}
   <div className="flex shrink-0 items-center justify-end gap-1 px-2 pb-2">
    {edit.editing?<InlineEditActions edit={edit}/>:<><span className="mr-auto text-[10px] opacity-70">{note.note_date.split("-").reverse().join("/")}</span>
    {!linked(note)&&<button type="button" aria-label="Editar nota" title="Editar" onClick={edit.start} className={editClass}><Pencil size={14}/></button>}
    <button type="button" aria-label="Concluir nota" title="Concluir" onClick={()=>void onPatch(note.id,{completed:true,pinned:false})} className={completeClass}><Check size={16}/></button>
    <button type="button" aria-label="Remover da agenda" title="Remover da agenda" onClick={onRemove} className={deleteClass}><Trash2 size={14}/></button></>}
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
 const [editor,setEditor]=useState<"new"|null>(null);
 const [team,setTeam]=useState(false);
 const managerAccess=useTeamNotesAccess(organizationId);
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
 const prefix=["crm-daily-notes",organizationId,uid];
 const pinnedQuery=useQuery({queryKey:[...prefix,"pinned"],enabled:Boolean(uid&&organizationId),staleTime:30000,queryFn:async()=>{
  const {data,error,count}=await supabase.from("crm_daily_notes").select(SELECT,{count:"exact"}).eq("organization_id",organizationId).eq("owner_id",uid).eq("pinned",true).eq("completed",false).order("created_at",{ascending:false});
  if(error)throw error;return {items:(data||[]) as unknown as Note[],total:count||0};
 }});
 const notesQuery=useProgressiveItemsQuery<NotePage>({queryKey:[...prefix,"day",day,{page:1}],enabled:Boolean(open&&!team&&uid&&organizationId),pageSize:PAGE_SIZE,staleTime:30000,queryFn:async(page)=>{
  const {data,error,count}=await supabase.from("crm_daily_notes").select(SELECT,{count:"exact"}).eq("organization_id",organizationId).eq("owner_id",uid).eq("note_date",day).order("created_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*PAGE_SIZE,page*PAGE_SIZE-1);
  if(error)throw error;return {items:(data||[]) as unknown as Note[],total:count||0};
 }});
 const today=notesQuery.data?.items||[];
 const pinned=(pinnedQuery.data?.items||[]).filter(n=>n.pinned&&!n.completed);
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
 const begin=()=>{setEditor("new");setText("");setColor("yellow");setPin(false);setKind("personal");setTerm("");setDebounced("");setTarget(null);};
 const refreshNotes=()=>{void client.invalidateQueries({queryKey:prefix});void client.invalidateQueries({queryKey:["crm-daily-notes-team",organizationId]});};
 const patch:PatchNote=async(id,changes)=>{
  await client.cancelQueries({queryKey:prefix});
  const snapshots=client.getQueriesData<NotePage>({queryKey:prefix});
  const original=snapshots.flatMap(([,page])=>page?.items||[]).find(n=>n.id===id);
  client.setQueriesData<NotePage>({queryKey:prefix},old=>old?{...old,items:old.items.map(n=>n.id===id?{...n,...changes}:n)}:old);
  if(original&&changes.pinned===true){
   client.setQueryData<NotePage>([...prefix,"pinned"],old=>old&&!old.items.some(n=>n.id===id)?{items:[{...original,...changes},...old.items],total:old.total+1}:old);
  }
  try{const {data,error}=await supabase.from("crm_daily_notes").update(changes).eq("id",id).eq("organization_id",organizationId).eq("owner_id",uid).select("id").maybeSingle();if(error||!data)throw error||Error("Nota indisponível.");return true;}
  catch(e){for(const [k,old] of snapshots)client.setQueryData<NotePage>(k,current=>{if(!current)return old;const prior=old?.items.find(n=>n.id===id);return {...current,items:current.items.flatMap(n=>n.id!==id?[n]:prior?[{...n,...Object.fromEntries(Object.keys(changes).map(field=>[field,prior[field as keyof Note]]))}]:[])};});err(e);return false;}
  finally{refreshNotes();}
 };
 const save=async()=>{
  if(!editor||!text.trim()||gate.current||(kind!=="personal"&&!target))return;
  gate.current=true;setBusy(true);
  try{
   const {error}=await supabase.rpc("create_crm_daily_note_v1",{p_organization_id:organizationId,p_note_date:day,p_content:text.trim(),p_color:color,p_pinned:pin,p_entity_id:kind==="entity"?target?.id:null,p_order_id:kind==="order"?target?.id:null});
   if(error)throw error;
   if(kind==="entity"&&target)void client.invalidateQueries({queryKey:queryKeys.registrations.records(organizationId,target.id)});
   if(kind==="order")void client.invalidateQueries({queryKey:["orders"]});
   setEditor(null);refreshNotes();
  }catch(e){err(e);}finally{gate.current=false;setBusy(false);}
 };
 const remove=async()=>{
  if(!confirm||gate.current)return;gate.current=true;setBusy(true);
  try{const {error}=await supabase.from("crm_daily_notes").delete().eq("organization_id",organizationId).eq("owner_id",uid).eq("id",confirm.id);if(error)throw error;setConfirm(null);refreshNotes();}catch(e){err(e);}finally{gate.current=false;setBusy(false);}
 };
 if(!uid)return null;
 return <>
  <AdminButton variant="secondary" onClick={()=>{setDay(localDay());setTeam(false);setOpen(true);}} title="Notas do dia"><StickyNote size={17}/><span className="hidden sm:inline">Notas</span>{pinned.length>0&&<span className="rounded-full bg-primary/10 px-1.5 text-xs text-primary">{pinned.length}</span>}</AdminButton>
  {pinned.map((note,i)=><FloatingNote key={note.id} note={note} index={i} onPatch={patch} hidden={open||Boolean(confirm)} onRemove={()=>setConfirm(note)}/>)}
  {open&&<AdminDialog open coverShell disableAnimation onClose={()=>{if(!busy){setOpen(false);setEditor(null);}}} title={team?"Notas do dia · Equipe":"Notas do dia"} description={team?"Consulta gerencial, somente leitura.":"Notas de trabalho visíveis aos gestores autorizados."} className={NOTES_MODAL_CLASS} bodyClassName={NOTES_BODY_CLASS} headerActions={managerAccess.data&&!editor?<AdminButton size="sm" variant="secondary" title={team?"Minhas notas":"Notas da equipe"} aria-label={team?"Minhas notas":"Notas da equipe"} onClick={()=>setTeam(v=>!v)}><StickyNote size={15}/><span className="hidden sm:inline">{team?"Minhas notas":"Notas da equipe"}</span></AdminButton>:undefined} footer={<div className="flex flex-wrap justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>{if(editor)setEditor(null);else setOpen(false);}}>{editor?"Voltar":"Fechar"}</AdminButton>{!team&&(editor?<AdminButton loading={busy} disabled={busy||!text.trim()||(kind!=="personal"&&!target)} onClick={()=>void save()}>Salvar nota</AdminButton>:<AdminButton onClick={begin}><Plus size={16}/> Nova nota</AdminButton>)}</div>}>
   <DateBar day={day} onChange={setDay} disabled={Boolean(editor)}/>
   {team&&managerAccess.data?<TeamDailyNotesContent organizationId={organizationId} day={day}/>:editor?<NotesScroll scope="new"><div className="space-y-3">

    <label className="block text-sm font-semibold">Nota<textarea autoFocus rows={5} maxLength={2000} className={INPUT+" mt-1 h-auto min-h-32 w-full resize-y"} value={text} onChange={e=>setText(e.target.value)}/></label>
    {editor==="new"&&<><label className="block text-sm font-semibold">Vínculo<select className={INPUT+" mt-1 w-full"} value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setTarget(null);setTerm("");setDebounced("");}}><option value="personal">Nota pessoal</option>{canEntity&&<option value="entity">Cadastro</option>}{canOrder&&<option value="order">Ordem de serviço</option>}</select></label>
     {kind!=="personal"&&<div className="space-y-2"><label className="block text-xs font-semibold">{kind==="entity"?"Buscar cadastro":"Buscar número da OS"}</label>{target?<div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">{target.label}<button type="button" aria-label="Remover vínculo" onClick={()=>{setTarget(null);setTerm("");}}><X size={16}/></button></div>:<><div className="relative"><input className={INPUT+" w-full pr-10"} placeholder={kind==="entity"?"Nome do cadastro":"Número da OS"} value={term} onChange={e=>setTerm(e.target.value)}/>{lookup.isFetching&&<LoaderCircle size={16} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-primary"/>}</div>{lookup.isError?<p className="text-xs text-destructive">Não foi possível consultar. <button onClick={()=>void lookup.refetch()} className="underline">Tentar novamente</button></p>:!lookup.isFetching&&term.trim()===debounced&&debounced.length>=(kind==="order"?1:2)&&<div className="max-h-36 overflow-auto rounded-md border border-border">{lookup.data?.length?lookup.data.map(t=><button type="button" key={t.id} onClick={()=>setTarget(t)} className="block w-full px-3 py-2 text-left text-sm hover:bg-muted">{t.label}</button>):<p className="p-2 text-xs text-muted-foreground">Nenhum resultado.</p>}</div>}</>}
      <p className="text-xs text-muted-foreground">O texto será salvo somente no {kind==="entity"?"registro do cadastro":"histórico da OS"}. A nota do dia guardará apenas o vínculo.</p></div>}</>}
    <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold">Cor</span>{Object.entries(COLORS).map(([k,v])=><button key={k} type="button" aria-label={"Cor "+k} aria-pressed={color===k} onClick={()=>setColor(k as Color)} className="grid size-8 place-items-center rounded-full border border-black/15 text-slate-800" style={{background:v}}>{color===k&&<Check size={16}/>}</button>)}<label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" checked={pin} onChange={e=>setPin(e.target.checked)} className="accent-primary"/> Fixar na tela</label></div>
   </div></NotesScroll>:<NotesScroll scope={day}>
    {notesQuery.isError?<div className="py-8 text-center text-sm text-destructive">Não foi possível carregar as notas. <button onClick={()=>void notesQuery.refetch()} className="underline">Tentar novamente</button></div>:notesQuery.isPending?<div className="min-h-48" aria-busy="true"/>:!today.length?<div className="grid min-h-48 place-items-center text-sm text-muted-foreground">Nenhuma nota nesta data.</div>:<AdminProgressiveTable {...notesQuery.progressive} className="!border-0 !bg-transparent !shadow-none !rounded-none" countLabel="notas">
     <div className="grid gap-3 sm:grid-cols-2">{today.map(note=><PersonalNoteCard key={note.id} note={note} onPatch={patch} onRemove={()=>setConfirm(note)}/>)}</div>
    </AdminProgressiveTable>}
   </NotesScroll>}
  </AdminDialog>}
  {confirm&&<AdminDialog open title="Remover nota" className="max-w-sm" onClose={()=>{if(!busy)setConfirm(null);}} footer={<><AdminButton variant="secondary" disabled={busy} onClick={()=>setConfirm(null)}>Cancelar</AdminButton><AdminButton variant="danger" loading={busy} onClick={()=>void remove()}>Remover</AdminButton></>}><p className="text-sm">{linked(confirm)?"A nota será removida apenas da agenda. O registro original continuará no cadastro ou na OS.":"Remover esta nota pessoal da agenda?"}</p></AdminDialog>}
 </>;
}

/** A mesma agenda em modo de consulta. A autorização real é verificada no banco. */
export function TeamDailyNotesButton({organizationId,operatorId,operatorName,compact=false}:{organizationId:string;operatorId?:string|null;operatorName?:string;compact?:boolean}){
 const {activeOrganizationId}=useAuth();
 const [open,setOpen]=useState(false);
 const access=useTeamNotesAccess(organizationId);
 if(!access.data||organizationId!==activeOrganizationId)return null;
 return <>
  <AdminButton size="sm" variant="secondary" title={operatorId?"Consultar notas do operador":"Consultar notas da equipe"} aria-label={operatorId?"Notas de "+(operatorName||"operador"):"Notas da equipe"} onClick={()=>setOpen(true)}><StickyNote size={15}/>{!compact&&(operatorId?"Notas":"Notas da equipe")}</AdminButton>
  {open&&<TeamDailyNotesDialog key={organizationId+":"+(operatorId||"all")} organizationId={organizationId} operatorId={operatorId||undefined} operatorName={operatorName} onClose={()=>setOpen(false)}/>}
 </>;
}
function useTeamNotesAccess(organizationId:string){
 const {user,activeOrganizationId}=useAuth();
 return useQuery({queryKey:["crm-daily-notes-manager-access",organizationId,user?.id],enabled:Boolean(user?.id&&organizationId&&organizationId===activeOrganizationId),staleTime:30_000,retry:false,queryFn:async()=>{
  const {data,error}=await supabase.rpc("can_view_team_daily_notes_v1",{p_organization_id:organizationId});if(error)throw error;return data===true;
 }});
}
function TeamDailyNotesDialog({organizationId,operatorId,operatorName,onClose}:{organizationId:string;operatorId?:string;operatorName?:string;onClose:()=>void}){
 const [day,setDay]=useState(localDay);
 return <AdminDialog open coverShell disableAnimation onClose={onClose} title={operatorId?"Notas do dia · "+(operatorName||"Operador"):"Notas do dia · Equipe"} description="Consulta gerencial, somente leitura." className={NOTES_MODAL_CLASS} bodyClassName={NOTES_BODY_CLASS} footer={<AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton>}>
  <DateBar day={day} onChange={setDay}/>
  <TeamDailyNotesContent organizationId={organizationId} operatorId={operatorId} operatorName={operatorName} day={day}/>
 </AdminDialog>;
}
function TeamDailyNotesContent({organizationId,operatorId,operatorName,day}:{organizationId:string;operatorId?:string;operatorName?:string;day:string}){
 const {user}=useAuth();
 const [author,setAuthor]=useState(operatorId||"");
 const [status,setStatus]=useState<"all"|"pending"|"completed">("all");
 const authors=useQuery({queryKey:["crm-daily-note-authors",organizationId,user?.id],staleTime:30_000,queryFn:async()=>{
  const {data,error}=await supabase.rpc("list_crm_daily_note_authors_v1",{p_organization_id:organizationId});if(error)throw error;return (data||[]) as {id:string;name:string}[];
 }});
 const entries=useProgressiveItemsQuery<NotePage>({queryKey:["crm-daily-notes-team",organizationId,user?.id,day,author,status,{page:1}],pageSize:PAGE_SIZE,staleTime:15_000,queryFn:async(page)=>{
  let request=supabase.from("crm_daily_notes").select(SELECT,{count:"exact"}).eq("organization_id",organizationId).eq("note_date",day);
  if(author)request=request.eq("owner_id",author);
  if(status!=="all")request=request.eq("completed",status==="completed");
  const {data,error,count}=await request.order("created_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*PAGE_SIZE,page*PAGE_SIZE-1);
  if(error)throw error;return {items:(data||[]) as unknown as Note[],total:count||0};
 }});
 const names=new Map((authors.data||[]).map(item=>[item.id,item.name]));
 return <>
  <div className="mb-2 grid shrink-0 gap-2 sm:grid-cols-2">
   {!operatorId&&<label className="text-xs font-semibold">Operador<select className={INPUT+" mt-1 w-full"} aria-label="Filtrar por operador" value={author} disabled={authors.isPending} onChange={e=>setAuthor(e.target.value)}><option value="">Todos os operadores</option>{(authors.data||[]).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
   <label className="text-xs font-semibold">Situação<select className={INPUT+" mt-1 w-full"} value={status} onChange={e=>setStatus(e.target.value as typeof status)}><option value="all">Todas as notas</option><option value="pending">Pendentes</option><option value="completed">Concluídas</option></select></label>
  </div>
  {authors.isError&&<p className="mb-2 shrink-0 text-xs text-destructive">Não foi possível consultar os autores. <button onClick={()=>void authors.refetch()} className="underline">Tentar novamente</button></p>}
  <NotesScroll scope={day+":"+author+":"+status}>
   {entries.isPending?<div className="min-h-48" aria-busy="true"/>:entries.isError?<div className="py-8 text-center text-sm text-destructive">Não foi possível consultar as notas. <button onClick={()=>void entries.refetch()} className="underline">Tentar novamente</button></div>:!entries.data?.items.length?<div className="grid min-h-48 place-items-center text-sm text-muted-foreground">Nenhuma nota nesta data.</div>:<AdminProgressiveTable {...entries.progressive} className="!border-0 !bg-transparent !shadow-none !rounded-none">
    <div className="grid gap-3 sm:grid-cols-2">{entries.data.items.map(note=><article key={note.id} className="flex min-h-36 flex-col rounded-lg border border-black/10 p-3 text-slate-800" style={{backgroundColor:COLORS[note.color]}}>
     <div className="flex items-start gap-2 text-xs font-semibold"><span className="min-w-0 flex-1 break-words">{names.get(note.owner_id)||(note.owner_id===operatorId?operatorName:undefined)||"Operador"}</span><span>{note.completed?"Concluída":"Pendente"}</span></div>
     <p className="mt-1 text-xs opacity-75">{linkLabel(note)}</p><p className="my-2 flex-1 whitespace-pre-wrap break-words text-sm">{body(note)}</p>
     {note.pinned&&<span className="flex items-center gap-1 text-xs opacity-75"><Pin size={13}/> Fixada pelo autor</span>}
    </article>)}</div>
   </AdminProgressiveTable>}
  </NotesScroll>
 </>;
}
