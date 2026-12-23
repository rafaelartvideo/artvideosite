import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Cpu, DownloadCloud, Image as ImageIcon, LayoutDashboard, Link2, Monitor, MonitorPlay, Settings2, Wifi, WifiOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminCard, AdminDialog, PageHeader, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { ConfirmDialog, EmptyState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import {
  AGENT_KEYS, AGENT_LABELS, POLICY_LIMITS, eventLabel, formatLastSeen, formatSeconds, validatePolicy,
  type AgentKey, type WorkstationPolicy, type WorkstationRow,
} from "../domain/workstation-format";
import {
  createEnrollmentCode, getWorkstationInventory, listPresence, listWorkstationActivity, listWorkstations, renameWorkstation,
  revokeWorkstation, saveWorkstationPolicy, setWorkstationAgent, type EnrollmentCode,
} from "../infrastructure/workstations.gateway";
import { getOverview, listLiveSessions, requestStationUpdate, setStationScreens } from "../infrastructure/screens.gateway";
import { isOutdated } from "../domain/screens-format";
import { OverviewTab, useLatestWindowsVersion } from "./OverviewTab";
import { LiveTab } from "./LiveTab";
import { CapturesTab } from "./CapturesTab";
import { UpdatesTab } from "./UpdatesTab";
import { PrivacySection, ScreenPolicySection, StreamSection, useScreenConfig } from "./ScreenSettings";

type Tab = "overview" | "live" | "captures" | "computers" | "updates" | "activity" | "settings";
const dayText = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

export function WorkstationsPage() {
  const { activeOrganizationId, hasPermission } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  const canManage = hasPermission("workstations.manage");
  const canMonitor = hasPermission("workstations.monitoring.view");
  const canSettings = hasPermission("workstations.settings.manage");
  const canLive = hasPermission("workstations.screens.live");
  const canCaptures = hasPermission("workstations.captures.view");
  const canDeleteCaptures = hasPermission("workstations.captures.delete");
  const canStream = hasPermission("workstations.stream.manage");
  const canUpdates = hasPermission("workstations.updates.manage");
  const canAudit = hasPermission("workstations.audit.view");
  const showSettings = canSettings || canStream || canAudit;
  const tabs = useMemo(() => [
    { id: "overview" as const, label: "Visão geral", Icon: LayoutDashboard },
    ...(canLive ? [{ id: "live" as const, label: "Monitoramento ao vivo", Icon: MonitorPlay }] : []),
    ...(canCaptures ? [{ id: "captures" as const, label: "Capturas", Icon: ImageIcon }] : []),
    { id: "computers" as const, label: "Estações", Icon: Monitor },
    { id: "updates" as const, label: "Atualizações", Icon: DownloadCloud },
    ...(canMonitor ? [{ id: "activity" as const, label: "Atividade", Icon: Activity }] : []),
    ...(showSettings ? [{ id: "settings" as const, label: "Configurações", Icon: Settings2 }] : []),
  ], [canLive, canCaptures, canMonitor, showSettings]);
  if (!activeOrganizationId || !hasPermission("workstations.view")) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Sem permissão para acessar Estações de trabalho.</p>;
  }
  return <div className="min-w-0 space-y-4">
    <PageHeader title="Estações de trabalho" subtitle="Computadores com o Union World instalado: estado, monitoramento de telas ao vivo e por capturas, versões e atividade. Tudo desligado por padrão e sempre com indicador visível no computador." />
    <AdminSubsectionTabs<Tab> ariaLabel="Seções de estações de trabalho" value={tab} items={tabs} onChange={setTab} />
    {tab === "overview" && <OverviewTab organizationId={activeOrganizationId} canUpdates={canUpdates} />}
    {tab === "live" && canLive && <LiveTab organizationId={activeOrganizationId} canLive={canLive} canCaptures={canCaptures} />}
    {tab === "captures" && canCaptures && <CapturesTab organizationId={activeOrganizationId} canDelete={canDeleteCaptures} />}
    {tab === "computers" && <ComputersTab organizationId={activeOrganizationId} canManage={canManage} canMonitor={canMonitor} />}
    {tab === "updates" && <UpdatesTab organizationId={activeOrganizationId} canManage={canUpdates} />}
    {tab === "activity" && canMonitor && <ActivityTab organizationId={activeOrganizationId} />}
    {tab === "settings" && showSettings && <div className="space-y-6">
      {canSettings && <SettingsTab organizationId={activeOrganizationId} />}
      {canSettings && <ScreenPolicySection organizationId={activeOrganizationId} />}
      {(canStream || canSettings) && <StreamSection organizationId={activeOrganizationId} />}
      <PrivacySection />
      {canAudit && <LiveSessionsAudit organizationId={activeOrganizationId} />}
    </div>}
  </div>;
}

