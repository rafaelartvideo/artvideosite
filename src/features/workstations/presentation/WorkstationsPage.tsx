import { AdminModuleLoading } from "@/shared/ui/admin/AdminFeedback";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, DownloadCloud, Image as ImageIcon, LayoutDashboard, Monitor, MonitorPlay, Settings2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminIconButton, OperationPageHeader, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { eventLabel, formatSeconds } from "../domain/workstation-format";
import { listPresence, listWorkstationActivity } from "../infrastructure/workstations.gateway";
import { OverviewTab } from "./OverviewTab";
import { LiveTab } from "./LiveTab";
import { CapturesTab } from "./CapturesTab";
import { UpdatesTab } from "./UpdatesTab";
import { StationsTab } from "./StationsTab";
import { WorkstationSettingsDialog, canOpenSettings } from "./WorkstationSettingsDialog";

type Tab = "overview" | "live" | "captures" | "computers" | "updates" | "activity";
const dayText = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

export function WorkstationsPage({ onBack }: { onBack?: () => void }) {
  const { activeOrganizationId, hasPermission } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const canManage = hasPermission("workstations.manage");
  const canMonitor = hasPermission("workstations.monitoring.view");
  const canLive = hasPermission("workstations.screens.live");
  const canRemote = hasPermission("workstations.remote.control");
  const canCaptures = hasPermission("workstations.captures.view");
  const canDeleteCaptures = hasPermission("workstations.captures.delete");
  const canUpdates = hasPermission("workstations.updates.manage");
  const settings = {
    settings: hasPermission("workstations.settings.manage"), stream: hasPermission("workstations.stream.manage"),
    updates: canUpdates, audit: hasPermission("workstations.audit.view"),
  };
  const tabs = useMemo(() => [
    { id: "overview" as const, label: "Visão geral", Icon: LayoutDashboard },
    ...(canLive ? [{ id: "live" as const, label: "Monitoramento ao vivo", Icon: MonitorPlay }] : []),
    ...(canCaptures ? [{ id: "captures" as const, label: "Capturas", Icon: ImageIcon }] : []),
    { id: "computers" as const, label: "Estações", Icon: Monitor },
    { id: "updates" as const, label: "Atualizações", Icon: DownloadCloud },
    ...(canMonitor ? [{ id: "activity" as const, label: "Atividade", Icon: Activity }] : []),
  ], [canLive, canCaptures, canMonitor]);
  if (!activeOrganizationId || !hasPermission("workstations.view")) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Sem permissão para acessar Estações de trabalho.</p>;
  }
  return <div className="flex min-h-full min-w-0 flex-col gap-4">
    <OperationPageHeader onBack={onBack} title={<span className="inline-flex min-w-0 items-center gap-2">Estações de trabalho
      {canOpenSettings(settings) && <AdminIconButton ariaLabel="Configurações" onClick={() => setSettingsOpen(true)}><Settings2 size={17} /></AdminIconButton>}
    </span>} />
    <AdminSubsectionTabs<Tab> ariaLabel="Seções de estações de trabalho" value={tab} items={tabs} onChange={setTab} />
    {tab === "overview" && <OverviewTab organizationId={activeOrganizationId} canUpdates={canUpdates} />}
    {tab === "live" && canLive && <LiveTab organizationId={activeOrganizationId} canLive={canLive} canCaptures={canCaptures} canRemote={canRemote} />}
    {tab === "captures" && canCaptures && <CapturesTab organizationId={activeOrganizationId} canDelete={canDeleteCaptures} />}
    {tab === "computers" && <StationsTab organizationId={activeOrganizationId} canManage={canManage} canMonitor={canMonitor} canLive={canLive} canRemote={canRemote} />}
    {tab === "updates" && <UpdatesTab organizationId={activeOrganizationId} canManage={canUpdates} />}
    {tab === "activity" && canMonitor && <ActivityTab organizationId={activeOrganizationId} />}
    {settingsOpen && canOpenSettings(settings) && <WorkstationSettingsDialog organizationId={activeOrganizationId} can={settings} onClose={() => setSettingsOpen(false)} />}
  </div>;
}

function ActivityTab({ organizationId }: { organizationId: string }) {
  const events = useQuery({ queryKey: ["workstations", organizationId, "activity"], queryFn: () => listWorkstationActivity(organizationId), staleTime: 30_000 });
  const presence = useQuery({ queryKey: ["workstations", organizationId, "presence"], queryFn: () => listPresence(organizationId, dayText(-6), dayText(0)), staleTime: 60_000 });
  if (presence.isPending && events.isPending) return <AdminModuleLoading className="flex-1" label="Carregando atividade" />;
  return <div className="space-y-4">
    <Section title="Presença nos últimos 7 dias" description="Totais agregados por computador. Sem teclas, sem títulos de janela e sem captura de tela.">
      {presence.isPending ? <AdminModuleLoading label="Carregando presença" />
        : presence.isError ? <p role="alert" className="text-sm text-red-600">Não foi possível carregar a presença.</p>
        : !presence.data?.length ? <p className="text-sm text-muted-foreground">Sem dados de presença. O monitoramento precisa estar ativo em Configurações → Monitoramento.</p>
        : <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-3">Computador</th><th className="pr-3">Online</th><th className="pr-3">Ativo</th><th className="pr-3">Ocioso</th><th>Bloqueado</th></tr></thead>
          <tbody>{presence.data.map(row => <tr key={row.workstation_id} className="border-t border-border"><td className="py-1.5 pr-3 font-medium">{row.name}</td>
            <td className="pr-3">{formatSeconds(row.online_seconds)}</td><td className="pr-3">{formatSeconds(row.active_seconds)}</td><td className="pr-3">{formatSeconds(row.idle_seconds)}</td><td>{formatSeconds(row.locked_seconds)}</td></tr>)}</tbody>
        </table></div>}
    </Section>
    <Section title="Histórico de atividade">
      {events.isPending ? <AdminModuleLoading label="Carregando histórico" />
        : events.isError ? <p role="alert" className="text-sm text-red-600">Não foi possível carregar o histórico.</p>
        : !events.data?.length ? <p className="text-sm text-muted-foreground">Nenhuma atividade registrada.</p>
        : <ul className="divide-y divide-border text-sm">{events.data.map(event => <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
          <span className="min-w-0 break-words"><span className="font-medium">{eventLabel(event.event_type)}</span>{event.workstation_name ? ` · ${event.workstation_name}` : ""}{event.actor_name ? ` · por ${event.actor_name}` : ""}</span>
          <time className="text-xs text-muted-foreground" dateTime={event.occurred_at}>{new Date(event.occurred_at).toLocaleString("pt-BR")}</time></li>)}</ul>}
    </Section>
  </div>;
}
