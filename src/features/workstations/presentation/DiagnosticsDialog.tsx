import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, RefreshCw } from "lucide-react";
import { AdminButton, AdminDialog, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminModuleLoading, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { eventLabel, formatLastSeen } from "../domain/workstation-format";
import { captureLabel } from "../domain/screens-format";
import { describeEndReason } from "../domain/live-failure";
import { diagnosticEventText, FAULT_REASONS, serviceLabel, SERVICE_LABELS, SERVICE_STATE_LABELS } from "../domain/health-format";
import { getStationDiagnostics, requestStationLog } from "../infrastructure/screens.gateway";

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";
const TONE = { ok: "text-emerald-600 dark:text-emerald-400", down: "text-amber-700 dark:text-amber-300", off: "text-muted-foreground" } as const;
const text = (value: unknown) => typeof value === "string" ? value : "";

/** Diagnóstico técnico de um computador sem acesso físico a ele. Consulta e pedido de registro ficam na auditoria. */
export function DiagnosticsDialog({ workstation, onClose }: { workstation: { id: string; name: string }; onClose: () => void }) {
  const queryClient = useQueryClient();
  const key = ["workstations", "diagnostics", workstation.id];
  const query = useQuery({
    queryKey: key, queryFn: () => getStationDiagnostics(workstation.id), staleTime: 5_000,
    // Enquanto o registro não chega, a tela acompanha; depois só atualiza a pedido.
    refetchInterval: current => current.state.data?.station.log_requested_at ? 5_000 : 30_000,
  });
  const request = useMutation({
    mutationFn: () => requestStationLog(workstation.id),
    onSuccess: () => { notifyAdmin("Registro solicitado. O computador envia no próximo sincronismo, em até um minuto."); void queryClient.invalidateQueries({ queryKey: key }); },
    onError: error => notifyAdmin(systemErrorMessage(error, "Não foi possível pedir o registro."), "error"),
  });
  const data = query.data;
  const services = Object.entries(data?.station.services ?? {}).sort(([a], [b]) => Object.keys(SERVICE_LABELS).indexOf(a) - Object.keys(SERVICE_LABELS).indexOf(b));
  const waiting = Boolean(data?.station.log_requested_at);

  return <AdminDialog open title={`Diagnóstico · ${workstation.name}`} onClose={onClose} className="!w-[calc(100vw-1.5rem)] !max-w-[860px]"
    footer={<div className="flex w-full justify-end gap-2">
      <AdminButton variant="secondary" onClick={() => query.refetch().then(() => undefined)}><RefreshCw size={14} /> Atualizar</AdminButton>
      <AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton>
    </div>}>
    {query.isError ? <p role="alert" className="text-sm text-red-600">{systemErrorMessage(query.error, "Não foi possível carregar o diagnóstico.")}</p>
      : !data ? <AdminModuleLoading label="Carregando diagnóstico" />
        : <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {data.station.online ? "Online" : "Offline"} · agente {data.station.agent_version ?? "—"} · {data.station.os ?? "sistema não informado"} · visto {formatLastSeen(data.station.last_seen_at)}
            {data.station.pilot ? " · recebendo a versão prévia" : ""}
          </p>

          <Section title="Serviços" description={data.station.health_at ? `Informado em ${when(data.station.health_at)}.` : undefined}>
            {services.length === 0 ? <p className="text-sm text-muted-foreground">Este computador ainda não informa a saúde dos serviços. É preciso uma versão mais recente do agente.</p> :
              <ul className="divide-y divide-border text-sm">{services.map(([name, service]) => <li key={name} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
                <span className="font-medium">{serviceLabel(name)}</span>
                <span className={TONE[service.s]}>{SERVICE_STATE_LABELS[service.s]}{service.s === "down" && service.since ? ` desde ${when(service.since)}` : ""}</span>
                {service.s === "down" && (service.r || service.d) && <span className="basis-full break-words text-xs text-muted-foreground">
                  {[service.r ? FAULT_REASONS[service.r] : null, service.d].filter(Boolean).join(" · ")}</span>}
              </li>)}</ul>}
          </Section>

          <Section title="Quedas, recuperações e atualizações">
            {data.events.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum registro no período guardado.</p> :
              <ul className="max-h-64 divide-y divide-border overflow-y-auto text-sm">{data.events.map(event => <li key={event.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span className="min-w-0 break-words">{diagnosticEventText(event, eventLabel)}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{when(event.at)}</span>
              </li>)}</ul>}
          </Section>

          <Section title="Transmissões recentes">
            {!data.sessions_allowed ? <p className="text-sm text-muted-foreground">O histórico de transmissões exige a permissão de auditoria.</p>
              : data.sessions.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma transmissão registrada.</p> :
                <ul className="max-h-64 divide-y divide-border overflow-y-auto text-sm">{data.sessions.map(session => {
                  const capture = session.connection.capture ? captureLabel(text(session.connection.capture)) : null;
                  const detail = [session.mode === "support" ? "Suporte" : "Visualização",
                    text(session.connection.path) === "relay" ? "por retransmissão" : text(session.connection.path) === "direct" ? "conexão direta" : null,
                    capture, text(session.connection.encoder), text(session.connection.capture_note) || null].filter(Boolean).join(" · ");
                  return <li key={session.id} className="py-1.5">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="min-w-0 break-words">{session.end_reason ? describeEndReason(session.end_reason) : session.status === "active" ? "Em andamento" : "Sem motivo registrado"}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">{when(session.requested_at)}</span>
                    </div>
                    <p className="break-words text-xs text-muted-foreground">{detail}</p>
                  </li>;
                })}</ul>}
          </Section>

          <Section title="Registro técnico do agente" description="Últimas linhas, sem e-mails, senhas, tokens, endereços nem nome de usuário. Fica guardado por 7 dias; o pedido e a consulta entram na auditoria."
            actions={<AdminButton size="sm" variant="secondary" disabled={waiting || !data.station.online} onClick={() => request.mutateAsync().then(() => undefined)}><FileText size={14} /> {waiting ? "Aguardando o computador" : "Pedir registro"}</AdminButton>}>
            {data.log ? <>
              <p className="mb-2 text-xs text-muted-foreground">Coletado em {when(data.log.collected_at)}.</p>
              <pre className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-2 text-[11px] leading-relaxed">{data.log.lines.join("\n") || "Registro vazio."}</pre>
            </> : <p className="text-sm text-muted-foreground">{data.station.online ? "Nenhum registro coletado." : "O computador precisa estar online para enviar o registro."}</p>}
          </Section>
        </div>}
  </AdminDialog>;
}
