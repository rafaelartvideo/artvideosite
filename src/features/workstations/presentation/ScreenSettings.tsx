import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton, AdminCard, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { POLICY_LIMITS, validatePolicy, type WorkstationPolicy } from "../domain/workstation-format";
import {
  CAPTURE_OPTIONS, CODEC_OPTIONS, FPS_OPTIONS, PRESET_OPTIONS, RESOLUTION_OPTIONS, WEEKDAYS, resolutionLabel, validateScreenPolicy,
  type CaptureMechanism, type NoticeMode, type RemotePolicy, type ScreenConfig, type ScreenPolicy, type StreamSettings,
} from "../domain/screens-format";
import { getIceConfig, getRemotePolicy, getScreenConfig, saveRemotePolicy, saveScreenPolicy, saveStreamSettings } from "../infrastructure/screens.gateway";
import { listWorkstations, saveWorkstationPolicy } from "../infrastructure/workstations.gateway";
import { Loading, SaveRow, HeaderToggle, failSave, useDraft, useReportDirty, type SettingsProps } from "./settings-draft";
import { turnReason } from "./turn-reason";

export function useScreenConfig(organizationId: string) {
  return useQuery({ queryKey: ["workstations", organizationId, "screen-config"], queryFn: () => getScreenConfig(organizationId), staleTime: 15_000 });
}
const useMonitoringPolicy = (organizationId: string) =>
  useQuery({ queryKey: ["workstations", organizationId, "list"], queryFn: () => listWorkstations(organizationId), staleTime: 15_000 });

const SCOPE_OPTIONS = [{ value: "all", label: "Todos os computadores da empresa" }, { value: "selected", label: "Somente os liberados um a um" }];
const text = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => event.target.value;
type Select = { target: { value: string } };

/** Salva só os campos da seção; o banco mescla com o restante da política. A validação usa a política completa. */
function useSaveScreen(organizationId: string, policy: ScreenPolicy | undefined) {
  const queryClient = useQueryClient();
  return async (patch: Partial<ScreenPolicy>) => {
    const invalid = policy ? validateScreenPolicy({ ...policy, ...patch }) : "Aguarde o carregamento da política.";
    if (invalid) { notifyAdmin(invalid, "error"); throw new Error(invalid); }
    try {
      await saveScreenPolicy(organizationId, patch);
      await queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });
      notifyAdmin("Configuração salva.");
    } catch (error) { failSave(error); throw error; }
  };
}

export function MonitoringSettings({ organizationId, onDirtyChange }: SettingsProps) {
  const queryClient = useQueryClient();
  const query = useMonitoringPolicy(organizationId);
  const policy = query.data?.policy;
  const { draft, set, dirty } = useDraft(policy ? {
    monitoring_enabled: policy.monitoring_enabled, presence_enabled: policy.presence_enabled, foreground_app_enabled: policy.foreground_app_enabled,
    inventory_enabled: policy.inventory_enabled, heartbeat_seconds: String(policy.heartbeat_seconds), idle_threshold_seconds: String(policy.idle_threshold_seconds),
  } : null);
  useReportDirty(dirty, onDirtyChange);
  if (!draft || !policy) return <Loading error={query.isError} />;
  const numbers = { heartbeat_seconds: Number(draft.heartbeat_seconds), idle_threshold_seconds: Number(draft.idle_threshold_seconds) };
  const error = validatePolicy({ ...numbers, retention_days: policy.retention_days });
  const save = async () => {
    try {
      await saveWorkstationPolicy(organizationId, { ...draft, ...numbers } as Partial<WorkstationPolicy>);
      await queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });
      notifyAdmin("Política de monitoramento salva.");
    } catch (e) { failSave(e); throw e; }
  };
  return <>
    <div className="space-y-3">
      <HeaderToggle label="Ativar monitoramento" checked={draft.monitoring_enabled} onChange={v => set({ monitoring_enabled: v })} />
      <FToggle label="Presença" description="Tempo online, ativo, ocioso e bloqueado por dia, medido pelo Windows. Não registra teclas nem o que é digitado." checked={draft.presence_enabled} disabled={!draft.monitoring_enabled} onChange={v => set({ presence_enabled: v })} />
      <FToggle label="Aplicativo em primeiro plano" description="Tempo agregado por nome de programa. Nunca o título da janela." checked={draft.foreground_app_enabled} disabled={!draft.monitoring_enabled || !draft.presence_enabled} onChange={v => set({ foreground_app_enabled: v })} />
      <FToggle label="Inventário" description="Sistema, memória, processador e disco; enviado apenas quando muda." checked={draft.inventory_enabled} disabled={!draft.monitoring_enabled} onChange={v => set({ inventory_enabled: v })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <FInput label="Intervalo de comunicação (s)" type="number" min={POLICY_LIMITS.heartbeat_seconds.min} max={POLICY_LIMITS.heartbeat_seconds.max} value={draft.heartbeat_seconds} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ heartbeat_seconds: text(e) })} />
        <FInput label="Tempo de inatividade (s)" type="number" min={POLICY_LIMITS.idle_threshold_seconds.min} max={POLICY_LIMITS.idle_threshold_seconds.max} value={draft.idle_threshold_seconds} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ idle_threshold_seconds: text(e) })} />
      </div>
      <SaveRow dirty={dirty} error={error} onSave={save} />
    </div>
  </>;
}

