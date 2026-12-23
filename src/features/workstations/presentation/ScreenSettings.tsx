import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton, AdminCard, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FToggle, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { WEEKDAYS, validateScreenPolicy, type ScreenPolicy, type StreamSettings } from "../domain/screens-format";
import { getIceConfig, getScreenConfig, saveScreenPolicy, saveStreamSettings, saveUpdatePolicy } from "../infrastructure/screens.gateway";
import { useLatestWindowsVersion } from "./OverviewTab";
import { turnReason } from "./LiveTab";

const fail = (error: unknown) => notifyAdmin(systemErrorMessage(error, "Não foi possível salvar."), "error");
const num = (value: string) => Number(value);
type Draft = Record<string, string>;
const toDraft = (policy: ScreenPolicy): Draft => ({
  capture_interval_seconds: String(policy.capture_interval_seconds), capture_max_width: String(policy.capture_max_width), capture_quality: String(policy.capture_quality),
  capture_retention_days: String(policy.capture_retention_days), capture_storage_limit_mb: String(policy.capture_storage_limit_mb), live_max_fps: String(policy.live_max_fps),
  live_max_width: String(policy.live_max_width), live_quality: String(policy.live_quality), live_max_kbps: String(policy.live_max_kbps),
  live_max_sessions: String(policy.live_max_sessions), live_max_minutes: String(policy.live_max_minutes), from: policy.schedule.from, to: policy.schedule.to,
});

export function useScreenConfig(organizationId: string) {
  return useQuery({ queryKey: ["workstations", organizationId, "screen-config"], queryFn: () => getScreenConfig(organizationId), staleTime: 15_000 });
}

export function ScreenPolicySection({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();
  const config = useScreenConfig(organizationId);
  const policy = config.data?.screen;
  const can = config.data?.can;
  const [flags, setFlags] = useState({ live_enabled: false, capture_enabled: false, scope: "all" as ScreenPolicy["scope"], schedule_enabled: false });
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [draft, setDraft] = useState<Draft>({});
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!policy) return;
    setFlags({ live_enabled: policy.live_enabled, capture_enabled: policy.capture_enabled, scope: policy.scope, schedule_enabled: policy.schedule_enabled });
    setDays(policy.schedule.days); setDraft(toDraft(policy)); setNotice(policy.notice_text);
  }, [policy?.version, policy]);
  const save = useMutation({
    mutationFn: async () => {
      const next = {
        ...flags, notice_text: notice.trim(), schedule: { days, from: draft.from, to: draft.to, tz: policy!.schedule.tz },
        capture_interval_seconds: num(draft.capture_interval_seconds), capture_max_width: num(draft.capture_max_width), capture_quality: num(draft.capture_quality),
        capture_retention_days: num(draft.capture_retention_days), capture_storage_limit_mb: num(draft.capture_storage_limit_mb), live_max_fps: num(draft.live_max_fps),
        live_max_width: num(draft.live_max_width), live_quality: num(draft.live_quality), live_max_kbps: num(draft.live_max_kbps),
        live_max_sessions: num(draft.live_max_sessions), live_max_minutes: num(draft.live_max_minutes),
      };
      const invalid = validateScreenPolicy(next);
      if (invalid) throw new Error(invalid);
      await saveScreenPolicy(organizationId, next);
    },
    onSuccess: () => { notifyAdmin("Política de telas salva."); void queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] }); },
    onError: fail,
  });
  if (!policy || !can) return <p className="text-sm text-muted-foreground" role="status">{config.isError ? "Não foi possível carregar as configurações de tela." : "Carregando…"}</p>;
  const field = (key: string, label: string, hint?: string) => <FInput key={key} label={label} hint={hint} type="number" value={draft[key] ?? ""} disabled={!can.settings}
    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft(d => ({ ...d, [key]: e.target.value }))} />;
  return <Section title="Telas: visualização ao vivo e capturas" description="Desligado por padrão. Só funciona nos computadores com o monitoramento ativo e mostra sempre um indicador visível ao usuário. Não há registro de teclado, senhas nem monitoramento oculto.">
    <div className="space-y-4">
      <FToggle label="Visualização ao vivo" description="Permite que quem tem permissão assista à tela em tempo real, sob sessão autorizada e auditada." checked={flags.live_enabled} disabled={!can.settings} onChange={v => setFlags(f => ({ ...f, live_enabled: v }))} />
      <FToggle label="Capturas periódicas" description="Guarda imagens da tela em armazenamento privado, no intervalo e na qualidade abaixo." checked={flags.capture_enabled} disabled={!can.settings} onChange={v => setFlags(f => ({ ...f, capture_enabled: v }))} />
      <div className="grid gap-3 sm:grid-cols-2">
        <FSelect label="Computadores abrangidos" value={flags.scope} disabled={!can.settings} options={[{ value: "all", label: "Todos os computadores da empresa" }, { value: "selected", label: "Somente os liberados um a um" }]}
          onChange={(e: { target: { value: string } }) => setFlags(f => ({ ...f, scope: e.target.value as ScreenPolicy["scope"] }))} />
        <FInput label="Aviso exibido ao usuário do computador" value={notice} maxLength={200} disabled={!can.settings} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNotice(e.target.value)} />
      </div>
      <FToggle label="Limitar a horários" description={`Fora da janela as capturas param e as transmissões em curso são encerradas (fuso ${policy.schedule.tz}).`} checked={flags.schedule_enabled} disabled={!can.settings} onChange={v => setFlags(f => ({ ...f, schedule_enabled: v }))} />
      {flags.schedule_enabled && <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Dias permitidos">{WEEKDAYS.map((label, index) => <button key={label} type="button" disabled={!can.settings} aria-pressed={days.includes(index)}
          onClick={() => setDays(current => current.includes(index) ? current.filter(d => d !== index) : [...current, index].sort())}
          className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold ${days.includes(index) ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{label}</button>)}</div>
        <div className="w-32"><FInput label="Das" type="time" value={draft.from ?? ""} disabled={!can.settings} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft(d => ({ ...d, from: e.target.value }))} /></div>
        <div className="w-32"><FInput label="Às" type="time" value={draft.to ?? ""} disabled={!can.settings} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft(d => ({ ...d, to: e.target.value }))} /></div>
      </div>}
      <h3 className="pt-1 text-sm font-semibold">Capturas periódicas</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {field("capture_interval_seconds", "Intervalo (s)", "60 a 3600")}{field("capture_max_width", "Largura máx. (px)", "640 a 1920")}{field("capture_quality", "Qualidade JPEG", "30 a 90")}
        {field("capture_retention_days", "Retenção (dias)", "1 a 90")}{field("capture_storage_limit_mb", "Limite de armazenamento (MB)", "100 a 51200")}
      </div>
      <p className="text-xs text-muted-foreground">Capturas vencidas ou acima do limite são apagadas automaticamente quando há nova captura ou consulta da galeria da empresa.</p>
      <h3 className="pt-1 text-sm font-semibold">Visualização ao vivo</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        {field("live_max_fps", "Quadros/s máx.", "1 a 15")}{field("live_max_width", "Largura máx. (px)", "480 a 1920")}{field("live_quality", "Qualidade JPEG", "30 a 85")}
        {field("live_max_kbps", "Taxa máx. (kbps)", "200 a 6000")}{field("live_max_sessions", "Sessões simultâneas", "1 a 20")}{field("live_max_minutes", "Duração máx. (min)", "5 a 240")}
      </div>
      {can.settings && <div className="flex justify-end"><AdminButton onClick={() => save.mutateAsync()}>Salvar telas</AdminButton></div>}
    </div>
  </Section>;
}

