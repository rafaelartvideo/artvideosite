import { AdminModuleLoading } from "@/shared/ui/admin/AdminFeedback";
import { useQuery } from "@tanstack/react-query";
import { Section } from "@/shared/ui/admin/AdminLayout";
import { listLiveSessions } from "../infrastructure/screens.gateway";

export function LiveSessionsAudit({ organizationId }: { organizationId: string }) {
  const query = useQuery({ queryKey: ["workstations", organizationId, "live-sessions"], queryFn: () => listLiveSessions(organizationId), staleTime: 20_000 });
  const rows = query.data ?? [];
  return <Section title="Auditoria de transmissões" description="Quem assistiu, qual computador, por quanto tempo e por qual caminho de rede. Consultas e exclusões de capturas ficam na aba Atividade.">
    {query.isPending ? <AdminModuleLoading label="Carregando auditoria" /> : query.isError ? <p role="alert" className="text-sm text-red-600">Não foi possível carregar a auditoria.</p> : rows.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma transmissão registrada.</p> :
      <div className="max-h-72 overflow-auto"><table className="w-full min-w-[640px] text-left text-xs">
        <thead className="text-muted-foreground"><tr><th className="py-2 pr-3 font-medium">Início</th><th className="pr-3 font-medium">Computador</th><th className="pr-3 font-medium">Quem</th><th className="pr-3 font-medium">Situação</th><th className="pr-3 font-medium">Caminho</th><th className="font-medium">Fim</th></tr></thead>
        <tbody className="divide-y divide-border">{rows.map(row => <tr key={row.id}>
          <td className="py-2 pr-3">{new Date(row.requested_at).toLocaleString("pt-BR")}</td><td className="pr-3">{row.workstation_name}</td><td className="pr-3">{row.requested_by_name ?? "—"}</td>
          <td className="pr-3">{row.status}{row.end_reason ? ` · ${row.end_reason}` : ""}</td><td className="pr-3">{row.connection?.path === "relay" ? "TURN (relay)" : row.connection?.path === "direct" ? "Direto" : "—"}</td>
          <td>{row.ended_at ? new Date(row.ended_at).toLocaleTimeString("pt-BR") : "—"}</td></tr>)}</tbody>
      </table></div>}
  </Section>;
}