function ComputersTab({ organizationId, canManage, canMonitor }: { organizationId: string; canManage: boolean; canMonitor: boolean }) {
  const queryClient = useQueryClient();
  const key = ["workstations", organizationId, "list"];
  const query = useQuery({ queryKey: key, queryFn: () => listWorkstations(organizationId), refetchInterval: 30_000, staleTime: 15_000 });
  const [code, setCode] = useState<EnrollmentCode | null>(null);
  const [label, setLabel] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [revoking, setRevoking] = useState<WorkstationRow | null>(null);
  const [renaming, setRenaming] = useState<WorkstationRow | null>(null);
  const [newName, setNewName] = useState("");
  const [details, setDetails] = useState<WorkstationRow | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });
  const fail = (error: unknown) => notifyAdmin(systemErrorMessage(error, "Não foi possível concluir a ação."), "error");

  const createCode = useMutation({
    mutationFn: () => createEnrollmentCode(organizationId, label.trim() || null),
    onSuccess: (created) => { setCode(created); void refresh(); },
    onError: fail,
  });
  const agentMutation = useMutation({
    mutationFn: (args: { id: string; agent: AgentKey; enabled: boolean }) => setWorkstationAgent(args.id, args.agent, args.enabled),
    onSuccess: () => void refresh(), onError: fail,
  });

  const screenConfig = useScreenConfig(organizationId);
  const latestVersion = useLatestWindowsVersion();
  const selectedScope = screenConfig.data?.screen.scope === "selected";
  const canScreenSettings = Boolean(screenConfig.data?.can.settings);
  const canRequestUpdate = Boolean(screenConfig.data?.can.updates);
  const stationScreens = useQuery({ queryKey: ["workstations", organizationId, "overview"], queryFn: () => getOverview(organizationId), staleTime: 15_000, enabled: canMonitor });
  const stationInfo = new Map((stationScreens.data?.stations ?? []).map(station => [station.id, station]));
  const screenMutation = useMutation({
    mutationFn: (args: { id: string; live: boolean | null; capture: boolean | null }) => setStationScreens(args.id, args.live, args.capture),
    onSuccess: () => void refresh(), onError: fail,
  });
  const updateMutation = useMutation({
    mutationFn: (id: string) => requestStationUpdate(organizationId, [id]),
    onSuccess: () => { notifyAdmin("Atualização solicitada. O computador instala quando estiver online."); void refresh(); }, onError: fail,
  });
  const rows = query.data?.workstations ?? [];
  const active = rows.filter(row => row.status === "active");
  const revoked = rows.filter(row => row.status === "revoked");

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground" role="status">
        {query.isPending ? "Carregando…" : `${active.filter(r => r.online).length} online de ${active.length} computador${active.length === 1 ? "" : "es"}`}
        {query.data && query.data.pending_codes > 0 ? ` · ${query.data.pending_codes} código${query.data.pending_codes === 1 ? "" : "s"} de vínculo pendente${query.data.pending_codes === 1 ? "" : "s"}` : ""}
      </p>
      {canManage && <AdminButton onClick={() => { setCode(null); setLabel(""); setLinkOpen(true); }}><Link2 size={16} /> Vincular computador</AdminButton>}
    </div>
    {query.isError && <p role="alert" className="text-sm text-red-600">Não foi possível carregar os computadores. <button className="underline" onClick={() => void query.refetch()}>Tentar novamente</button></p>}
    {!query.isPending && !query.isError && rows.length === 0 && (
      <EmptyState icon={Monitor} title="Nenhum computador vinculado" message="Instale o Union World em um computador Windows e vincule-o com o código gerado aqui." />
    )}
    <div className="grid min-w-0 gap-3 xl:grid-cols-2">
      {active.map(row => <AdminCard key={row.id} className="min-w-0 space-y-3 p-4">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-words text-base font-semibold">{row.name}</h2>
            <p className="break-words text-xs text-muted-foreground">{[row.hostname, row.os].filter(Boolean).join(" · ") || "Sem dados do sistema"}</p>
          </div>
          <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${row.online ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>
            {row.online ? <Wifi size={12} aria-hidden /> : <WifiOff size={12} aria-hidden />}{row.online ? "Online" : "Offline"}
          </span>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Última conexão</dt><dd>{formatLastSeen(row.last_seen_at)}</dd>
          <dt className="text-muted-foreground">Versão do agente</dt><dd>{row.agent_version ?? "—"}{isOutdated(row.agent_version, latestVersion.data) && <span className="ml-1 rounded bg-amber-500/15 px-1.5 text-amber-700 dark:text-amber-300">desatualizada</span>}{stationInfo.get(row.id)?.update_requested && <span className="ml-1 text-muted-foreground">atualização pedida</span>}</dd>
          {stationInfo.get(row.id)?.telemetry?.cpu_pct != null && <><dt className="text-muted-foreground">Agente (CPU · memória)</dt><dd className="tabular-nums">{stationInfo.get(row.id)!.telemetry.cpu_pct}% · {stationInfo.get(row.id)!.telemetry.ram_mb ?? "?"} MB</dd></>}
          {canMonitor && <><dt className="text-muted-foreground">Usuário do Windows</dt><dd className="break-words">{row.windows_user ?? "—"}</dd></>}
        </dl>
        <div className="space-y-2 border-t border-border pt-3">
          {AGENT_KEYS.map(agent => <FToggle key={agent} label={`Agente de ${AGENT_LABELS[agent].toLowerCase()}`} checked={row.agents[agent] !== false}
            disabled={!canManage || agentMutation.isPending} onChange={enabled => agentMutation.mutate({ id: row.id, agent, enabled })} />)}
        </div>
        {selectedScope && canScreenSettings && <div className="space-y-2 border-t border-border pt-3">
          <FToggle label="Permitir ver a tela ao vivo" checked={stationInfo.get(row.id)?.live_allowed === true} disabled={screenMutation.isPending} onChange={enabled => screenMutation.mutate({ id: row.id, live: enabled, capture: null })} />
          <FToggle label="Permitir capturas periódicas" checked={stationInfo.get(row.id)?.capture_allowed === true} disabled={screenMutation.isPending} onChange={enabled => screenMutation.mutate({ id: row.id, live: null, capture: enabled })} />
        </div>}
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          {canRequestUpdate && isOutdated(row.agent_version, latestVersion.data) && <AdminButton size="sm" variant="secondary" onClick={() => updateMutation.mutate(row.id)}>Atualizar</AdminButton>}
          {canMonitor && <AdminButton size="sm" variant="secondary" onClick={() => setDetails(row)}><Cpu size={14} /> Inventário</AdminButton>}
          {canManage && <AdminButton size="sm" variant="secondary" onClick={() => { setRenaming(row); setNewName(row.name); }}>Renomear</AdminButton>}
          {canManage && <AdminButton size="sm" variant="danger" onClick={() => setRevoking(row)}>Revogar</AdminButton>}
        </div>
      </AdminCard>)}
    </div>
    {revoked.length > 0 && <Section title="Computadores revogados" description="Não recebem mais configurações nem enviam dados. A identidade local é descartada na próxima conexão.">
      <ul className="divide-y divide-border text-sm">{revoked.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="min-w-0 break-words">{row.name}</span>
        <span className="text-xs text-muted-foreground">{row.revoked_at ? new Date(row.revoked_at).toLocaleDateString("pt-BR") : ""}{row.revoked_reason ? ` · ${row.revoked_reason}` : ""}</span>
      </li>)}</ul>
    </Section>}

    {linkOpen && <AdminDialog open title="Vincular computador" onClose={() => setLinkOpen(false)} className="!max-w-[520px]" bodyClassName="space-y-4"
      footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" onClick={() => setLinkOpen(false)}>Fechar</AdminButton>
        {!code && <AdminButton onClick={() => createCode.mutateAsync()}>Gerar código</AdminButton>}</div>}>
      {!code ? <>
        <p className="text-sm text-muted-foreground">Gere um código de uso único, válido por 15 minutos, e informe-o no aplicativo Union World do computador.</p>
        <FInput label="Nome do computador (opcional)" value={label} maxLength={80} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLabel(e.target.value)} />
      </> : <>
        <p className="text-sm text-muted-foreground">Copie o código agora: ele não será exibido novamente.</p>
        <p className="break-all rounded-md border border-border bg-muted/40 p-3 font-mono text-sm" data-testid="enrollment-code">{code.code}</p>
        <div className="flex justify-between gap-2 text-xs text-muted-foreground"><span>Expira às {new Date(code.expires_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
          <button className="font-semibold text-primary underline" onClick={() => { void navigator.clipboard?.writeText(code.code); notifyAdmin("Código copiado."); }}>Copiar</button></div>
      </>}
    </AdminDialog>}

    {renaming && <AdminDialog open title="Renomear computador" onClose={() => setRenaming(null)} className="!max-w-[460px]"
      footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" onClick={() => setRenaming(null)}>Cancelar</AdminButton>
        <AdminButton onClick={async () => { try { await renameWorkstation(renaming.id, newName); setRenaming(null); void refresh(); } catch (error) { fail(error); } }}>Salvar</AdminButton></div>}>
      <FInput label="Nome" value={newName} maxLength={80} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewName(e.target.value)} />
    </AdminDialog>}

    {revoking && <ConfirmDialog message={`Revogar "${revoking.name}"? O computador deixa de enviar dados e precisará de um novo código para voltar.`}
      onCancel={() => setRevoking(null)}
      onConfirm={async () => { try { await revokeWorkstation(revoking.id, null); setRevoking(null); void refresh(); } catch (error) { fail(error); } }} />}

    {details && <InventoryDialog workstation={details} onClose={() => setDetails(null)} />}
  </div>;
}

