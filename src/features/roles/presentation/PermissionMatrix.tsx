import { useMemo, useState, type ElementType } from "react";
import { Smartphone, Search, Settings2, ChevronDown, Printer, PhoneCall, Headset, Store, Ticket, RadioTower, Wrench, ClipboardList, UsersRound, Wallet, Receipt, Package, CalendarDays, MapPinned, LayoutDashboard, ShieldCheck, Bell, Globe, MessageSquare, Bot, ShoppingCart, ListChecks, UserRoundCog, FileText, Eye, SlidersHorizontal } from "lucide-react";
import { FToggle } from "@/shared/ui/admin/AdminFormControls";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { buildPermissionGroups, permissionLabelForEditor, permissionPresentationKind, permissionEditorAdvanced, type PermissionRecord, type PermissionPresentationKind } from "@/features/employees/domain/permission-taxonomy";

type Props = {
  permissions: PermissionRecord[];
  selectedIds: ReadonlySet<string>;
  inheritedIds?: ReadonlySet<string>;
  individualIds?: ReadonlySet<string>;
  deniedIds?: ReadonlySet<string>;
  allowInheritedOverrides?: boolean;
  canManage: boolean;
  onToggle: (permission: PermissionRecord) => void;
  onToggleMany?: (permissions: PermissionRecord[]) => void;
};


const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const kinds: Array<{ key: PermissionPresentationKind; title: string }> = [
  { key: "visual", title: "Visualizar" },
  { key: "actions", title: "Ações" },
];
const icons: Record<string, ElementType> = {
  "Aplicativos": Smartphone, "Ferramentas": Wrench, "Impressão": Printer, "Impressão / Modelos": Printer, "Atendimentos": WhatsAppBrandIcon,
  "PABX Union": PhoneCall, "SAC Digital": Headset, "Marketplace Union": Store, "Union Senhas": Ticket, "Union IA": Bot, "Leitura de documentos com IA": Bot,
  "Anatel": RadioTower, "Ordens de Serviço": ClipboardList, "Monitoramento de OS": ClipboardList, "Painel do Técnico": Wrench,
  "Cadastros": UsersRound, "Cadastros — Acesso ao sistema": UserRoundCog, "Funções e Permissões": ShieldCheck,
  "Financeiro": Wallet, "Fiscal": Receipt, "Notas de serviço": Receipt, "Estoque": Package, "Vendas": ShoppingCart, "PDV": ShoppingCart,
  "Agenda": CalendarDays, "Compromissos e Tarefas": ListChecks, "Logística": MapPinned, "Dashboard": LayoutDashboard,
  "Notificações": Bell, "Site": Globe, "Chat interno": MessageSquare, "Documentos": FileText, "Checklists": ListChecks,
  "Acesso geral": Wrench, "Configurações": Settings2, "Tabela": SlidersHorizontal, "Acesso": Eye,
};
const iconFor=(name:string):ElementType=>icons[name] || (name.startsWith("Atendimento")?WhatsAppBrandIcon:Settings2);
const count=(items:PermissionRecord[],selected:ReadonlySet<string>)=>items.filter(p=>selected.has(p.id)).length;
const matches=(p:PermissionRecord,group:string,section:string,term:string)=>!term||normalize([permissionLabelForEditor(p),p.description||"",p.key,group,section].join(" ")).includes(term);
type Filter="all"|"active"|"inactive";