export function StreamingSettings({ organizationId, onDirtyChange }: SettingsProps) {
  const config = useScreenConfig(organizationId);
  const [policyDirty, setPolicyDirty] = useState(false);
  const [streamDirty, setStreamDirty] = useState(false);
  useReportDirty(policyDirty || streamDirty, onDirtyChange);
  if (!config.data) return <Loading error={config.isError} />;
  return <div className="space-y-3">
    {config.data.can.settings && <LiveSection organizationId={organizationId} policy={config.data.screen} onDirtyChange={setPolicyDirty} />}
    <IceSection organizationId={organizationId} config={config.data} onDirtyChange={setStreamDirty} />
  </div>;
}

function LiveSection({ organizationId, policy, onDirtyChange }: { organizationId: string; policy: ScreenPolicy; onDirtyChange: (dirty: boolean) => void }) {
  const save = useSaveScreen(organizationId, policy);
  const { draft, set, dirty } = useDraft({
    live_enabled: policy.live_enabled, scope: policy.scope, live_codec: policy.live_codec, live_quality_preset: policy.live_quality_preset,
    live_hw_accel: policy.live_hw_accel, live_adaptive: policy.live_adaptive, live_capture_backend: policy.live_capture_backend ?? "auto", live_max_width: String(policy.live_max_width), live_max_fps: String(policy.live_max_fps),
    live_max_kbps: String(policy.live_max_kbps), live_max_sessions: String(policy.live_max_sessions), live_max_minutes: String(policy.live_max_minutes),
  });
  const [advanced, setAdvanced] = useState(false);
  useReportDirty(dirty, onDirtyChange);
  if (!draft) return null;
  const patch: Partial<ScreenPolicy> = {
    ...draft, live_max_width: Number(draft.live_max_width), live_max_fps: Number(draft.live_max_fps), live_max_kbps: Number(draft.live_max_kbps),
    live_max_sessions: Number(draft.live_max_sessions), live_max_minutes: Number(draft.live_max_minutes),
  };
  // Valores antigos fora das opções continuam visíveis, para não serem trocados sem querer.
  const fpsOptions = [...new Set([...FPS_OPTIONS, Number(draft.live_max_fps)])].sort((a, b) => a - b).map(fps => ({ value: String(fps), label: `${fps} FPS` }));
  const widthOptions = [...new Set([...RESOLUTION_OPTIONS.map(o => o.width as number), Number(draft.live_max_width)])].map(width => ({ value: String(width), label: resolutionLabel(width) }));
  return <>
    <div className="space-y-3">
      <HeaderToggle label="Visualização ao vivo" checked={draft.live_enabled} onChange={v => set({ live_enabled: v })} />
      <p className="text-xs text-muted-foreground">O vídeo só é enviado durante uma sessão autorizada e auditada.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FSelect label="Computadores abrangidos" value={draft.scope} options={SCOPE_OPTIONS} onChange={(e: Select) => set({ scope: e.target.value as ScreenPolicy["scope"] })} />
        <FSelect label="Mecanismo de captura" value={draft.live_capture_backend} options={CAPTURE_OPTIONS.map(({ value, label }) => ({ value, label }))} onChange={(e: Select) => set({ live_capture_backend: e.target.value as CaptureMechanism })} />
        <FSelect label="Codec" value={draft.live_codec} options={CODEC_OPTIONS} onChange={(e: Select) => set({ live_codec: e.target.value as ScreenPolicy["live_codec"] })} />
        <FSelect label="Resolução máxima" value={draft.live_max_width} options={widthOptions} onChange={(e: Select) => set({ live_max_width: e.target.value })} />
        <FSelect label="Quadros por segundo (máximo)" value={draft.live_max_fps} options={fpsOptions} onChange={(e: Select) => set({ live_max_fps: e.target.value })} />
        <FSelect label="Qualidade" value={draft.live_quality_preset} options={PRESET_OPTIONS} onChange={(e: Select) => set({ live_quality_preset: e.target.value as ScreenPolicy["live_quality_preset"] })} />
        <FInput label="Sessões simultâneas" type="number" min={1} max={20} value={draft.live_max_sessions} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ live_max_sessions: text(e) })} />
        <FInput label="Duração máxima (min)" type="number" min={5} max={240} value={draft.live_max_minutes} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ live_max_minutes: text(e) })} />
      </div>
      <p className="text-xs text-muted-foreground">{CAPTURE_OPTIONS.find(option => option.value === draft.live_capture_backend)?.help} Vale para a transmissão e as capturas periódicas em computadores com o aplicativo atualizado.</p>
      <FToggle label="Aceleração por hardware" description="Usa o codificador H.264 da placa de vídeo quando o computador tiver um; senão, codifica por software." checked={draft.live_hw_accel} onChange={v => set({ live_hw_accel: v })} />
      <FToggle label="Qualidade adaptativa" description="Reduz taxa, quadros ou resolução quando a rede ou o computador não acompanham. Desligada, mantém o configurado e avisa quando não for possível." checked={draft.live_adaptive} onChange={v => set({ live_adaptive: v })} />
      <button type="button" className="text-xs font-semibold text-primary underline" aria-expanded={advanced} onClick={() => setAdvanced(v => !v)}>{advanced ? "Ocultar controles avançados" : "Controles avançados de taxa"}</button>
      {advanced && <div className="max-w-xs"><FInput label="Taxa máxima (kbps)" hint="200 a 50000. É um teto: telas paradas usam muito menos." type="number" min={200} max={50000} value={draft.live_max_kbps} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ live_max_kbps: text(e) })} /></div>}
      <SaveRow dirty={dirty} error={validateScreenPolicy({ ...policy, ...patch })} onSave={() => save(patch)} />
    </div>
  </>;
}