function InventoryDialog({ workstation, onClose }: { workstation: WorkstationRow; onClose: () => void }) {
  const query = useQuery({ queryKey: ["workstations", "inventory", workstation.id], queryFn: () => getWorkstationInventory(workstation.id), staleTime: 60_000 });
  const entries = Object.entries(query.data?.data ?? {});
  return <AdminDialog open title={`Inventário · ${workstation.name}`} onClose={onClose} className="!max-w-[520px]" footer={<div className="flex w-full justify-end"><AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton></div>}>
    {query.isPending ? <p role="status" className="text-sm text-muted-foreground">Consultando…</p>
      : query.isError ? <p role="alert" className="text-sm text-red-600">Não foi possível consultar o inventário.</p>
      : !query.data?.available ? <p className="text-sm text-muted-foreground">Sem inventário. Ele só é coletado quando o monitoramento está ativo na política da empresa.</p>
      : <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">{entries.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{String(v)}</dd></div>)}</dl>}
  </AdminDialog>;
}

function ActivityTab({ organizationId }: { organizationId: string }) {
  const events = useQuery({ queryKey: ["workstations", organizationId, "activity"], queryFn: () => listWorkstationActivity(organizationId), staleTime: 30_000 });
  const presence = useQuery({ queryKey: ["workstations", organizationId, "presence"], queryFn: () => listPresence(organizationId, dayText(-6), dayText(0)), staleTime: 60_000 });
  return <div className="space-y-4">
    <Section title="Presença nos últimos 7 dias" description="Totais agregados por computador. Sem teclas, sem títulos de janela e sem captura de tela.">
      {presence.isPending ? <p role="status" className="text-sm text-muted-foreground">Carregando…</p>
        : presence.isError ? <p role="alert" className="text-sm text-red-600">Não foi possível carregar a presença.</p>
        : !presence.data?.length ? <p className="text-sm text-muted-foreground">Sem dados de presença. O monitoramento precisa estar ativo na aba Monitoramento.</p>
        : <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-3">Computador</th><th className="pr-3">Online</th><th className="pr-3">Ativo</th><th className="pr-3">Ocioso</th><th>Bloqueado</th></tr></thead>
          <tbody>{presence.data.map(row => <tr key={row.workstation_id} className="border-t border-border"><td className="py-1.5 pr-3 font-medium">{row.name}</td>
            <td className="pr-3">{formatSeconds(row.online_seconds)}</td><td className="pr-3">{formatSeconds(row.active_seconds)}</td><td className="pr-3">{formatSeconds(row.idle_seconds)}</td><td>{formatSeconds(row.locked_seconds)}</td></tr>)}</tbody>
        </table></div>}
    </Section>
    <Section title="Histórico de atividade">
      {events.isPending ? <p role="status" className="text-sm text-muted-foreground">Carregando…</p>
        : events.isError ? <p role="alert" className="text-sm text-red-600">Não foi possível carregar o histórico.</p>
        : !events.data?.length ? <p className="text-sm text-muted-foreground">Nenhuma atividade registrada.</p>
        : <ul className="divide-y divide-border text-sm">{events.data.map(event => <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
          <span className="min-w-0 break-words"><span className="font-medium">{eventLabel(event.event_type)}</span>{event.workstation_name ? ` · ${event.workstation_name}` : ""}{event.actor_name ? ` · por ${event.actor_name}` : ""}</span>
          <time className="text-xs text-muted-foreground" dateTime={event.occurred_at}>{new Date(event.occurred_at).toLocaleString("pt-BR")}</time></li>)}</ul>}
    </Section>
  </div>;
}

function SettingsTab({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["workstations", organizationId, "list"], queryFn: () => listWorkstations(organizationId), staleTime: 15_000 });
  const [flags, setFlags] = useState({ monitoring_enabled: false, presence_enabled: true, foreground_app_enabled: false, inventory_enabled: true });
  const [numbers, setNumbers] = useState({ heartbeat_seconds: "60", idle_threshold_seconds: "300", retention_days: "90" });
  const [saving, setSaving] = useState(false);
  const policy = query.data?.policy;
  useEffect(() => {
    if (!policy) return;
    setFlags({ monitoring_enabled: policy.monitoring_enabled, presence_enabled: policy.presence_enabled, foreground_app_enabled: policy.foreground_app_enabled, inventory_enabled: policy.inventory_enabled });
    setNumbers({ heartbeat_seconds: String(policy.heartbeat_seconds), idle_threshold_seconds: String(policy.idle_threshold_seconds), retention_days: String(policy.retention_days) });
  }, [policy?.version, policy]);

  const parsed = { heartbeat_seconds: Number(numbers.heartbeat_seconds), idle_threshold_seconds: Number(numbers.idle_threshold_seconds), retention_days: Number(numbers.retention_days) };
  const error = validatePolicy(parsed);
  const save = async () => {
    if (error) { notifyAdmin(error, "error"); return; }
    setSaving(true);
    try {
      await saveWorkstationPolicy(organizationId, { ...flags, ...parsed } as Partial<WorkstationPolicy>);
      await queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });
      notifyAdmin("Política de monitoramento salva.");
    } catch (e) { notifyAdmin(systemErrorMessage(e, "Não foi possível salvar."), "error"); }
    finally { setSaving(false); }
  };

  return <Section title="Política de monitoramento" description="Aplica-se a todos os computadores da empresa. Desligado por padrão.">
    <div className="space-y-4">
      <FToggle label="Ativar monitoramento" description="Permite coletar presença e inventário nos computadores com o agente de monitoramento ativo." checked={flags.monitoring_enabled} onChange={v => setFlags(f => ({ ...f, monitoring_enabled: v }))} />
      <div className="space-y-3 pl-1">
        <FToggle label="Presença" description="Tempo online, ativo, ocioso e bloqueado por dia, medido pelo Windows. Não registra teclas nem o que é digitado." checked={flags.presence_enabled} disabled={!flags.monitoring_enabled} onChange={v => setFlags(f => ({ ...f, presence_enabled: v }))} />
        <FToggle label="Aplicativo em primeiro plano" description="Tempo agregado por nome de programa. Nunca o título da janela." checked={flags.foreground_app_enabled} disabled={!flags.monitoring_enabled || !flags.presence_enabled} onChange={v => setFlags(f => ({ ...f, foreground_app_enabled: v }))} />
        <FToggle label="Inventário" description="Sistema, memória, processador e disco; enviado apenas quando muda." checked={flags.inventory_enabled} disabled={!flags.monitoring_enabled} onChange={v => setFlags(f => ({ ...f, inventory_enabled: v }))} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <FInput label="Intervalo do sinal (s)" type="number" min={POLICY_LIMITS.heartbeat_seconds.min} max={POLICY_LIMITS.heartbeat_seconds.max} value={numbers.heartbeat_seconds} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNumbers(n => ({ ...n, heartbeat_seconds: e.target.value }))} />
        <FInput label="Inatividade (s)" type="number" min={POLICY_LIMITS.idle_threshold_seconds.min} max={POLICY_LIMITS.idle_threshold_seconds.max} value={numbers.idle_threshold_seconds} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNumbers(n => ({ ...n, idle_threshold_seconds: e.target.value }))} />
        <FInput label="Retenção (dias)" type="number" min={POLICY_LIMITS.retention_days.min} max={POLICY_LIMITS.retention_days.max} value={numbers.retention_days} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNumbers(n => ({ ...n, retention_days: e.target.value }))} />
      </div>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <p className="text-xs text-muted-foreground">Telas ao vivo e capturas são configuradas na seção “Telas”, mais abaixo, e dependem de o monitoramento estar ativo.</p>
      <div className="flex justify-end"><AdminButton onClick={save} disabled={saving || query.isPending}>Salvar política</AdminButton></div>
    </div>
  </Section>;
}

