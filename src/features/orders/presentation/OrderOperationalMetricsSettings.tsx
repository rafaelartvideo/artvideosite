import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { fetchOpeningPolicy, saveOpeningPolicy } from "@/features/operational-metrics/infrastructure/operational-metrics.gateway";
import {
  OPENING_POLICY_DEFAULTS, policyChanged, validatePolicy, type OperationalMetricPolicy,
} from "@/features/operational-metrics/domain/metric-policy";

type Fields = { idle: string; abandonMinutes: string; goalTotalMinutes: string; goalActiveMinutes: string; retention: string };

const minutesText = (seconds: number | null) => seconds === null ? "" : String(Math.round((seconds / 60) * 100) / 100);
const fieldsOf = (policy: OperationalMetricPolicy): Fields => ({
  idle: String(policy.idle_threshold_seconds), abandonMinutes: minutesText(policy.abandon_after_seconds),
  goalTotalMinutes: minutesText(policy.goal_total_seconds), goalActiveMinutes: minutesText(policy.goal_active_seconds),
  retention: String(policy.retention_days),
});
const parse = (text: string) => { const value = Number(text.replace(",", ".")); return text.trim() !== "" && Number.isFinite(value) ? value : NaN; };
const goal = (text: string) => text.trim() === "" ? null : Math.round(parse(text) * 60);

function buildPolicy(base: OperationalMetricPolicy, flags: Pick<OperationalMetricPolicy, "enabled" | "count_background" | "track_steps" | "record_abandoned">, fields: Fields): OperationalMetricPolicy {
  return {
    ...base, ...flags,
    idle_threshold_seconds: Math.round(parse(fields.idle)),
    abandon_after_seconds: Math.round(parse(fields.abandonMinutes) * 60),
    goal_total_seconds: goal(fields.goalTotalMinutes), goal_active_seconds: goal(fields.goalActiveMinutes),
    retention_days: Math.round(parse(fields.retention)),
  };
}

