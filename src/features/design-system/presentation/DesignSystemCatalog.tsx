import { useState } from "react";
import { Bell, Check, ChevronDown, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { cn } from "@/shared/domain/formatters";
import {
  AdminButton, AdminCard, AdminCardContent, AdminCardHeader, AdminDialog, AdminIconButton,
  AdminSectionEmpty, AdminSegmentedControl, PageHeader,
} from "@/shared/ui/admin/AdminLayout";
import { AdminDialogManagerProvider } from "@/shared/ui/admin/AdminDialogManager";
import { AdminFeedbackHost, EmptyState, InlineLoading, LoadingSpinner, StatusBadge, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { AdminSelect, CustomerTypeToggle, FCurrencyInput, FInput, FPhoneInput, FSelect, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { PaginationBar } from "@/shared/ui/admin/AdminPagination";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { SidebarItem } from "@/features/admin-shell/presentation/AdminNavigation";
import { SlidingIndicator, useSlidingIndicator } from "@/shared/ui/motion/sliding-indicator";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/primitives/radio-group";
import { Switch } from "@/shared/ui/primitives/switch";
import { Skeleton } from "@/shared/ui/primitives/skeleton";
import { Progress } from "@/shared/ui/primitives/progress";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/shared/ui/primitives/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { Home, ClipboardList, Users, Wallet, Settings } from "lucide-react";
import { STATUS_TONE_CLASSES, type StatusTone } from "@/shared/domain/status-tone";
import { OrderConclusionButton } from "@/features/orders/presentation/OrderConclusionButton";

/**
 * Catálogo interno do Design System do Union World.
 *
 * Disponível SOMENTE em desenvolvimento (`npm run dev:crm`, rota /design-system):
 * a rota não existe no build de produção (import.meta.env.DEV é substituído por
 * `false` e o chunk é eliminado). Não depende de login nem de dados reais.
 * Documente aqui toda variante nova de componente compartilhado.
 */

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const CRM_TONES: { tone: StatusTone; nome: string; uso: string }[] = [
  { tone: "success", nome: "Verde", uso: "sucesso, conclusão, resultado positivo" },
  { tone: "danger", nome: "Vermelho", uso: "atraso, perda, situação crítica" },
  { tone: "warning", nome: "Âmbar", uso: "atenção, pendência, prazo próximo" },
  { tone: "progress", nome: "Azul", uso: "informação, em andamento" },
  { tone: "review", nome: "Violeta", uso: "prioridade, oportunidade comercial" },
  { tone: "neutral", nome: "Cinza", uso: "inativo, cancelado, neutro" },
];

function Block({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return <AdminCard>
    <AdminCardHeader><div><h2 className="text-sm font-bold text-foreground">{title}</h2>{note && <p className="mt-0.5 text-xs font-normal text-muted-foreground">{note}</p>}</div></AdminCardHeader>
    <AdminCardContent className="space-y-4">{children}</AdminCardContent>
  </AdminCard>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-3">
    <span className="w-28 shrink-0 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{label}</span>
    <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
  </div>;
}

const NAV = [
  { id: "home", label: "Início", icon: Home },
  { id: "orders", label: "Ordens de serviço", icon: ClipboardList },
  { id: "customers", label: "Clientes", icon: Users },
  { id: "finance", label: "Financeiro", icon: Wallet },
  { id: "settings", label: "Configurações", icon: Settings },
];

function SidebarDemo({ collapsed }: { collapsed: boolean }) {
  const [active, setActive] = useState("home");
  const indicator = useSlidingIndicator<HTMLElement>(`${active}:${collapsed}`);
  return <aside className={cn("overflow-hidden rounded-xl bg-[#0d1b2e] py-3 transition-[width] duration-200", collapsed ? "w-[72px]" : "w-60")} data-demo="sidebar">
    <nav ref={indicator.containerRef} aria-label="Demonstração do menu" className="relative">
      <SlidingIndicator rect={indicator.rect} ready={indicator.ready} axis="y"
        className="border-l-[4px] border-[var(--admin-menu-active-marker)] bg-[#1c3153] dark:bg-[#223553]" />
      {NAV.map(item => <SidebarItem key={item.id} item={item} active={active === item.id} collapsed={collapsed} onClick={() => setActive(item.id)} />)}
    </nav>
  </aside>;
}

function AsyncButtonsDemo() {
  const [ok, setOk] = useState(0);
  return <div className="space-y-3">
    <Row label="Salvar → Salvo">
      <AdminButton feedback successText="Salvo" loadingText="Salvando..." onClick={async () => { await wait(900); setOk(v => v + 1); }}><Save size={16} /> Salvar</AdminButton>
      <span className="text-xs text-muted-foreground">Sucesso só aparece depois que a Promise conclui ({ok}×).</span>
    </Row>
    <Row label="Falha">
      <AdminButton feedback variant="secondary" errorText="Não salvou" loadingText="Enviando..." onClick={async () => { await wait(700); throw new Error("falha simulada"); }}>Enviar (falha)</AdminButton>
    </Row>
    <Row label="Confirmar">
      <AdminButton feedback variant="success" successText="Confirmado" loadingText="Confirmando..." onClick={async () => { await wait(800); }}>Confirmar</AdminButton>
    </Row>
  </div>;
}

function SwitchDemo() {
  const [a, setA] = useState(true);
  const [busy, setBusy] = useState(false);
  const [b, setB] = useState(false);
  return <div className="space-y-3">
    <Row label="Estados">
      <Switch aria-label="Desligado" /> <Switch aria-label="Ligado" defaultChecked />
      <Switch aria-label="Desabilitado" disabled /> <Switch aria-label="Desabilitado ligado" disabled defaultChecked />
      <Switch aria-label="Carregando" loading defaultChecked />
    </Row>
    <Row label="Interativo"><Switch aria-label="Interativo" checked={a} onCheckedChange={setA} /><span className="text-xs text-muted-foreground">{a ? "Ativado" : "Desativado"}</span></Row>
    <Row label="Assíncrono">
      <Switch aria-label="Assíncrono" checked={b} loading={busy} onCheckedChange={async next => { setBusy(true); await wait(800); setB(next); setBusy(false); }} />
      <span className="text-xs text-muted-foreground">Bloqueado até o resultado real.</span>
    </Row>
    <FToggle label="FToggle (rótulo + descrição)" description="Mesmo Switch compartilhado, com texto." checked={a} onChange={setA} />
  </div>;
}

export default function DesignSystemCatalog() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [tab, setTab] = useState("one");
  const [collapsed, setCollapsed] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [seg, setSeg] = useState("a");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [select, setSelect] = useState("b");
  const [customer, setCustomer] = useState<"PF" | "PJ">("PF");
  const [baixa, setBaixa] = useState(false);
  const [baixaTab, setBaixaTab] = useState("dados");

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    document.documentElement.dataset.adminTheme = next ? "dark" : "light";
  };
  if (typeof document !== "undefined" && !document.documentElement.dataset.adminTheme) document.documentElement.dataset.adminTheme = dark ? "dark" : "light";

  return <AdminDialogManagerProvider><TooltipProvider>
    <div className={cn("admin-crm min-h-screen bg-background p-4 text-foreground sm:p-8", dark && "dark")} data-catalog="design-system">
      <AdminFeedbackHost />
      <div className="mx-auto max-w-5xl space-y-5">
        <PageHeader title="Design System — Union World" subtitle="Catálogo interno (somente desenvolvimento). Componentes compartilhados, estados e motion."
          actions={<AdminButton variant="secondary" onClick={toggleTheme} aria-pressed={dark}>{dark ? "Tema escuro" : "Tema claro"}</AdminButton>} />

        <Block title="Semântica de cores do CRM" note="STATUS_TONE_CLASSES — fundos suaves, ícones e badges padronizados; sem gradiente, brilho ou sombra colorida.">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-crm-tones="true">
            {CRM_TONES.map(t => <div key={t.tone} className={cn("min-w-0 rounded-lg border border-border p-3", STATUS_TONE_CLASSES[t.tone].surface)}>
              <p className={cn("flex items-center gap-2 text-xs font-semibold", STATUS_TONE_CLASSES[t.tone].text)}><span className={cn("size-2 rounded-full", STATUS_TONE_CLASSES[t.tone].dot)} />{t.nome}</p>
              <p className={cn("mt-1 text-base font-semibold tabular-nums", STATUS_TONE_CLASSES[t.tone].text)}>1.234</p>
              <p className="mt-1 text-xs text-muted-foreground">{t.uso}</p>
              <span className={cn("mt-2 inline-block rounded-full border px-2 py-0.5 text-xs font-semibold", STATUS_TONE_CLASSES[t.tone].badge)}>{t.nome}</span>
            </div>)}
          </div>
        </Block>

        <Block title="Tokens de motion" note="design-tokens.css — reduzir movimento do sistema zera todas as durações.">
          <div className="grid gap-2 text-xs sm:grid-cols-2">
            {[["press", "90 ms", "clique"], ["hover", "120 ms", "hover/foco"], ["state", "180 ms", "toggle/check"], ["overlay-in / out", "140 / 100 ms", "modal/popover"], ["nav", "220 ms", "indicadores"], ["panel", "200 ms", "drawer/expansão"]].map(([name, ms, use]) =>
              <div key={name} className="flex items-center justify-between rounded-lg border border-border px-3 py-2"><code>--motion-duration-{name}</code><span className="text-muted-foreground">{ms} · {use}</span></div>)}
          </div>
        </Block>

        <Block title="Botões" note="Variantes, estados e feedback de ação assíncrona.">
          <Row label="Variantes">
            {(["primary", "secondary", "tertiary", "quaternary", "success", "warning", "danger", "ghost"] as const).map(v => <AdminButton key={v} variant={v}>{v}</AdminButton>)}
          </Row>
          <Row label="Tamanhos"><AdminButton size="sm">sm</AdminButton><AdminButton size="md">md</AdminButton><AdminButton size="lg">lg</AdminButton></Row>
          <Row label="Estados"><AdminButton>Normal</AdminButton><AdminButton disabled>Desabilitado</AdminButton><AdminButton loading loadingText="Salvando...">Salvar</AdminButton></Row>
          <Row label="Ícones">
            <AdminIconButton ariaLabel="Editar item"><Pencil size={15} /></AdminIconButton>
            <AdminIconButton variant="danger" ariaLabel="Excluir item"><Trash2 size={15} /></AdminIconButton>
            <AdminIconButton variant="warning" ariaLabel="Inativar item" />
            <AdminIconButton loading ariaLabel="Carregando" />
          </Row>
          <AsyncButtonsDemo />
        </Block>

        <Block title="Toggles e controles" note="Switch compartilhado, checkbox, radio e controle segmentado.">
          <SwitchDemo />
          <Row label="Checkbox"><Checkbox aria-label="a" /><Checkbox aria-label="b" defaultChecked /><Checkbox aria-label="c" disabled /></Row>
          <Row label="Radio"><RadioGroup defaultValue="x" className="flex gap-4"><RadioGroupItem value="x" aria-label="x" /><RadioGroupItem value="y" aria-label="y" /><RadioGroupItem value="z" aria-label="z" disabled /></RadioGroup></Row>
          <Row label="Segmentado"><AdminSegmentedControl className="grid-flow-col" value={seg} onChange={setSeg} options={[{ value: "a", label: "Dia" }, { value: "b", label: "Semana" }, { value: "c", label: "Mês" }]} /></Row>
          <CustomerTypeToggle value={customer} onChange={setCustomer} />
        </Block>

        <Block title="Campos de formulário">
          <div className="grid gap-3 sm:grid-cols-2">
            <FInput label="Nome" value="" onChange={() => undefined} placeholder="Texto" />
            <FInput label="Com erro" value="abc" onChange={() => undefined} error="Campo obrigatório" required />
            <FInput label="Desabilitado" value="Somente leitura" onChange={() => undefined} disabled />
            <FInput label="Carregando" value="" onChange={() => undefined} loading />
            <FPhoneInput label="Telefone" value="" onChange={() => undefined} />
            <FCurrencyInput label="Valor" value="1250,00" onChange={() => undefined} />
            <FSelect label="Select" value={select} onChange={(event: { target: { value: string } }) => setSelect(event.target.value)} options={[{ value: "a", label: "Opção A" }, { value: "b", label: "Opção B" }]} />
            <div><span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">AdminSelect</span><AdminSelect value={select} onValueChange={setSelect} options={[{ value: "a", label: "Opção A" }, { value: "b", label: "Opção B" }]} /></div>
          </div>
          <FTextarea label="Observações" rows={2} value="" onChange={() => undefined} />
        </Block>

        <Block title="Navegação" note="Indicador compartilhado que desliza entre itens (menu lateral) e abas.">
          <Row label="Abas">
            <div className="min-w-0 flex-1">
              <AdminSubsectionTabs ariaLabel="Demonstração de abas" value={tab} onChange={setTab}
                items={[{ id: "one", label: "Visão geral", Icon: Home }, { id: "two", label: "Receber", count: 12, countTone: "pending" }, { id: "three", label: "Pagar", count: 3 }, { id: "four", label: "Cancelados", disabled: true }]} />
            </div>
          </Row>
          <div className="flex flex-wrap items-start gap-6">
            <SidebarDemo collapsed={collapsed} />
            <AdminButton variant="secondary" size="sm" onClick={() => setCollapsed(v => !v)}>{collapsed ? "Expandir" : "Recolher"} menu</AdminButton>
          </div>
        </Block>

        <Block title="Sobreposições" note="Modal com transição curta, tooltip, popover e menus.">
          <Row label="Modal"><AdminButton onClick={() => setDialog(true)}>Abrir modal</AdminButton></Row>
          <Row label="Menus">
            <DropdownMenu><DropdownMenuTrigger asChild><AdminButton variant="secondary">Menu <ChevronDown size={14} /></AdminButton></DropdownMenuTrigger>
              <DropdownMenuContent><DropdownMenuItem>Editar</DropdownMenuItem><DropdownMenuItem>Duplicar</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
            <Popover><PopoverTrigger asChild><AdminButton variant="secondary">Popover</AdminButton></PopoverTrigger><PopoverContent>Conteúdo do popover.</PopoverContent></Popover>
            <Tooltip><TooltipTrigger asChild><AdminButton variant="ghost">Tooltip</AdminButton></TooltipTrigger><TooltipContent>Dica rápida</TooltipContent></Tooltip>
          </Row>
          <AdminDialog open={dialog} onClose={() => setDialog(false)} title="Modal de exemplo" description="Cabeçalho, corpo com scroll e rodapé fixo."
            footer={<><AdminButton variant="secondary" onClick={() => setDialog(false)}>Cancelar</AdminButton><AdminButton feedback successText="Salvo" loadingText="Salvando..." onClick={async () => { await wait(700); }}>Salvar</AdminButton></>}>
            <div className="space-y-3"><FInput label="Campo" value="" onChange={() => undefined} /><p className="text-sm text-muted-foreground">Transição de 140 ms na abertura e 100 ms no fechamento.</p></div>
          </AdminDialog>
        </Block>

        <Block title="Regressões de layout" note="Botão com ícone + carregamento (sem separador/gap perdido) e modal com abas (indicador não pode deslizar ao abrir).">
          <Row label="Concluir"><OrderConclusionButton label="Concluir" compact /><OrderConclusionButton label="Concluir OS" /><OrderConclusionButton label="Concluir OS" loading /><OrderConclusionButton compact label="Concluir" loading /><AdminButton loadingText="Salvando..." onClick={async () => { await wait(600); }}><Save size={15} /> Salvar com ícone</AdminButton></Row>
          <Row label="Modal com abas">
            <AdminSubsectionTabs ariaLabel="Abas da página" value={tab} onChange={setTab} items={[{ id: "one", label: "Receber" }, { id: "two", label: "Pagar" }]} />
            <AdminButton variant="secondary" onClick={() => setBaixa(true)}>Abrir baixa</AdminButton>
          </Row>
          <AdminDialog open={baixa} onClose={() => setBaixa(false)} title="Baixa de lançamento" description="Abas internas."
            footer={<AdminButton variant="secondary" onClick={() => setBaixa(false)}>Fechar</AdminButton>}>
            <AdminSubsectionTabs ariaLabel="Abas da baixa" value={baixaTab} onChange={setBaixaTab} items={[{ id: "dados", label: "Dados" }, { id: "pagamento", label: "Pagamento" }, { id: "historico", label: "Histórico" }]} />
            <p className="mt-4 text-sm text-muted-foreground">Conteúdo da aba {baixaTab}.</p>
          </AdminDialog>
        </Block>

        <Block title="Feedbacks, status e carregamento">
          <Row label="Notificações">
            <AdminButton variant="success" size="sm" onClick={() => notifyAdmin("Registro salvo com sucesso.", "success")}><Check size={14} /> Sucesso</AdminButton>
            <AdminButton variant="danger" size="sm" onClick={() => notifyAdmin("Não foi possível salvar.", "error")}>Erro</AdminButton>
            <AdminButton variant="warning" size="sm" onClick={() => notifyAdmin("Revise os campos.", "warning")}><Bell size={14} /> Aviso</AdminButton>
          </Row>
          <Row label="Status"><StatusBadge status="Em andamento" color="#2563eb" /><StatusBadge status="Concluída" color="#059669" /><StatusBadge status="Atrasada" color="#dc2626" /></Row>
          <Row label="Carregando"><LoadingSpinner size="sm" /><InlineLoading text="Carregando..." /><Progress value={62} className="w-40" /></Row>
          <Row label="Skeleton"><Skeleton className="h-4 w-40" /><Skeleton className="h-9 w-24" /></Row>
          <EmptyState title="Nenhum registro" message="Estado vazio com ação." onAdd={() => notifyAdmin("Adicionar", "success")} addLabel="Adicionar" />
          <AdminSectionEmpty compact>Nada por aqui.</AdminSectionEmpty>
        </Block>

        <Block title="Tabela e paginação">
          <AdminCard className="shadow-none">
            <table><thead><tr><th className="text-left">OS</th><th className="text-left">Cliente</th><th className="text-right">Valor</th><th /></tr></thead>
              <tbody>{[1, 2, 3].map(n => <tr key={n}><td>#{1000 + n}</td><td>Cliente {n}</td><td className="text-right">R$ {n * 125},00</td><td className="text-right"><AdminIconButton ariaLabel="Editar"><Pencil size={14} /></AdminIconButton></td></tr>)}</tbody></table>
          </AdminCard>
          <PaginationBar page={page} pageSize={pageSize} totalItems={87} onPageChange={setPage} onPageSizeChange={setPageSize} storageKey="design-system-catalog" />
        </Block>
        <div className="pb-8 text-center text-xs text-muted-foreground"><Plus size={12} className="inline" /> Adicione novas variantes aqui ao criar componentes compartilhados.</div>
      </div>
    </div>
  </TooltipProvider></AdminDialogManagerProvider>;
}
