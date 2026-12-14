import { preferredPbxContactIdentity } from "../domain/pbx-contact-identity";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { AdminProgressiveViewport } from "@/shared/ui/admin/AdminProgressiveViewport";
import { ContactPhotoPreview } from "@/shared/ui/admin/ContactPhotoPreview";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { ContactRound, LoaderCircle, Plus, Search, Phone } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { formatPbxNumber } from "../domain/pbx-display";
import { pbxContactPhoneKey, type PbxSavedContactCard } from "../application/pbx-saved-contact-cards";

export type PbxDirectoryContact = { number: string; name: string; source: "crm" | "pbx" | "whatsapp" | "ramal" };
const EMPTY_DIRECTORY_CONTACTS: PbxDirectoryContact[] = [];
const sourceText: Record<PbxDirectoryContact["source"],string> = {
  crm: "CRM", pbx: "PABX", whatsapp: "WhatsApp", ramal: "Ramal",
};
// Photos are requested centrally by the active scroll viewport, using one cache for both tabs.
function DirectoryRows({contacts,organizationId,revision,cards,onSelect,onDial,callBusy,renderWhatsApp}:{
  contacts:PbxDirectoryContact[];organizationId:string|null;revision:number;cards:Record<string,PbxSavedContactCard>;
  onSelect:(contact:PbxDirectoryContact)=>void;onDial?:(number:string)=>void;callBusy?:boolean;renderWhatsApp?:(contact:PbxDirectoryContact)=>ReactNode;
}) {
  const [broken,setBroken]=useState<Record<string,string>>({});
  useEffect(()=>{setBroken({});},[organizationId,revision]);
  return <div>
    {contacts.map(item=>{
      const key=pbxContactPhoneKey(item.number);
      const identity=preferredPbxContactIdentity(item.number,item,cards[key]);
      const contact={...item,name:identity?.name||formatPbxNumber(item.number)||item.name,source:identity?.source||item.source};
      const url=cards[key]?.avatarUrl;
      const photo=url&&broken[key]!==url?url:null;
      const displayName=contact.name===key?formatPbxNumber(contact.number):contact.name;
      const initials=displayName.trim().split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase();
      return <div key={contact.source+":"+contact.number} data-pbx-contact-phone={key}
        className="flex w-full min-w-0 items-center gap-3 border-b border-border/60 px-3 py-2.5 text-left transition-colors hover:bg-muted/60">
        <ContactPhotoPreview url={photo} name={displayName} className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-xs font-semibold text-primary">
          {photo?<img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover"
            onError={()=>setBroken(old=>({...old,[key]:photo}))}/>:initials||<ContactRound size={17}/>}
        </ContactPhotoPreview>
        <button type="button" onClick={()=>onSelect(contact)} className="flex min-w-0 flex-1 items-center gap-2 text-left"><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{displayName}</span>
          <span className="block text-xs text-muted-foreground">{formatPbxNumber(contact.number)}</span></span>
        <span className="shrink-0 text-[10px] text-muted-foreground">{sourceText[contact.source]}</span></button>
        {onDial&&<button type="button" title="Ligar" aria-label={"Ligar para "+contact.name} disabled={callBusy} onClick={()=>onDial(contact.number)} className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-primary hover:bg-primary/10 disabled:opacity-40"><Phone size={16}/></button>}
        {renderWhatsApp?.(contact)}
      </div>;
    })}
  </div>;
}
export function PbxContactDirectory({
  organizationId, active, revision, cards, extensions, onSelect, onNew, onDial, callBusy, renderWhatsApp,
}: {
  organizationId:string|null;active:boolean;revision:number;cards:Record<string,PbxSavedContactCard>;
  extensions:{number:number;display_name:string}[];
  onSelect:(contact:PbxDirectoryContact)=>void;onNew:()=>void;onDial?:(number:string)=>void;callBusy?:boolean;renderWhatsApp?:(contact:PbxDirectoryContact)=>ReactNode;
}) {
  const [search,setSearch]=useState("");
  const [debounced,setDebounced]=useState("");
  const {user} = useAuth();
  const queryClient = useQueryClient();
  const lastRevisionRef = useRef(revision);
  useEffect(()=>{
    const timer=setTimeout(()=>setDebounced(search.trim()),400);
    return ()=>clearTimeout(timer);
  },[search]);
  const agendaQuery = useInfiniteQuery({
    initialPageParam:1,
    getNextPageParam:(last,pages)=>last.contacts.length&&pages.reduce((n,p)=>n+p.contacts.length,0)<(last.matched??0)?pages.length+1:undefined,
    queryKey: ["pbx", "directory", organizationId, user?.id || "", debounced],
    enabled: Boolean(organizationId && active),
    staleTime: 5 * 60_000,
    queryFn: async ({signal,pageParam}) => {
      const {data,error} = await supabase.functions.invoke<{success?:boolean;contacts?:PbxDirectoryContact[];total_contacts?:number|null;matched_contacts?:number|null}>("union-pbx-contact-cards",{
        body:{action:"list",organization_id:organizationId,search:debounced,page:pageParam,page_size:25},signal,
      });
      if(error || !data?.success || !Array.isArray(data.contacts)) throw new Error("Não foi possível consultar a agenda telefônica.");
      return {contacts:data.contacts,total:data.total_contacts??null,matched:data.matched_contacts??null};
    },
  });
  useEffect(()=>{
    if(!active || !organizationId || lastRevisionRef.current === revision)return;
    lastRevisionRef.current = revision;
    void queryClient.invalidateQueries({queryKey:["pbx", "directory", organizationId, user?.id || ""]});
  },[active,organizationId,user?.id,revision,queryClient]);
  const contacts = Array.from(new Map((agendaQuery.data?.pages.flatMap(p=>p.contacts) || EMPTY_DIRECTORY_CONTACTS).map(item=>[item.number,item] as const)).values());
  const totalContacts=agendaQuery.data?.pages[0]?.total;
  const matchedContacts=agendaQuery.data?.pages[0]?.matched;
  const formatCount=(count:number)=>count.toLocaleString("pt-BR");
  const error = agendaQuery.isError && !agendaQuery.data ? "Não foi possível consultar a agenda telefônica." : "";
  const normalizedSearch=debounced.toLowerCase();
  const visibleExtensions=extensions.filter(item=>!normalizedSearch||
    item.display_name.toLowerCase().includes(normalizedSearch)||String(item.number).includes(normalizedSearch));
  const seen=new Set(visibleExtensions.map(item=>String(item.number)));
  const all=[
    ...visibleExtensions.map(item=>({number:String(item.number),name:item.display_name,source:"ramal" as const})),
    ...contacts.filter(item=>{
      const key=pbxContactPhoneKey(item.number);
      if(!key||seen.has(key))return false;
      seen.add(key);return true;
    }),
  ];
  const loading=Boolean(organizationId && active && agendaQuery.isPending && !agendaQuery.data);
  return <div className="mt-4 flex min-h-0 flex-1 flex-col gap-3">
    <div className="flex shrink-0 flex-wrap gap-2">
      <label className="relative min-w-[175px] flex-1">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
        <input type="search" autoComplete="off" value={search} onChange={event=>setSearch(event.target.value)}
          placeholder="Buscar nome ou telefone" aria-label="Buscar contatos"
          className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-2 text-sm outline-none focus:border-primary"/>
      </label>
      <button type="button" onClick={onNew} title="Salvar novo contato"
        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground">
        <Plus size={16}/> Novo contato
      </button>
    </div>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Total de contatos: {typeof totalContacts==="number"?formatCount(totalContacts):"—"}</span>
      <span>{extensions.length} {extensions.length===1?"ramal":"ramais"}</span>
      {debounced&&typeof matchedContacts==="number"&&<span className="w-full">{formatCount(matchedContacts)} {matchedContacts===1?"contato encontrado":"contatos encontrados"}</span>}
    </div>
    <AdminProgressiveViewport fill resetKey={organizationId+":"+debounced} pending={loading}>
    <AdminProgressiveTable square fill loadedCount={loading?0:all.length} totalCount={(matchedContacts??contacts.length)+visibleExtensions.length} hasMore={!!agendaQuery.hasNextPage} loadingMore={agendaQuery.isFetchingNextPage} loadMoreError={agendaQuery.isFetchNextPageError} onLoadMore={()=>{if(agendaQuery.hasNextPage&&!agendaQuery.isFetchingNextPage)void agendaQuery.fetchNextPage();}} onRetry={()=>void agendaQuery.fetchNextPage()}>
    <div className="flex flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-2 text-xs font-semibold text-muted-foreground"><span>Contato / número</span><span>Origem / ações</span></div>
      {!loading&&!error&&Array.from({length:Math.ceil(all.length/12)},(_,i)=><DirectoryRows key={organizationId+":"+i}
        contacts={all.slice(i*12,(i+1)*12)} organizationId={organizationId} cards={cards} revision={revision} onSelect={onSelect} onDial={onDial} callBusy={callBusy} renderWhatsApp={renderWhatsApp}/>)}
      {loading?<div role="status" className="flex min-h-24 flex-1 items-center justify-center gap-2 px-3 py-4 text-sm font-medium text-primary"><LoaderCircle size={20} className="animate-spin"/> Preparando agenda...</div>:error?<p role="alert" className="flex min-h-24 flex-1 items-center justify-center px-3 py-4 text-center text-sm text-destructive">{error}</p>:!all.length?<p className="flex min-h-24 flex-1 items-center justify-center px-3 py-4 text-center text-sm text-muted-foreground">Nenhum contato encontrado. Você pode salvar um novo número no PABX.</p>:null}
    </div></AdminProgressiveTable></AdminProgressiveViewport>
    <p className="shrink-0 text-[11px] text-muted-foreground">{loading?"Consultando contatos...":<>Mostrando {formatCount(contacts.length)} {contacts.length===1?"contato":"contatos"}{typeof matchedContacts==="number"?` de ${formatCount(matchedContacts)}`:""}</>}</p>
  </div>;
}
