import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { estimateRecordingHours, formatRecordingDuration, type RecordingUsage } from "../application/recordings";
import { formatStorage, storageUsage } from "../domain/pbx-audio-catalog";

const day = (value: string | null) => value ? new Date(value).toLocaleDateString("pt-BR") : "—";

/** Consumo de gravações da empresa. Sem teto de espaço não há percentual nem barra. */
export function PbxRecordingUsagePanel({ usage }: { usage: RecordingUsage }) {
  const space = storageUsage(usage.used_bytes, usage.quota_bytes);
  const alert = space.percent !== null && space.percent >= usage.limits.alert_percent;
  const hours = estimateRecordingHours(usage.available_bytes);
  const items: [string, string][] = [
    ["Gravações", String(usage.total)],
    ["Utilizado", formatStorage(usage.used_bytes)],
    ["Limite", usage.quota_bytes === null ? "Ilimitado" : formatStorage(usage.quota_bytes)],
    ["Disponível", usage.available_bytes === null ? "Sem teto" : formatStorage(usage.available_bytes) + (space.percent === null ? "" : " · " + space.percent + "% usado")],
    ["Horas gravadas", formatRecordingDuration(usage.recorded_seconds)],
    ...(hours === null ? [] : [["Horas ainda disponíveis", "cerca de " + hours.toLocaleString("pt-BR") + " h"] as [string, string]]),
    ["Gravação mais antiga", day(usage.oldest_at)],
    ["Retenção", usage.retention_days === null ? "Sem expiração automática" : usage.retention_days + " dias"],
    ["Próxima expiração", day(usage.next_expiry_at)],
    ["Última limpeza", usage.last_cleanup_at ? new Date(usage.last_cleanup_at).toLocaleString("pt-BR") : "—"],
  ];
  return <section aria-label="Uso das gravações" className="space-y-2 rounded-lg border border-border px-3 py-2.5">
    {usage.blocked_at && <p role="alert" className="text-xs font-semibold text-destructive">
      {usage.blocked_reason === "platform" ? "Sem capacidade na plataforma" : "Limite de armazenamento atingido"}: gravações novas não são enviadas. Elas aguardam na central por no máximo 90 dias (ou o prazo de retenção, se menor) e depois são descartadas. As chamadas continuam normais. Peça à Union para ampliar o limite.
    </p>}
    {!usage.blocked_at && alert && <p role="status" className="text-xs font-semibold text-foreground">O armazenamento passou de {usage.limits.alert_percent}% do limite.</p>}
    {space.percent !== null && <div role="progressbar" aria-label="Uso do armazenamento de gravações" aria-valuemin={0} aria-valuemax={100} aria-valuenow={space.percent} className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={"h-full rounded-full " + STATUS_TONE_CLASSES[space.full ? "danger" : alert ? "waiting" : "success"].dot} style={{ width: space.percent + "%" }} />
    </div>}
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3 lg:grid-cols-5">
      {items.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold text-foreground">{value}</dd></div>)}
    </dl>
  </section>;
}