export function PermissionMatrix({ permissions, selectedIds, inheritedIds, individualIds, deniedIds, allowInheritedOverrides = false, canManage, onToggle, onToggleMany }: Props) {
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState<Filter>("all");
  const [moduleName,setModuleName]=useState("");
  const [sectionsByModule,setSectionsByModule]=useState<Record<string,string>>({});
  const [advanced,setAdvanced]=useState(false);
  const term=normalize(search.trim());
  const catalog=useMemo(()=>buildPermissionGroups(permissions),[permissions]);
  const groups=catalog.map(group=>{
    const sections=group.sections.map(section=>({...section,permissions:section.permissions.filter(p=>matches(p,group.name,section.name,term)&&(filter==="all"||selectedIds.has(p.id)===(filter==="active")))})).filter(section=>section.permissions.length>0);
    return {...group,sections,permissions:sections.flatMap(section=>section.permissions)};
  }).filter(group=>group.permissions.length>0);
  const group=groups.find(g=>g.name===moduleName)||groups.find(g=>g.name==="Ferramentas")||groups[0];
  const section=group?.sections.find(s=>s.name===sectionsByModule[group.name])||group?.sections.find(s=>s.name==="Impressão")||group?.sections[0];
  const total=catalog.flatMap(g=>g.permissions);
  const showAdvanced=advanced||Boolean(term)||filter!=="all";
  const editable=(items:PermissionRecord[])=>items.filter(p=>allowInheritedOverrides||!inheritedIds?.has(p.id));
  const selectModule=(name:string)=>{setModuleName(name);setAdvanced(false);};
  const selectSection=(name:string)=>{if(group)setSectionsByModule(current=>({...current,[group.name]:name}));setAdvanced(false);};
  const GroupAction=({items}:{items:PermissionRecord[]})=>{
    const candidates=editable(items);
    if(!canManage||!onToggleMany||!candidates.length)return null;
    return <button type="button" className="shrink-0 rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold text-primary hover:bg-muted" onClick={()=>onToggleMany(candidates)}>{candidates.every(p=>selectedIds.has(p.id))?"Desmarcar":"Marcar"} grupo</button>;
  };
  const renderPermission=(permission:PermissionRecord)=>{
    const inherited=Boolean(inheritedIds?.has(permission.id));
    const checked=selectedIds.has(permission.id);
    const status=inherited?(!checked&&allowInheritedOverrides?"Desativada individualmente":"Herdada"):individualIds?.has(permission.id)?"Individual":null;
    const description=[permission.description&&permission.description!==permissionLabelForEditor(permission)?permission.description:"",status,deniedIds?.has(permission.id)&&checked?"Alteração não salva":""].filter(Boolean).join(" · ");
    return <div key={permission.id} className="flex min-w-0 items-center rounded-lg border border-border/70 bg-card px-3 py-3 transition-colors hover:bg-muted/30">
      <FToggle label={permissionLabelForEditor(permission)} description={description||undefined} checked={checked} disabled={!canManage||(inherited&&!allowInheritedOverrides)} onChange={()=>onToggle(permission)}/>
    </div>;
  };
  const GroupIcon=iconFor(group?.name||"");
  const SectionIcon=iconFor(section?.name||"");
  return <div className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="relative min-w-[180px] flex-1">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
        <input type="search" aria-label="Buscar permissões" placeholder="Buscar permissões" value={search} onChange={event=>setSearch(event.target.value)} className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm text-foreground outline-none focus:ring-1 focus:ring-ring"/>
      </div>
      <div role="group" aria-label="Filtrar permissões" className="flex shrink-0 items-center gap-1 rounded-lg border border-border bg-muted/30 p-1">
        {([{id:"all",label:"Todas"},{id:"active",label:"Ativas"},{id:"inactive",label:"Inativas"}] as const).map(item=><button key={item.id} type="button" aria-pressed={filter===item.id} onClick={()=>setFilter(item.id)} className={"rounded-md px-2.5 py-1.5 text-xs font-semibold "+(filter===item.id?"bg-card text-primary shadow-sm":"text-muted-foreground hover:text-foreground")}>{item.label}</button>)}
      </div>
      <span className="shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">{count(total,selectedIds)}/{total.length} ativas</span>
    </div>
    <div className="grid min-w-0 gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Módulos de permissões" className="min-w-0">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Módulos</p>
        <div className="flex gap-1 overflow-x-auto pb-2 md:max-h-[55dvh] md:flex-col md:overflow-y-auto md:overflow-x-hidden md:pr-1">
          {groups.map(group=>{const Icon=iconFor(group.name);const original=catalog.find(g=>g.name===group.name)?.permissions||group.permissions;const active=group.name===(moduleName&&groups.some(g=>g.name===moduleName)?moduleName:groups.find(g=>g.name==="Ferramentas")?.name||groups[0]?.name);
            return <button key={group.name} type="button" aria-current={active?"true":undefined} onClick={()=>selectModule(group.name)} className={"flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-semibold "+(active?"border-primary/30 bg-primary/10 text-primary":"border-transparent text-foreground hover:bg-muted/60")}>
              <Icon size={17} className="shrink-0"/><span className="min-w-0 flex-1 break-words">{group.name}</span><span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">{count(original,selectedIds)}/{original.length}</span>
            </button>;
          })}
        </div>
      </nav>
      {group&&section?<section aria-label={group.name} className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2"><GroupIcon size={22} className="shrink-0 text-primary"/><h3 className="text-lg font-bold text-foreground">{group.name}</h3></div>
          <GroupAction items={group.permissions}/>
        </div>
        {group.sections.length>1&&<nav aria-label="Subseções de permissões" className="flex flex-wrap gap-1.5 border-b border-border pb-3">
          {group.sections.map(s=>{const Icon=iconFor(s.name);const active=section.name===s.name;return <button key={s.name} type="button" aria-pressed={active} onClick={()=>selectSection(s.name)} className={"flex items-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-semibold "+(active?"border-primary/40 bg-primary/10 text-primary":"border-border text-muted-foreground hover:text-foreground")}><Icon size={15}/>{s.name}<span className="text-[10px] tabular-nums">{count(s.permissions,selectedIds)}/{s.permissions.length}</span></button>})}
        </nav>}
        <div className="flex items-center gap-2"><SectionIcon size={19} className="shrink-0 text-muted-foreground"/><h4 className="text-base font-semibold text-foreground">{section.name}</h4></div>
        <p className="text-xs text-muted-foreground">Visualização e ações independentes. Ao desativar um acesso, seus direitos dependentes também podem ser desativados.</p>
        {kinds.map(kind=>{
          const items=section.permissions.filter(permission=>permissionPresentationKind(permission)===kind.key);
          if(!items.length)return null;
          const visible=items.filter(p=>showAdvanced||!permissionEditorAdvanced(p));
          return <div key={kind.key} className="space-y-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h5 className="text-sm font-bold text-foreground">{group.name === "Notificações" && kind.key==="actions"?"Receber":kind.title}<span className="ml-2 text-xs font-normal tabular-nums text-muted-foreground">{count(items,selectedIds)}/{items.length}</span></h5><GroupAction items={visible}/></div>
            <div className="grid min-w-0 grid-cols-1 gap-2 xl:grid-cols-2">{visible.map(renderPermission)}</div>
          </div>;
        })}
        {section.permissions.some(permissionEditorAdvanced)&&!term&&filter==="all"&&<button type="button" aria-expanded={advanced} onClick={()=>setAdvanced(v=>!v)} className="flex w-full items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-left text-xs font-semibold text-muted-foreground hover:bg-muted/40"><span className="flex items-center gap-2"><SlidersHorizontal size={16}/> {advanced?"Ocultar":"Mostrar"} permissões avançadas ({section.permissions.filter(permissionEditorAdvanced).length})</span><ChevronDown size={16} className={advanced?"rotate-180":""}/></button>}
      </section>:<div className="rounded-lg border border-border py-8 text-center text-sm text-muted-foreground">Nenhuma permissão encontrada.</div>}
    </div>
  </div>;
}