const listToText = (value: string[] | null) => (value ?? []).join("\n");
const textToList = (value: string) => value.split(/[\n,]/).map(item => item.trim()).filter(Boolean);

function IceSection({ organizationId, config, onDirtyChange }: { organizationId: string; config: ScreenConfig; onDirtyChange: (dirty: boolean) => void }) {
  const queryClient = useQueryClient();
  const settings = config.stream;
  const can = config.can.stream;
  const { draft, set, dirty } = useDraft({ stun: listToText(settings.stun_urls), turn: listToText(settings.turn_urls), turn_enabled: settings.turn_enabled, ice_policy: settings.ice_policy });
  const [result, setResult] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const [testing, setTesting] = useState(false);
  useReportDirty(dirty, onDirtyChange);
  const save = useMutation({
    mutationFn: () => saveStreamSettings(organizationId, { stun_urls: textToList(draft!.stun), turn_urls: textToList(draft!.turn), turn_enabled: draft!.turn_enabled, ice_policy: draft!.ice_policy }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["workstations", organizationId, "screen-config"] }); notifyAdmin("Configuração de transmissão salva."); },
    onError: failSave,
  });
  if (!draft) return null;

  /** Teste real no navegador: obtém as credenciais temporárias e tenta reunir candidatos ICE (host, srflx via STUN, relay via TURN). */
  const test = async () => {
    setTesting(true); setResult(null);
    const lines: string[] = [];
    try {
      const ice = await getIceConfig({ organizationId });
      lines.push(`STUN: ${ice.iceServers.filter(s => !("credential" in s)).flatMap(s => Array.isArray(s.urls) ? s.urls : [s.urls]).join(", ") || "nenhum"}`);
      lines.push(ice.turn.configured ? "TURN: credenciais temporárias emitidas." : `TURN não configurado (${turnReason(ice.turn.reason)}).`);
      const found = new Set<string>();
      const pc = new RTCPeerConnection({ iceServers: ice.iceServers });
      pc.createDataChannel("teste");
      const done = new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 8000);
        pc.onicecandidate = event => { if (!event.candidate) { clearTimeout(timer); resolve(); return; } const type = / typ (\w+)/.exec(event.candidate.candidate)?.[1]; if (type) found.add(type); };
      });
      await pc.setLocalDescription(await pc.createOffer());
      await done; pc.close();
      lines.push(`Candidatos encontrados: ${[...found].join(", ") || "nenhum"}.`);
      if (!found.has("srflx")) lines.push("Sem candidato público via STUN: a rede deste navegador pode bloquear UDP ou o STUN está inacessível.");
      if (ice.turn.configured && !found.has("relay")) lines.push("O TURN não respondeu: confira endereço, portas (3478 UDP/TCP e 5349 TLS) e firewall do servidor.");
      setResult({ ok: found.has("srflx") && (!ice.turn.configured || found.has("relay")), lines });
    } catch (error) { lines.push(systemErrorMessage(error, "Falha ao obter as credenciais.")); setResult({ ok: false, lines }); }
    finally { setTesting(false); }
  };

  return <Section title="STUN e TURN">
    <div className="space-y-3">
      <FTextarea label="Servidores STUN (um por linha)" value={draft.stun} disabled={!can} placeholder="Vazio usa o padrão da plataforma" onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => set({ stun: text(e) })} />
      <FTextarea label="Servidores TURN (um por linha)" value={draft.turn} disabled={!can} placeholder="Vazio usa o TURN da plataforma" onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => set({ turn: text(e) })} />
      <FToggle label="Usar TURN" description="As credenciais são temporárias, emitidas pelo servidor para cada sessão. Nenhum segredo fica no navegador nem no aplicativo." checked={draft.turn_enabled} disabled={!can} onChange={v => set({ turn_enabled: v })} />
      <FSelect label="Política de rota" value={draft.ice_policy} disabled={!can} options={[{ value: "all", label: "Automática (direta quando possível)" }, { value: "relay", label: "Sempre via TURN (relay)" }]}
        onChange={(e: Select) => set({ ice_policy: e.target.value as StreamSettings["ice_policy"] })} />
      <p className="text-xs text-muted-foreground">O endereço do TURN personalizado precisa pertencer ao servidor TURN da plataforma, que guarda o segredo.</p>
      {result && <AdminCard className={`p-3 text-xs ${result.ok ? "border-emerald-500/40" : "border-amber-500/40"}`}><div role="status" className="space-y-1">
        <p className="font-semibold">{result.ok ? "Conectividade verificada neste navegador." : "Atenção: o teste encontrou problemas."}</p>
        {result.lines.map(line => <p key={line} className="break-words">{line}</p>)}
        <p className="text-muted-foreground">O teste mede a rede deste navegador. A rota real (direta ou relay) de cada transmissão aparece na janela ao vivo e na auditoria.</p>
      </div></AdminCard>}
      <div className="flex flex-wrap justify-end gap-2">
        <AdminButton variant="secondary" loading={testing} onClick={() => { void test(); }}>Testar conectividade</AdminButton>
        {can && <SaveRow dirty={dirty} onSave={() => save.mutateAsync()} />}
      </div>
    </div>
  </Section>;
}