function LiveSessionsAudit({ organizationId }: { organizationId: string }) {
  const query = useQuery({ queryKey: ["workstations", organizationId, "live-sessions"], queryFn: () => listLiveSessions(organizationId), staleTime: 20_000 });
  const rows = query.data ?? [];
  return <Section title="Auditoria de transmissões" description="Quem assistiu, qual computador, por quanto tempo e por qual caminho de rede. Consultas e exclusões de capturas ficam na aba Atividade.">
    {query.isPending ? <p className="text-sm text-muted-foreground">Carregando…</p> : rows.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma transmissão registrada.</p> :
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs">
        <thead className="text-muted-foreground"><tr><th className="py-2 pr-3 font-medium">Início</th><th className="pr-3 font-medium">Computador</th><th className="pr-3 font-medium">Quem</th><th className="pr-3 font-medium">Situação</th><th className="pr-3 font-medium">Caminho</th><th className="font-medium">Fim</th></tr></thead>
        <tbody className="divide-y divide-border">{rows.map(row => <tr key={row.id}>
          <td className="py-2 pr-3">{new Date(row.requested_at).toLocaleString("pt-BR")}</td><td className="pr-3">{row.workstation_name}</td><td className="pr-3">{row.requested_by_name ?? "—"}</td>
          <td className="pr-3">{row.status}{row.end_reason ? ` · ${row.end_reason}` : ""}</td><td className="pr-3">{row.connection?.path === "relay" ? "TURN (relay)" : row.connection?.path === "direct" ? "Direto" : "—"}</td>
          <td>{row.ended_at ? new Date(row.ended_at).toLocaleTimeString("pt-BR") : "—"}</td></tr>)}</tbody>
      </table></div>}
  </Section>;
}
