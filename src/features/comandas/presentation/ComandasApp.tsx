import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { onlineManager } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { BarChart3, LayoutGrid, LogOut, Moon, Scale, ScanLine, Sun, Utensils } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FSelect } from "@/shared/ui/admin/AdminFormControls";
import { AdminFeedbackHost, LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { errorText, useComandaBoard, useLaunchQueue } from "../application/useComandas";
import { needsReview } from "../domain/comanda-flow.mjs";
import { ConfirmAction } from "./ConfirmAction";
import { ComandasContext, type ComandasContextValue } from "./context";
import { ExitScreen } from "./ExitScreen";
import { FloorScreen } from "./FloorScreen";
import { ManagerScreen } from "./ManagerScreen";
import { ScaleScreen } from "./ScaleScreen";
import { WaiterScreen } from "./WaiterScreen";

const SCREENS = [
  { id: "balanca", label: "Balança", icon: Scale, permission: "scale", component: ScaleScreen },
  { id: "garcom", label: "Garçom", icon: Utensils, permission: "serve", component: WaiterScreen },
  { id: "saida", label: "Saída", icon: ScanLine, permission: "exit", component: ExitScreen },
  { id: "salao", label: "Salão", icon: LayoutGrid, permission: "view", component: FloorScreen },
  { id: "gerente", label: "Gerente", icon: BarChart3, permission: "manage", component: ManagerScreen },
] as const;

// Mesmo tema do CRM: quem usa escuro lá usa escuro aqui.
const THEME_KEY = "unionworld.admin.theme";

export function ComandasApp() {
  const { activeOrganization, hasModule, hasPermission, signOut } = useAuth();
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
  const screen = screens.find((item) => item.id === params.get("tela")) || screens[0];
  const select = (id: string) => setParams((current) => { const next = new URLSearchParams(current); next.set("tela", id); return next; }, { replace: true });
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

  const navigation = (vertical: boolean) => screens.map((item) => <button key={item.id} type="button" onClick={() => select(item.id)}
    aria-current={screen?.id === item.id ? "page" : undefined}
    className={"motion-nav flex items-center justify-center gap-2 rounded-lg font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 "
      + (vertical ? "w-full justify-start px-3 py-2.5 text-sm " : "min-w-0 flex-1 flex-col gap-0.5 py-2 text-[11px] ")
      + (screen?.id === item.id ? "bg-[#0131cd] text-white" : "text-white/70 hover:bg-white/10 hover:text-white")}>
    <item.icon size={18} aria-hidden="true" />{item.label}
  </button>);

  return <div className="flex min-h-dvh flex-col md:flex-row">
    <aside className="hidden w-52 shrink-0 flex-col gap-1 bg-[#0d1b2e] p-3 md:sticky md:top-0 md:flex md:h-dvh">
      <p className="mb-3 px-3 text-sm font-black text-white">Comandas</p>
      <nav aria-label="Telas" className="flex flex-col gap-1">{navigation(true)}</nav>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-border bg-card px-4 py-2">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-black">{screen?.label || "Comandas"}</h1>
          <p className="truncate text-xs text-muted-foreground">{board?.settings.restaurant_name || organizationName}</p>
        </div>
        <CompanySwitch />
        <AdminButton variant="ghost" ariaLabel={dark ? "Tema claro" : "Tema escuro"} aria-label={dark ? "Tema claro" : "Tema escuro"} onClick={onTheme}>
          {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </AdminButton>
        <AdminButton variant="ghost" ariaLabel="Sair" aria-label="Sair" onClick={() => void onSignOut()}><LogOut size={18} aria-hidden="true" /></AdminButton>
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

      <main className="min-w-0 flex-1 p-4 pb-24 md:pb-4">
        {context && screen
          ? <ComandasContext.Provider value={context}><screen.component /></ComandasContext.Provider>
          : error
            ? <div className="flex flex-col items-center gap-3 py-12 text-center">
                <p role="alert" className="text-sm font-semibold">{errorText(error)}</p>
                <AdminButton variant="secondary" onClick={() => void refresh()}>Tentar de novo</AdminButton>
              </div>
            : <LoadingState text="Abrindo comandas..." />}
      </main>
    </div>
    <nav aria-label="Telas" className="fixed inset-x-0 bottom-0 z-30 flex gap-1 bg-[#0d1b2e] p-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] md:hidden">{navigation(false)}</nav>
  </div>;
}