export function CaptureSettings({ organizationId, onDirtyChange }: SettingsProps) {
  const config = useScreenConfig(organizationId);
  if (!config.data) return <Loading error={config.isError} />;
  return <CaptureForm organizationId={organizationId} policy={config.data.screen} onDirtyChange={onDirtyChange} />;
}

function CaptureForm({ organizationId, policy, onDirtyChange }: SettingsProps & { policy: ScreenPolicy }) {
  const save = useSaveScreen(organizationId, policy);
  const { draft, set, dirty } = useDraft({
    capture_enabled: policy.capture_enabled, schedule_enabled: policy.schedule_enabled, days: policy.schedule.days, from: policy.schedule.from, to: policy.schedule.to,
    capture_interval_seconds: String(policy.capture_interval_seconds), capture_max_width: String(policy.capture_max_width), capture_quality: String(policy.capture_quality),
    capture_retention_days: String(policy.capture_retention_days), capture_storage_limit_mb: String(policy.capture_storage_limit_mb),
  });
  useReportDirty(dirty, onDirtyChange);
  if (!draft) return null;
  const patch: Partial<ScreenPolicy> = {
    capture_enabled: draft.capture_enabled, schedule_enabled: draft.schedule_enabled, schedule: { days: draft.days, from: draft.from, to: draft.to, tz: policy.schedule.tz },
    capture_interval_seconds: Number(draft.capture_interval_seconds), capture_max_width: Number(draft.capture_max_width), capture_quality: Number(draft.capture_quality),
    capture_retention_days: Number(draft.capture_retention_days), capture_storage_limit_mb: Number(draft.capture_storage_limit_mb),
  };
  const field = (key: "capture_interval_seconds" | "capture_max_width" | "capture_quality" | "capture_retention_days" | "capture_storage_limit_mb", label: string, hint: string) =>
    <FInput label={label} hint={hint} type="number" value={draft[key]} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ [key]: text(e) })} />;
  return <>
    <div className="space-y-3">
      <HeaderToggle label="Capturas periódicas" checked={draft.capture_enabled} onChange={v => set({ capture_enabled: v })} />
      <div className="grid gap-3 sm:grid-cols-2">
        {field("capture_interval_seconds", "Intervalo (s)", "60 a 3600")}{field("capture_max_width", "Resolução (largura máx. em px)", "640 a 1920")}
        {field("capture_quality", "Qualidade JPEG", "30 a 90")}{field("capture_retention_days", "Retenção (dias)", "1 a 90")}
        {field("capture_storage_limit_mb", "Limite de armazenamento (MB)", "100 a 51200")}
      </div>
      <FToggle label="Limitar a horários" description={`Vale para capturas e transmissões: fora da janela elas param (fuso ${policy.schedule.tz}).`} checked={draft.schedule_enabled} onChange={v => set({ schedule_enabled: v })} />
      {draft.schedule_enabled && <div className="space-y-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Dias permitidos">{WEEKDAYS.map((label, index) => <button key={label} type="button" aria-pressed={draft.days.includes(index)}
          onClick={() => set({ days: draft.days.includes(index) ? draft.days.filter(d => d !== index) : [...draft.days, index].sort() })}
          className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold motion-interactive ${draft.days.includes(index) ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{label}</button>)}</div>
        <div className="grid grid-cols-2 gap-3 sm:max-w-xs">
          <FInput label="Das" type="time" value={draft.from} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ from: text(e) })} />
          <FInput label="Às" type="time" value={draft.to} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ to: text(e) })} />
        </div>
      </div>}
      <p className="text-xs text-muted-foreground">As imagens ficam em armazenamento privado. Capturas vencidas ou acima do limite são apagadas quando há nova captura ou consulta da galeria.</p>
      <SaveRow dirty={dirty} error={validateScreenPolicy({ ...policy, ...patch })} onSave={() => save(patch)} />
    </div>
  </>;
}

