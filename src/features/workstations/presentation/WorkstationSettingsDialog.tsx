import { useCallback, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, BellRing, ChevronRight, DownloadCloud, Image as ImageIcon, MonitorPlay, MousePointer2, ShieldCheck } from "lucide-react";
import { AdminButton, AdminModalMenu } from "@/shared/ui/admin/AdminLayout";
import { getUpdatesOverview } from "../infrastructure/screens.gateway";
import { CaptureSettings, MonitoringSettings, NoticeSettings, PrivacySection, RemoteSettings, RetentionSettings, StreamingSettings } from "./ScreenSettings";
import { LiveSessionsAudit } from "./LiveSessionsAudit";
import { UpdatePolicySection } from "./UpdatesTab";
import { Loading, SettingsChrome, type SaveAction, type SettingsProps } from "./settings-draft";

export type SettingsPermissions = { settings: boolean; stream: boolean; updates: boolean; audit: boolean };
export const canOpenSettings = (can: SettingsPermissions) => can.settings || can.stream || can.updates || can.audit;

type ViewKey = "menu" | "monitoring" | "streaming" | "captures" | "remote" | "notices" | "updates" | "privacy";

export function WorkstationSettingsDialog({ organizationId, can, onClose }: { organizationId: string; can: SettingsPermissions; onClose: () => void }) {
  const [view, setView] = useState<ViewKey>("menu");
  const [header, setHeader] = useState<HTMLDivElement | null>(null);
  const [actions, setActions] = useState<Record<string, SaveAction>>({});
  const [saving, setSaving] = useState(false);
  const register = useCallback((id: string, action: SaveAction) => {
    setActions(previous => ({ ...previous, [id]: action }));
    return () => setActions(previous => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }, []);
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState<"back" | "close" | null>(null);
  const onDirtyChange = useCallback((value: boolean) => { setDirty(value); if (!value) setLeaving(null); }, []);
  const props = { organizationId, onDirtyChange };

  const items: { key: Exclude<ViewKey, "menu">; title: string; description: string; Icon: typeof Activity; show: boolean; render: () => ReactNode }[] = [
    { key: "monitoring", title: "Monitoramento", description: "Presença, inventário, aplicativo em primeiro plano e comunicação.", Icon: Activity, show: can.settings, render: () => <MonitoringSettings {...props} /> },
    { key: "streaming", title: "Transmissão", description: "Visualização ao vivo, qualidade, codec e STUN/TURN.", Icon: MonitorPlay, show: can.settings || can.stream, render: () => <StreamingSettings {...props} /> },
    { key: "captures", title: "Capturas", description: "Intervalo, qualidade, horários, retenção e armazenamento.", Icon: ImageIcon, show: can.settings, render: () => <CaptureSettings {...props} /> },
    { key: "remote", title: "Controle remoto", description: "Suporte com mouse, teclado, área de transferência e arquivos.", Icon: MousePointer2, show: can.settings, render: () => <RemoteSettings {...props} /> },
    { key: "notices", title: "Avisos", description: "Como a transmissão é sinalizada no computador.", Icon: BellRing, show: can.settings, render: () => <NoticeSettings {...props} /> },
    { key: "updates", title: "Atualizações", description: "Modo, canal, horários e liberação das versões.", Icon: DownloadCloud, show: can.updates || can.settings, render: () => <UpdateSettings {...props} canManage={can.updates} /> },
    { key: "privacy", title: "Privacidade e retenção", description: "Retenção, auditoria, armazenamento e transparência.", Icon: ShieldCheck, show: true, render: () => <div className="space-y-3">
      {can.settings && <RetentionSettings {...props} />}
      <PrivacySection />
      {can.audit && <LiveSessionsAudit organizationId={organizationId} />}
    </div> },
  ];
  const sizes: Record<ViewKey, string> = {
    menu: "!max-w-[520px]",
    monitoring: "!max-w-[560px] !h-[min(510px,calc(100dvh-1.5rem))]",
    streaming: "!max-w-[620px] !h-[min(680px,calc(100dvh-1.5rem))]",
    captures: "!max-w-[600px] !h-[min(630px,calc(100dvh-1.5rem))]",
    remote: "!max-w-[580px] !h-[min(590px,calc(100dvh-1.5rem))]",
    notices: "!max-w-[560px] !h-[min(440px,calc(100dvh-1.5rem))]",
    updates: "!max-w-[620px] !h-[min(580px,calc(100dvh-1.5rem))]",
    privacy: "!max-w-[620px] !h-[min(680px,calc(100dvh-1.5rem))]",
  };
  const current = items.find(item => item.key === view && item.show);

  const pending = Object.values(actions).filter(action => action.dirty);
  const error = pending.find(action => action.error)?.error;
  const editable = current && (view === "updates" ? can.updates : view === "privacy" ? can.settings : true);
  const save = async () => {
    if (saving || error || !pending.length) return;
    setSaving(true);
    try {
      // Transmissão tem duas políticas independentes; salva apenas as alteradas.
      for (const action of pending) await action.save();
    } catch { /* Cada mutação informa seu próprio erro; as mudanças não salvas permanecem. */ }
    finally { setSaving(false); }
  };
  const back = () => { setView("menu"); setLeaving(null); setDirty(false); };
  const requestBack = () => { if (!saving) (dirty || pending.length) ? setLeaving("back") : back(); };
  const requestClose = () => { if (!saving) (dirty || pending.length) ? setLeaving("close") : onClose(); };
  const discard = () => { if (leaving === "close") onClose(); else back(); };

  return <SettingsChrome.Provider value={{ header, register, saving }}><AdminModalMenu open viewKey={view} title={current?.title ?? "Configurações das estações"} onBack={current ? requestBack : undefined} onClose={requestClose}
    minimizable={false} navigationBusy={saving} headerActions={current ? <div ref={setHeader} className="flex items-center" /> : undefined} className={`!w-[calc(100vw-1.5rem)] ${sizes[view]}`}
    footer={leaving ? <div className="flex w-full flex-wrap items-center justify-end gap-2">
      <p role="alert" className="mr-auto text-sm font-semibold">Há alterações não salvas.</p>
      <AdminButton variant="secondary" onClick={discard}>Descartar</AdminButton>
      <AdminButton onClick={() => setLeaving(null)}>Continuar editando</AdminButton>
    </div> : editable ? <div className="flex w-full flex-wrap items-center gap-2">
      {error && <p role="alert" className="mr-auto text-xs text-red-600 dark:text-red-400">{error}</p>}
      <AdminButton variant="secondary" disabled={saving} onClick={requestClose}>Fechar</AdminButton>
      <AdminButton loading={saving} disabled={!pending.length || Boolean(error)} onClick={save}>Salvar</AdminButton>
    </div> : undefined}>
    {current ? <fieldset disabled={saving} className="m-0 min-w-0 border-0 p-0">{current.render()}</fieldset> : <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
      {items.filter(item => item.show).map(({ key, title, description, Icon }) => <li key={key}>
        <button type="button" onClick={() => setView(key)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left motion-interactive hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40">
          <Icon size={17} aria-hidden className="shrink-0 text-primary" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{title}</span><span className="block break-words text-xs text-muted-foreground">{description}</span></span>
          <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground" />
        </button>
      </li>)}
    </ul>}
  </AdminModalMenu></SettingsChrome.Provider>;
}

function UpdateSettings({ organizationId, onDirtyChange, canManage }: SettingsProps & { canManage: boolean }) {
  const query = useQuery({ queryKey: ["workstations", organizationId, "updates"], queryFn: () => getUpdatesOverview(organizationId), staleTime: 15_000 });
  if (!query.data) return <Loading error={query.isError} />;
  return <UpdatePolicySection organizationId={organizationId} policy={query.data.policy} canManage={canManage}
    latestVersion={query.data.latest[query.data.policy.channel]?.version ?? null} onDirtyChange={onDirtyChange} />;
}
