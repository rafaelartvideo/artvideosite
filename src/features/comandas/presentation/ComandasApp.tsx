import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { onlineManager } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { BarChart3, ChevronLeft, House, LayoutGrid, LogOut, Moon, Package, ScanLine, Sun, Utensils, Wallet } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FSelect } from "@/shared/ui/admin/AdminFormControls";
import { AdminFeedbackHost, LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { errorText, useComandaBoard, useLaunchQueue } from "../application/useComandas";
import { needsReview } from "../domain/comanda-flow.mjs";
import { CashierScreen } from "./CashierScreen";
import { ConfirmAction } from "./ConfirmAction";
import { ComandasContext, type ComandasContextValue } from "./context";
import { ExitScreen } from "./ExitScreen";
import { FloorScreen } from "./FloorScreen";
import { HomeScreen } from "./HomeScreen";
import { ManagerScreen } from "./ManagerScreen";
import { StockScreen } from "./StockScreen";
import { TONES, useComandasSkin } from "./ui";
import { WaiterScreen } from "./WaiterScreen";

// `dock`: telas de operação, sempre à mão na barra do celular. Estoque e Gerente abrem pelo Início.
const SCREENS = [
  { id: "caixa", label: "Caixa", icon: Wallet, tone: TONES.orange, permission: "scale", dock: true, component: CashierScreen },
  { id: "garcom", label: "Garçom", icon: Utensils, tone: TONES.cyan, permission: "serve", dock: true, component: WaiterScreen },
  { id: "saida", label: "Saída", icon: ScanLine, tone: TONES.emerald, permission: "exit", dock: true, component: ExitScreen },
  { id: "salao", label: "Salão", icon: LayoutGrid, tone: TONES.violet, permission: "view", dock: true, component: FloorScreen },
  { id: "estoque", label: "Estoque", icon: Package, tone: TONES.amber, permission: "manage", dock: false, component: StockScreen },
  { id: "gerente", label: "Gerente", icon: BarChart3, tone: TONES.slate, permission: "manage", dock: false, component: ManagerScreen },
] as const;
const HOME = { id: "inicio", label: "Início", icon: House };

// Mesmo tema do CRM: quem usa escuro lá usa escuro aqui.
const THEME_KEY = "unionworld.admin.theme";
const HEADER_BUTTON = "motion-press flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60";
const RAIL_BUTTON = "motion-nav flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ";

export function ComandasApp() {
  const { activeOrganization, hasModule, hasPermission, signOut } = useAuth();
  useComandasSkin();
  const [dark, setDark] = useState(() => window.localStorage.getItem(THEME_KEY) === "dark");
  useEffect(() => {
    window.localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.dataset.adminTheme = dark ? "dark" : "light";
    return () => {
      document.documentElement.classList.remove("dark");
      delete document.documentElement.dataset.adminTheme;
    };
  }, [dark]);
  useEffect(() => {
    const previous = document.title;
    document.title = "Union World Comandas";
    return () => { document.title = previous; };
  }, []);

  const allowed = hasModule("comandas") && hasPermission("comandas.view");
  return <div className={"admin-crm min-h-dvh bg-background text-foreground" + (dark ? " dark" : "")}>
    <AdminFeedbackHost />
    {allowed && activeOrganization
      ? <Workspace organizationId={activeOrganization.organization_id} organizationName={activeOrganization.organization_name}
          dark={dark} onTheme={() => setDark((value) => !value)} onSignOut={signOut} />
      : <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
          <h1 className="text-xl font-black">Union World Comandas</h1>
          <p className="text-sm text-muted-foreground">{hasModule("comandas")
            ? "Seu cargo não tem permissão para usar as comandas. Peça ao gestor."
            : "O módulo Comandas não está ligado para " + (activeOrganization?.organization_name || "esta empresa") + "."}</p>
          <CompanySwitch />
          <AdminButton variant="secondary" onClick={() => signOut()}>Sair</AdminButton>
        </main>}
  </div>;
}

/** No subdomínio a empresa escolhida no CRM não vem junto: quem tem várias troca aqui. */
function CompanySwitch() {
  const { organizations, activeOrganization, setActiveOrganization } = useAuth();
  const own = (organizations || []).filter((organization) => organization.is_direct_member);
  if (own.length < 2) return null;
  return <div className="w-44 min-w-0 max-w-full">
    <FSelect value={activeOrganization?.organization_id || ""}
      options={own.map((organization) => ({ value: organization.organization_id, label: organization.organization_name }))}
      onChange={(event: { target: { value: string } }) => void setActiveOrganization(event.target.value)} />
  </div>;
}

function Workspace({ organizationId, organizationName, dark, onTheme, onSignOut }: {
  organizationId: string; organizationName: string; dark: boolean; onTheme: () => void; onSignOut: () => unknown;
}) {
  const { hasPermission } = useAuth();
  const { repository, board, error, refresh } = useComandaBoard(organizationId);
  const launches = useLaunchQueue(organizationId, refresh);
  const [params, setParams] = useSearchParams();
  const screens = SCREENS.filter((screen) => hasPermission("comandas." + screen.permission));
  // Quem só faz uma coisa (caixa, por exemplo) já abre nela; os demais abrem no Início.
  const work = screens.filter((item) => item.id !== "salao");
  const requested = params.get("tela") || (work.length === 1 ? work[0].id : "inicio");
  const screen = screens.find((item) => item.id === requested) || null;
  const select = (id: string, card?: number) => setParams((current) => {
    const next = new URLSearchParams(current);
    next.set("tela", id);
    if (card) next.set("comanda", String(card)); else next.delete("comanda");
    return next;
  }, { replace: true });
  const online = useSyncExternalStore((listener) => onlineManager.subscribe(listener), () => onlineManager.isOnline());
  const [discarding, setDiscarding] = useState<{ requestId: string; label: string } | null>(null);
  // Sem isto o botão "Enviar agora" só apareceria quando outra coisa redesenhasse a tela.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!launches.pending.length) return;
    const timer = setInterval(() => setTick((value) => value + 1), 30_000);
    return () => clearInterval(timer);
  }, [launches.pending.length]);

  const context = useMemo<ComandasContextValue | null>(() => board ? {
    organizationId, board, repository, refresh, launches, can: (permission) => hasPermission("comandas." + permission),
  } : null, [organizationId, board, repository, refresh, launches, hasPermission]);

  // No celular o Início fica no meio da barra, onde o polegar alcança.
  const work4 = screens.filter((item) => item.dock);
  const dock = [...work4.slice(0, Math.ceil(work4.length / 2)), HOME, ...work4.slice(Math.ceil(work4.length / 2))];
  const active = screen?.id || "inicio";
  const dockActive = screen?.dock ? screen.id : "inicio";
  const canServe = hasPermission("comandas.serve");

  return <div className="flex min-h-dvh">
    <aside className="sticky top-0 hidden h-dvh w-20 shrink-0 flex-col items-center gap-1 overflow-y-auto bg-[#151a23] p-2 text-white md:flex">
      <span className="mb-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-lg font-black" aria-hidden="true">C</span>
      <nav aria-label="Telas" className="flex w-full flex-col gap-1">
        {[HOME, ...screens].map((item) => <button key={item.id} type="button" onClick={() => select(item.id)} aria-current={active === item.id ? "page" : undefined}
          className={RAIL_BUTTON + (active === item.id ? "bg-primary text-primary-foreground" : "text-white/65 hover:bg-white/10 hover:text-white")}>
          <item.icon size={22} aria-hidden="true" />{item.label}
        </button>)}
      </nav>
      <div className="mt-auto flex w-full flex-col gap-1">
        <button type="button" onClick={onTheme} className={RAIL_BUTTON + "text-white/65 hover:bg-white/10 hover:text-white"}>
          {dark ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}{dark ? "Claro" : "Escuro"}
        </button>
        <button type="button" onClick={() => void onSignOut()} className={RAIL_BUTTON + "text-white/65 hover:bg-white/10 hover:text-white"}>
          <LogOut size={20} aria-hidden="true" />Sair
        </button>
      </div>
    </aside>

    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-border bg-card px-3 py-2 md:px-5">
        {screen && <button type="button" aria-label="Voltar ao início" onClick={() => select("inicio")} className={HEADER_BUTTON + " md:hidden"}><ChevronLeft size={22} aria-hidden="true" /></button>}
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-xs font-semibold text-muted-foreground">{board?.settings.restaurant_name || organizationName}</p>
          <h1 className="truncate text-lg font-black leading-tight">{screen?.label || "Comandas"}</h1>
        </div>
        <CompanySwitch />
        <button type="button" aria-label={dark ? "Tema claro" : "Tema escuro"} onClick={onTheme} className={HEADER_BUTTON + " md:hidden"}>
          {dark ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
        </button>
        <button type="button" aria-label="Sair" onClick={() => void onSignOut()} className={HEADER_BUTTON + " md:hidden"}><LogOut size={20} aria-hidden="true" /></button>
      </header>

      {launches.pending.length > 0 && <section role="status" className="flex flex-col gap-1 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
        <p className="font-bold">Lançamentos ainda não enviados ({launches.pending.length})</p>
        {launches.pending.map((entry) => <div key={entry.requestId} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 break-words">{entry.label}{entry.error ? " — " + entry.error : ""}</span>
          {needsReview(entry, Date.now()) && <AdminButton size="sm" variant="secondary" onClick={() => launches.retry(entry)}>Enviar agora</AdminButton>}
          <AdminButton size="sm" variant="ghost" onClick={() => setDiscarding(entry)}>Descartar</AdminButton>
        </div>)}
      </section>}
      {!online && <p role="alert" className="border-b border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-semibold">Sem internet: os dados na tela podem estar desatualizados.</p>}
      {discarding && <ConfirmAction
        title="Descartar lançamento"
        message={"Descartar " + discarding.label + "? Ele não será cobrado, a menos que já tenha chegado ao servidor."}
        confirmLabel="Descartar"
        variant="danger"
        onCancel={() => setDiscarding(null)}
        onConfirm={async () => { launches.discard(discarding.requestId); setDiscarding(null); }}
      />}
      {error && board && <p role="alert" className="border-b border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-semibold">Sem atualização: {errorText(error)}</p>}

      <main className="min-w-0 flex-1 p-3 pb-28 md:p-5">
        {context
          ? <ComandasContext.Provider value={context}>
              {screen ? <screen.component /> : <HomeScreen tiles={screens.map(({ id, label, icon, tone }) => ({ id, label, icon, tone }))}
                onOpen={select} onOpenCard={canServe ? (card) => select("garcom", card) : undefined} />}
            </ComandasContext.Provider>
          : error
            ? <div className="flex flex-col items-center gap-3 py-12 text-center">
                <p role="alert" className="text-sm font-semibold">{errorText(error)}</p>
                <AdminButton variant="secondary" onClick={() => void refresh()}>Tentar de novo</AdminButton>
              </div>
            : <LoadingState text="Abrindo comandas..." />}
      </main>
    </div>

    <nav aria-label="Telas do celular" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden">
      <div className="mx-auto flex w-full max-w-xl gap-1 p-1">
        {dock.map((item) => <button key={item.id} type="button" onClick={() => select(item.id)} aria-current={dockActive === item.id ? "page" : undefined}
          className={"motion-nav flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 "
            + (dockActive === item.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
          <item.icon size={22} aria-hidden="true" />{item.label}
        </button>)}
      </div>
    </nav>
  </div>;
}