export function RemoteSettings({ organizationId, onDirtyChange }: SettingsProps) {
  const query = useQuery({ queryKey: ["workstations", organizationId, "remote-policy"], queryFn: () => getRemotePolicy(organizationId), staleTime: 15_000 });
  if (!query.data) return <Loading error={query.isError} />;
  return <RemoteForm organizationId={organizationId} policy={query.data} onDirtyChange={onDirtyChange} />;
}

function RemoteForm({ organizationId, policy, onDirtyChange }: SettingsProps & { policy: RemotePolicy }) {
  const queryClient = useQueryClient();
  const { version: _version, ...saved } = policy;
  const { draft, set, dirty } = useDraft({ ...saved, max_minutes: String(saved.max_minutes) });
  useReportDirty(dirty, onDirtyChange);
  if (!draft) return null;
  const minutes = Number(draft.max_minutes);
  const error = Number.isInteger(minutes) && minutes >= 5 && minutes <= 240 ? null : "A duração deve ficar entre 5 e 240 minutos.";
  const save = async () => {
    try {
      await saveRemotePolicy(organizationId, { ...draft, max_minutes: minutes });
      await queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });
      notifyAdmin("Política de controle remoto salva.");
    } catch (e) { failSave(e); throw e; }
  };
  const off = !draft.enabled;
  return <>
    <div className="space-y-3">
      <HeaderToggle label="Permitir suporte remoto" checked={draft.enabled} onChange={v => set({ enabled: v })} />
      <FSelect label="Computadores abrangidos" value={draft.scope} disabled={off} options={SCOPE_OPTIONS} onChange={(e: Select) => set({ scope: e.target.value as RemotePolicy["scope"] })} />
      <FToggle label="Mouse e teclado" description="Envio dos comandos do operador. Não registra o que a pessoa digita no computador." checked={draft.allow_input} disabled={off} onChange={v => set({ allow_input: v })} />
      <FToggle label="Área de transferência" description="Texto enviado ou pedido por um botão; nunca é lida em segundo plano." checked={draft.allow_clipboard} disabled={off} onChange={v => set({ allow_clipboard: v })} />
      <FToggle label="Enviar arquivos ao computador" description="Gravados em Downloads\Union World, sem execução automática." checked={draft.allow_files_send} disabled={off} onChange={v => set({ allow_files_send: v })} />
      <FToggle label="Receber arquivos do computador" description="Só o arquivo que a pessoa no computador escolher." checked={draft.allow_files_receive} disabled={off} onChange={v => set({ allow_files_receive: v })} />
      <div className="max-w-xs"><FInput label="Duração máxima (min)" type="number" min={5} max={240} value={draft.max_minutes} disabled={off} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ max_minutes: text(e) })} /></div>
      <p className="text-xs text-muted-foreground">Cada sessão precisa ser aceita pela pessoa no computador, que pode encerrar a qualquer momento. A sessão termina sozinha por tempo, perda de permissão ou mudança desta política. Telas protegidas do Windows (UAC, bloqueio) não são controladas.</p>
      <SaveRow dirty={dirty} error={error} onSave={save} />
    </div>
  </>;
}

