import { useEffect, useRef, useState } from "react";
import { RefreshCw, Save } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { TableDateTime } from "@/shared/ui/primitives/table-date-time";
import { formatUsd } from "../domain/format-usd.mjs";

type Limits = { monthly_budget_usd: number; daily_request_limit: number; per_minute_limit: number };
type Item = { created_at: string; status: string; field_key: string; action_key: string; input_tokens: number; output_tokens: number; cost_usd: number };
type Report = {
  organization_id: string; enabled: boolean; can_configure: boolean; settings: Limits;
  usage: { month_requests: number; month_cost_usd: number; month_input_tokens: number; month_output_tokens: number; user_today_requests: number };
  history: Item[]; history_total: number; history_page: number; history_page_size: number;
};

async function invoke(body: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.functions.invoke("union-ai-expense", { body });
  if (error) {
    let message = "Não foi possível consultar a leitura com IA.";
    const response = (error as any).context;
    if (response && typeof response.json === "function") {
      try { message = (await response.json())?.error || message; } catch { /* sem corpo JSON */ }
    }
    throw new Error(message);
  }
  if (!data?.success) throw new Error(data?.error || "Resposta inválida do servidor.");
  return data;
}

const ORIGIN: Record<string, string> = { expense_document: "Documento financeiro", diagnosis: "Diagnóstico (Union IA)", proposed_solution: "Solução (Union IA)" };
const OPERATION: Record<string, string> = { scan: "Leitura", generate: "Gerar", improve: "Melhorar" };
const STATUS: Record<string, string> = { success: "Concluída", failed: "Falhou", reserved: "Processando" };
const LIMIT_FIELDS = [
  ["monthly_budget_usd", "Orçamento mensal (US$)", 0.5, 50, 0.5],
  ["daily_request_limit", "Leituras por usuário/dia", 1, 500, 1],
  ["per_minute_limit", "Leituras por usuário/minuto", 1, 30, 1],
] as const;

/** Leitura de documentos do Financeiro: limites, consumo do mês e todo o histórico, inclusive o da antiga Union IA. */
export function AiDocumentPanel({ organizationId }: { organizationId: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const generation = useRef(0);
  const refresh = async (nextPage = page) => {
    const id = ++generation.current; setBusy(true); setError("");
    try {
      const data = await invoke({ action: "report", organization_id: organizationId, page: nextPage });
      if (id !== generation.current || data.organization_id !== organizationId) return;
      setReport(data); setLimits(data.settings); setPage(nextPage);
    } catch (e) { if (id === generation.current) setError(e instanceof Error ? e.message : "Consumo indisponível."); }
    finally { if (id === generation.current) setBusy(false); }
  };
  useEffect(() => { setReport(null); setLimits(null); setFeedback(""); void refresh(0); return () => { generation.current++; }; }, [organizationId]);
  const save = async () => {
    if (!limits) return;
    setError(""); setFeedback("");
    try {
      await invoke({ action: "configure", organization_id: organizationId, ...limits });
      setFeedback("Limites atualizados."); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível salvar os limites."); }
  };
  const pages = report ? Math.max(1, Math.ceil(report.history_total / report.history_page_size)) : 1;
  return <div className="space-y-4">
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    {feedback && <p role="status" className="rounded-lg border border-border bg-muted/30 p-3 text-sm">{feedback}</p>}
    <Section title="Leitura de documentos financeiros" actions={<AdminButton variant="secondary" disabled={busy} onClick={() => void refresh()}><RefreshCw size={14} /> Atualizar</AdminButton>}>
      {!report && busy && <p className="text-sm text-muted-foreground">Carregando consumo…</p>}
      {report && !report.enabled && <p className="text-sm text-muted-foreground">A leitura automática de fotos e PDFs não está habilitada para esta empresa. O histórico anterior continua disponível abaixo.</p>}
      {report?.enabled && limits && <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[
          ["Gasto no mês", formatUsd(report.usage.month_cost_usd)],
          ["Orçamento do mês", formatUsd(report.settings.monthly_budget_usd)],
          ["Operações no mês", report.usage.month_requests.toLocaleString("pt-BR")],
          ["Tokens no mês", (report.usage.month_input_tokens + report.usage.month_output_tokens).toLocaleString("pt-BR")],
        ].map(([label, value]) => <div key={label} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-bold tabular-nums">{value}</p></div>)}</div>
        <p className="text-xs text-muted-foreground">GPT-6 Luna · o bloqueio por limite é feito no servidor. Hoje você usou {report.usage.user_today_requests} de {report.settings.daily_request_limit}.</p>
        <div className="grid gap-3 sm:grid-cols-3">{LIMIT_FIELDS.map(([key, label, min, max, step]) => <label key={key} className="space-y-1 text-xs font-semibold">
          <span className="text-muted-foreground">{label}</span>
          <input type="number" min={min} max={max} step={step} disabled={!report.can_configure} value={limits[key]}
            onChange={e => setLimits({ ...limits, [key]: Number(e.target.value) })}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary disabled:opacity-60" />
        </label>)}</div>
        {report.can_configure
          ? <div className="flex justify-end"><AdminButton onClick={save}><Save size={14} /> Salvar limites</AdminButton></div>
          : <p className="text-xs text-muted-foreground">Apenas o proprietário ou quem gerencia as configurações da empresa pode alterar os limites.</p>}
      </div>}
    </Section>
    {report && <Section title="Histórico de consumo">
      <p className="text-xs text-muted-foreground">Somente metadados: nenhum texto ou imagem é guardado neste histórico.</p>
      <div className="mt-2 overflow-x-auto"><TopTableScrollbar /><table className="w-full min-w-[620px] text-left text-xs">
        <thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-2">Data</th><th className="p-2">Origem</th><th className="p-2">Operação</th><th className="p-2">Situação</th><th className="p-2 text-right">Tokens</th><th className="p-2 text-right">Custo</th></tr></thead>
        <tbody>{report.history.length ? report.history.map((item, i) => <tr key={item.created_at + i} className="border-t border-border">
          <td className="p-2"><TableDateTime value={new Date(item.created_at).toLocaleString("pt-BR")} /></td>
          <td className="p-2">{ORIGIN[item.field_key] || item.field_key}</td>
          <td className="p-2">{OPERATION[item.action_key] || item.action_key}</td>
          <td className="p-2">{STATUS[item.status] || item.status}</td>
          <td className="p-2 text-right tabular-nums">{item.input_tokens + item.output_tokens}</td>
          <td className="p-2 text-right tabular-nums">{formatUsd(item.cost_usd)}</td>
        </tr>) : <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Nenhum consumo registrado.</td></tr>}</tbody>
      </table></div>
      {pages > 1 && <div className="mt-3 flex items-center justify-end gap-2 text-xs text-muted-foreground">
        <span>Página {report.history_page + 1} de {pages}</span>
        <AdminButton variant="secondary" size="sm" disabled={busy || page <= 0} onClick={() => void refresh(page - 1)}>Anterior</AdminButton>
        <AdminButton variant="secondary" size="sm" disabled={busy || page + 1 >= pages} onClick={() => void refresh(page + 1)}>Próxima</AdminButton>
      </div>}
    </Section>}
  </div>;
}