const listToText = (value: string[] | null) => (value ?? []).join("\n");
const textToList = (value: string) => value.split(/[\n,]/).map(item => item.trim()).filter(Boolean);

export function StreamSection({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();
  const config = useScreenConfig(organizationId);
  const [stream, setStream] = useState<{ stun: string; turn: string; turn_enabled: boolean; ice_policy: StreamSettings["ice_policy"] }>({ stun: "", turn: "", turn_enabled: false, ice_policy: "all" });
  const [result, setResult] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const [testing, setTesting] = useState(false);
  const settings = config.data?.stream;
  useEffect(() => { if (settings) setStream({ stun: listToText(settings.stun_urls), turn: listToText(settings.turn_urls), turn_enabled: settings.turn_enabled, ice_policy: settings.ice_policy }); }, [settings]);
  const save = useMutation({
    mutationFn: () => saveStreamSettings(organizationId, { stun_urls: textToList(stream.stun), turn_urls: textToList(stream.turn), turn_enabled: stream.turn_enabled, ice_policy: stream.ice_policy }),
    onSuccess: () => { notifyAdmin("Configuração de transmissão salva."); void queryClient.invalidateQueries({ queryKey: ["workstations", organizationId, "screen-config"] }); },
    onError: fail,
  });
  if (!config.data) return null;
  const can = config.data.can.stream;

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
  return <Section title="Transmissão: STUN e TURN" description="O vídeo viaja por WebRTC; o Supabase Realtime só faz a sinalização. Em redes diferentes, o TURN garante a conexão quando a direta falha.">
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-2">
        <label className="space-y-1 text-sm"><span className="font-semibold">Servidores STUN (um por linha)</span>
          <textarea className="min-h-20 w-full rounded-md border border-border bg-background p-2 font-mono text-xs" value={stream.stun} disabled={!can} placeholder="Vazio usa o padrão da plataforma" onChange={e => setStream(s => ({ ...s, stun: e.target.value }))} /></label>
        <label className="space-y-1 text-sm"><span className="font-semibold">Servidores TURN (um por linha)</span>
          <textarea className="min-h-20 w-full rounded-md border border-border bg-background p-2 font-mono text-xs" value={stream.turn} disabled={!can} placeholder="Vazio usa o TURN da plataforma" onChange={e => setStream(s => ({ ...s, turn: e.target.value }))} /></label>
      </div>
      <FToggle label="Usar TURN" description="As credenciais do TURN são temporárias, emitidas pelo servidor para cada sessão. Nenhum segredo fica no navegador nem no aplicativo." checked={stream.turn_enabled} disabled={!can} onChange={v => setStream(s => ({ ...s, turn_enabled: v }))} />
      <FSelect label="Política de rota" value={stream.ice_policy} disabled={!can} options={[{ value: "all", label: "Automática (direta quando possível, TURN quando preciso)" }, { value: "relay", label: "Sempre via TURN (força o relay)" }]}
        onChange={(e: { target: { value: string } }) => setStream(s => ({ ...s, ice_policy: e.target.value as StreamSettings["ice_policy"] }))} />
      <p className="text-xs text-muted-foreground">O endereço do TURN personalizado precisa pertencer ao servidor TURN da plataforma, que guarda o segredo. Instruções de implantação: docs/union-world-windows-streaming.md.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <AdminButton variant="secondary" disabled={testing} onClick={test}>{testing ? "Testando…" : "Testar conectividade"}</AdminButton>
        {can && <AdminButton onClick={() => save.mutateAsync()}>Salvar transmissão</AdminButton>}
      </div>
      {result && <AdminCard className={`p-3 text-xs ${result.ok ? "border-emerald-500/40" : "border-amber-500/40"}`}><div role="status" className="space-y-1">
        <p className="font-semibold">{result.ok ? "Conectividade verificada neste navegador." : "Atenção: o teste encontrou problemas."}</p>
        {result.lines.map(line => <p key={line}>{line}</p>)}
        <p className="text-muted-foreground">O teste mede a rede deste navegador. A rota real (direta ou relay) de cada transmissão aparece na janela ao vivo e na auditoria.</p>
      </div></AdminCard>}
    </div>
  </Section>;
}

export function UpdatesSection({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();
  const config = useScreenConfig(organizationId);
  const latest = useLatestWindowsVersion();
  const [auto, setAuto] = useState(true);
  const [pinned, setPinned] = useState("");
  const update = config.data?.update;
  useEffect(() => { if (update) { setAuto(update.auto_update); setPinned(update.pinned_version ?? ""); } }, [update]);
  const save = useMutation({
    mutationFn: () => saveUpdatePolicy(organizationId, { auto_update: auto, pinned_version: pinned.trim() || null }),
    onSuccess: () => { notifyAdmin("Política de atualização salva."); void queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] }); }, onError: fail,
  });
  if (!config.data) return null;
  const can = config.data.can.updates;
  return <Section title="Atualizações do aplicativo" description="Cada atualização só é instalada se o manifesto e o pacote tiverem assinatura válida e o SHA-256 conferir. A versão nunca retrocede.">
    <div className="space-y-4">
      <FToggle label="Atualizar automaticamente" description="Desligado: os computadores só atualizam quando você solicita na Visão geral." checked={auto} disabled={!can} onChange={setAuto} />
      <div className="max-w-xs"><FInput label="Fixar versão máxima (opcional)" hint={latest.data ? `Última publicada: ${latest.data}` : undefined} value={pinned} disabled={!can} placeholder="ex.: 0.1.20" onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPinned(e.target.value)} /></div>
      {can && <div className="flex justify-end"><AdminButton onClick={() => save.mutateAsync()}>Salvar atualizações</AdminButton></div>}
    </div>
  </Section>;
}

export function PrivacySection() {
  return <Section title="Privacidade e conformidade" description="Regras fixas do aplicativo, válidas para todas as empresas.">
    <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>Há sempre um indicador vermelho visível no computador enquanto a tela está sendo transmitida, e o usuário vê o aviso da empresa.</li>
      <li>Não existe captura de teclado, de senhas, de área de transferência, nem controle remoto de mouse e teclado.</li>
      <li>Não há modo oculto: as capturas periódicas respeitam a política, o horário e o aviso configurados.</li>
      <li>Toda transmissão exige permissão específica, é auditada (início, fim e consulta de capturas) e termina sozinha por tempo, horário, perda de permissão ou revogação do computador.</li>
      <li>Imagens ficam em armazenamento privado, só abrem por links temporários e seguem a retenção e o limite definidos.</li>
    </ul>
  </Section>;
}