const NOTICE_OPTIONS: { value: NoticeMode; label: string; help: string }[] = [
  { value: "full", label: "Completo", help: "Aviso de compartilhamento com a mensagem da empresa e botão para encerrar." },
  { value: "discreet", label: "Discreto", help: "Somente um selo pequeno com botão para encerrar, sem a mensagem." },
  { value: "off", label: "Desativado", help: "Sem aviso na tela durante a visualização. A sessão continua identificada no ícone do Union World, na bandeja, com a opção de encerrar. No suporte remoto o selo sempre aparece." },
];

export function NoticeSettings({ organizationId, onDirtyChange }: SettingsProps) {
  const config = useScreenConfig(organizationId);
  if (!config.data) return <Loading error={config.isError} />;
  return <NoticeForm organizationId={organizationId} policy={config.data.screen} onDirtyChange={onDirtyChange} />;
}

function NoticeForm({ organizationId, policy, onDirtyChange }: SettingsProps & { policy: ScreenPolicy }) {
  const save = useSaveScreen(organizationId, policy);
  const { draft, set, dirty } = useDraft({ notice_mode: policy.notice_mode, notice_text: policy.notice_text });
  useReportDirty(dirty, onDirtyChange);
  if (!draft) return null;
  const length = draft.notice_text.trim().length;
  const error = length >= 10 && length <= 200 ? null : "A mensagem deve ter entre 10 e 200 caracteres.";
  return <>
    <div className="space-y-3">
      <HeaderToggle label="Avisos no computador" checked={draft.notice_mode !== "off"} onChange={enabled => set({ notice_mode: enabled ? (policy.notice_mode === "off" ? "full" : policy.notice_mode) : "off" })} />
      <FSelect label="Apresentação" value={draft.notice_mode} options={NOTICE_OPTIONS.map(({ value, label }) => ({ value, label }))} onChange={(e: Select) => set({ notice_mode: e.target.value as NoticeMode })} />
      <p className="text-xs text-muted-foreground">{NOTICE_OPTIONS.find(option => option.value === draft.notice_mode)?.help}</p>
      {draft.notice_mode === "off" && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">Sem o aviso na tela, informe a equipe por outro meio de que os computadores podem ser visualizados.</p>}
      <FTextarea label="Mensagem personalizada" disabled={draft.notice_mode !== "full"} maxLength={200} value={draft.notice_text} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => set({ notice_text: text(e) })} />
      <SaveRow dirty={dirty} error={error} onSave={() => save({ notice_mode: draft.notice_mode, notice_text: draft.notice_text.trim() })} />
    </div>
  </>;
}

