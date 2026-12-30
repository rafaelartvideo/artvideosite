import { useEffect, useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { getTrackingSettings, saveTrackingSettings, type LiveJourneys, type TrackingSettings } from "../infrastructure/tracking-live.repository";
import { serverNow, sinceLabel } from "../domain/live-journeys.mjs";

const NUMBERS = [
  ["moving_interval_s", "Intervalo em movimento (s)", 5, 60],
  ["stationary_interval_s", "Intervalo parado (s)", 60, 120],
  ["distance_m", "Distância mínima (m)", 0, 500],
  ["max_fix_accuracy_m", "Precisão exigida ao iniciar (m)", 20, 200],
  ["stale_after_s", "Posição desatualizada após (s)", 120, 900],
  ["retention_days", "Guardar histórico (dias)", 7, 365],
] as const;

export function TrackingSettingsDialog({ org, onClose }: { org: string; onClose: () => void }) {
  const formId = useId();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["logistics-tracking-settings", org], queryFn: () => getTrackingSettings(org), retry: false });
  const [form, setForm] = useState<TrackingSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (query.data) setForm(query.data); }, [query.data]);
  const invalid = !form || NUMBERS.some(([key, , min, max]) => !Number.isInteger(Number(form[key])) || Number(form[key]) < min || Number(form[key]) > max);
  const save = async () => {
    if (!form || busy || invalid) return;
    setBusy(true);
    try {
      const saved = await saveTrackingSettings(org, form);
      qc.setQueryData(["logistics-tracking-settings", org], saved);
      notifyAdmin("Configuração do GPS salva. O aplicativo aplica em até 10 minutos.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };
  return <AdminDialog open onClose={onClose} title="GPS do aplicativo" className="max-w-xl h-[min(640px,calc(100dvh-2rem))]"
    footer={<AdminButton type="submit" form={formId} loading={busy} disabled={busy || invalid}>Salvar</AdminButton>}>
    {query.isError ? <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar a configuração.</p><AdminButton variant="secondary" onClick={() => void query.refetch()}>Tentar novamente</AdminButton></div>
    : !form ? <LoadingState text="Consultando configuração..." />
    : <form id={formId} className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}>
    <p className="text-sm text-muted-foreground">Vale para o aplicativo Union World e somente durante jornadas. Intervalos menores gastam mais bateria e dados.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {NUMBERS.map(([key, label, min, max]) => <FInput key={key} type="number" min={min} max={max} label={label} hint={`De ${min} a ${max}`} value={form[key]} onChange={(e: any) => setForm({ ...form, [key]: e.target.value === "" ? "" : Number(e.target.value) })} />)}
      <FSelect label="Precisão desejada" value={form.accuracy} options={[{ value: "highest", label: "Máxima" }, { value: "high", label: "Alta (recomendada)" }, { value: "medium", label: "Média" }]} onChange={(e: any) => setForm({ ...form, accuracy: e.target.value })} />
    </div>
    {Number(form.distance_m) > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">No Android, com distância mínima acima de 0 o intervalo em movimento deixa de valer.</p>}
    <FToggle label="Alertar perda de sinal no mapa" checked={form.signal_alerts} onChange={value => setForm({ ...form, signal_alerts: value })} />
  </form>}
  </AdminDialog>;
}

const YES = (value: boolean | null) => value == null ? "—" : value ? "Sim" : "Não";

export function TrackingDiagnosticsDialog({ data, fetchedAt, pending, failed, onRetry, onClose }: { data?: LiveJourneys; fetchedAt: number; pending: boolean; failed: boolean; onRetry: () => void; onClose: () => void }) {
  return <AdminDialog open onClose={onClose} title="Diagnóstico dos aparelhos" className="max-w-lg h-[min(520px,calc(100dvh-2rem))]"
    footer={<AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton>}>
    {failed ? <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar os aparelhos.</p><AdminButton variant="secondary" onClick={onRetry}>Tentar novamente</AdminButton></div>
      : pending ? <LoadingState text="Consultando aparelhos..." />
      : <Diagnostics data={data} fetchedAt={fetchedAt} />}
  </AdminDialog>;
}

function Diagnostics({ data, fetchedAt }: { data?: LiveJourneys; fetchedAt: number }) {
  if (!data?.rows.length) return <p className="text-sm text-muted-foreground">Nenhum motorista com jornada ativa. O diagnóstico só existe durante a jornada.</p>;
  const now = serverNow(data.server_time, fetchedAt);
  return <div className="space-y-3">{data.rows.map(row => <div key={row.shift_id} className="rounded-lg border border-border p-3 text-xs">
    <strong className="block text-sm">{row.driver_name}</strong>
    <span className="text-muted-foreground">{row.reported_at ? `Informado ${sinceLabel(row.reported_at, now)}` : "O aparelho ainda não informou o estado."}</span>
    {row.reported_at && <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
      {[["GPS ligado", YES(row.gps_enabled)], ["Localização precisa", YES(row.location_permission)], ["Segundo plano", YES(row.background_permission)], ["Bateria sem restrição", YES(row.battery_unrestricted)], ["Notificações", YES(row.notifications)], ["Rastreamento ligado", YES(row.tracking_running)], ["Registros pendentes", String(row.pending_count ?? "—")], ["Versão do app", row.app_version ?? "—"]].map(([label, value]) => <div key={label} className="flex justify-between gap-2"><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
    </dl>}
  </div>)}</div>;
}