export function OrderOperationalMetricsSettings({ organizationId, disabled = false }: { organizationId: string; disabled?: boolean }) {
  const queryClient = useQueryClient();
  const queryKey = ["orders", "opening-metrics", "policy", organizationId];
  const query = useQuery({
    queryKey, enabled: Boolean(organizationId), staleTime: 60_000,
    queryFn: async () => {
      const result = await fetchOpeningPolicy(organizationId);
      if (!result.ok) throw new Error(result.message || "Falha ao consultar a política de métricas.");
      return result.data;
    },
  });
  const [saved, setSaved] = useState<OperationalMetricPolicy>(OPENING_POLICY_DEFAULTS);
  const [flags, setFlags] = useState({ enabled: true, count_background: true, track_steps: true, record_abandoned: true });
  const [fields, setFields] = useState<Fields>(fieldsOf(OPENING_POLICY_DEFAULTS));
  const [saving, setSaving] = useState(false);
  const loadedRef = useRef<string>("");

  useEffect(() => {
    if (!query.data) return;
    const stamp = `${organizationId}:${query.data.version}`;
    if (loadedRef.current === stamp) return;
    loadedRef.current = stamp;
    setSaved(query.data);
    setFlags({ enabled: query.data.enabled, count_background: query.data.count_background, track_steps: query.data.track_steps, record_abandoned: query.data.record_abandoned });
    setFields(fieldsOf(query.data));
  }, [query.data, organizationId]);

  const draft = useMemo(() => buildPolicy(saved, flags, fields), [saved, flags, fields]);
  const finiteGoal = (value: number | null) => value === null || Number.isFinite(value);
  const invalid: string | null = !Number.isFinite(draft.idle_threshold_seconds) || !Number.isFinite(draft.abandon_after_seconds) || !Number.isFinite(draft.retention_days)
    ? "Preencha todos os limites com números válidos."
    : !finiteGoal(draft.goal_total_seconds) || !finiteGoal(draft.goal_active_seconds)
      ? "As metas devem ser números em minutos ou ficar em branco."
      : validatePolicy(draft);
  const dirty = policyChanged(saved, draft);
  const busy = saving || disabled;
  const set = (key: keyof Fields) => (event: any) => setFields(current => ({ ...current, [key]: event.target.value }));

  const save = async () => {
    if (busy || !dirty || invalid) return;
    setSaving(true);
    try {
      const result = await saveOpeningPolicy(organizationId, draft);
      if (!result.ok) throw new Error(result.message);
      loadedRef.current = "";
      queryClient.setQueryData(queryKey, result.data);
      void queryClient.invalidateQueries({ queryKey: ["dashboard", "opening-performance"] });
      notifyAdmin("Métricas operacionais salvas. As novas regras valem para as próximas aberturas.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível salvar as métricas operacionais."), "error");
    } finally { setSaving(false); }
  };

  const off = !flags.enabled;
  return <Section title="Métricas operacionais" description="Medição do tempo de abertura de ordens de serviço. Somente a abertura é medida nesta versão.">
    {query.isPending ? <p role="status" className="text-sm text-muted-foreground">Consultando configuração...</p>
      : query.isError ? <div role="alert" className="flex items-center gap-2 text-sm text-destructive">Não foi possível consultar a configuração. <AdminButton variant="tertiary" size="sm" onClick={() => void query.refetch()}>Tentar novamente</AdminButton></div>
      : <div className="min-w-0 space-y-4">
        <div className="flex items-center gap-2">
          <FToggle label="Medir a abertura de OS" checked={flags.enabled} disabled={busy} onChange={value => setFlags(current => ({ ...current, enabled: value }))} />
          <CrmHelp label="Medir a abertura de OS">Quando desativada, nenhuma nova abertura é medida. As medições já consolidadas continuam disponíveis.</CrmHelp>
        </div>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FInput label="Inatividade após (segundos)" type="number" inputMode="numeric" min={10} max={600} step={1} value={fields.idle} disabled={busy || off} onChange={set("idle")} hint="Sem interação por mais que isso, o tempo passa a contar como inatividade. Padrão: 60 s." />
          <FInput label="Abandono após (minutos)" type="number" inputMode="decimal" min={5} max={1440} step={1} value={fields.abandonMinutes} disabled={busy || off} onChange={set("abandonMinutes")} hint="Prazo sem retomar o formulário para considerar a sessão abandonada." />
          <FInput label="Retenção das não concluídas (dias)" type="number" inputMode="numeric" min={7} max={365} step={1} value={fields.retention} disabled={busy || off} onChange={set("retention")} hint="Sessões canceladas ou abandonadas são apagadas depois deste prazo." />
          <FInput label="Meta de tempo total (minutos)" type="number" inputMode="decimal" min={0.5} max={120} step={0.5} value={fields.goalTotalMinutes} disabled={busy || off} onChange={set("goalTotalMinutes")} hint="Opcional. Referência para o painel, não bloqueia nada." />
          <FInput label="Meta de tempo ativo (minutos)" type="number" inputMode="decimal" min={0.5} max={120} step={0.5} value={fields.goalActiveMinutes} disabled={busy || off} onChange={set("goalActiveMinutes")} hint="Opcional. Não pode superar a meta de tempo total." />
        </div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <FToggle label="Contabilizar tempo em segundo plano" checked={flags.count_background} disabled={busy || off} onChange={value => setFlags(current => ({ ...current, count_background: value }))} />
          <FToggle label="Contabilizar tempo por etapa" checked={flags.track_steps} disabled={busy || off} onChange={value => setFlags(current => ({ ...current, track_steps: value }))} />
          <FToggle label="Registrar aberturas abandonadas" checked={flags.record_abandoned} disabled={busy || off} onChange={value => setFlags(current => ({ ...current, record_abandoned: value }))} />
        </div>
        {invalid && dirty && <p role="alert" className="text-sm text-destructive">{invalid}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">{saved.version > 0 ? `Política na versão ${saved.version}. ` : "Padrão do sistema em uso. "}Alterações não mudam sessões já consolidadas: cada sessão guarda a política vigente na abertura. Toda alteração é auditada.</p>
          <AdminButton disabled={!dirty || Boolean(invalid) || busy} loading={saving} onClick={() => void save()}>Salvar métricas</AdminButton>
        </div>
        <details className="rounded-lg border border-border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
          <summary className="cursor-default font-semibold text-foreground">Quais dados são coletados</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Coletados: usuário e empresa, início e conclusão, tempos acumulados (total, ativo, inatividade, segundo plano, processamento e por etapa) e características da OS criada (tipo, cliente novo ou existente, equipamento pendente ou completo).</li>
            <li>Não coletados: texto digitado, teclas, posição do mouse, telas, fotos ou qualquer conteúdo do formulário. Apenas o instante da última interação é mantido na memória do navegador.</li>
            <li>A medição acontece no navegador e é uma estimativa operacional, não prova de atividade. Velocidade isolada não indica qualidade nem produtividade.</li>
            <li>O envio é feito em poucos checkpoints espaçados; falhas na medição nunca impedem a abertura da OS.</li>
          </ul>
        </details>
      </div>}
  </Section>;
}