export function RetentionSettings({ organizationId, onDirtyChange }: SettingsProps) {
  const queryClient = useQueryClient();
  const query = useMonitoringPolicy(organizationId);
  const policy = query.data?.policy;
  const { draft, set, dirty } = useDraft(policy ? { retention_days: String(policy.retention_days) } : null);
  useReportDirty(dirty, onDirtyChange);
  if (!draft || !policy) return <Loading error={query.isError} />;
  const days = Number(draft.retention_days);
  const error = validatePolicy({ heartbeat_seconds: policy.heartbeat_seconds, idle_threshold_seconds: policy.idle_threshold_seconds, retention_days: days });
  const save = async () => {
    try {
      await saveWorkstationPolicy(organizationId, { retention_days: days });
      await queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });
      notifyAdmin("Retenção salva.");
    } catch (e) { failSave(e); throw e; }
  };
  return <Section title="Retenção" description="Presença e atividade. A retenção das imagens fica em Capturas.">
    <div className="space-y-3">
      <div className="max-w-xs"><FInput label="Retenção do monitoramento (dias)" type="number" min={POLICY_LIMITS.retention_days.min} max={POLICY_LIMITS.retention_days.max} value={draft.retention_days} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ retention_days: text(e) })} /></div>
      <SaveRow dirty={dirty} error={error} onSave={save} />
    </div>
  </Section>;
}

export function PrivacySection() {
  return <Section title="Privacidade e transparência" description="Regras fixas do aplicativo, válidas para todas as empresas.">
    <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>Toda visualização, captura ou suporte exige permissão específica e é auditada; termina sozinha por tempo, horário, perda de permissão ou revogação do computador.</li>
      <li>O controle remoto é separado da visualização, precisa ser aceito no computador e mostra sempre um selo com botão para encerrar.</li>
      <li>Na visualização, o aviso na tela segue a opção escolhida em Avisos; a sessão continua identificada na bandeja do Windows, com a opção de encerrar.</li>
      <li>Não existe captura de teclado nem coleta de senhas, e a área de transferência nunca é lida em segundo plano. A auditoria não guarda o que foi digitado nem o conteúdo transferido.</li>
      <li>O aplicativo não contorna o UAC, a tela de bloqueio nem as permissões do Windows.</li>
      <li>Imagens ficam em armazenamento privado, só abrem por links temporários e seguem a retenção e o limite definidos. As credenciais de conexão são temporárias.</li>
    </ul>
  </Section>;
}
