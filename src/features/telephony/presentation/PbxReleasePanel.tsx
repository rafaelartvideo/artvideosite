import { useCallback, useEffect, useState } from "react";
import { AdminButton, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { fetchReleaseStatus, type ReleaseStatus } from "../application/pbx-audio-catalog";
import { PbxUpdatePanel } from "./PbxUpdatePanel";

const when = (value: string | null) => (value ? new Date(value).toLocaleString("pt-BR") : "—");

/** Atualização assinada de cada VPS e a sincronização de áudios por empresa. */
export function PbxReleasePanel() {
  const [data, setData] = useState<ReleaseStatus | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    const scope = new AbortController();
    const load = () => void fetchReleaseStatus(scope.signal).then(result => {
      if (scope.signal.aborted) return;
      if (result.error !== null) setError(result.error); else { setError(""); setData(result.data); }
    });
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 30000);
    return () => { clearInterval(timer); scope.abort(); };
  }, [revision]);

  if (error && !data) return <div className="space-y-2"><p role="alert" className="text-xs text-red-700 dark:text-red-400">{error}</p><AdminButton variant="secondary" size="sm" onClick={refresh}>Tentar novamente</AdminButton></div>;
  if (!data) return <AdminWorkspaceSkeleton variant="cards" rows={2} />;
  return <div className="space-y-5">
    <PbxUpdatePanel />

    <section className="space-y-2" aria-label="Sincronização por empresa">
      <h3 className="text-sm font-semibold text-foreground">Sincronização por empresa</h3>
      {data.agents.length === 0 ? <AdminSectionEmpty>Nenhuma central conectada.</AdminSectionEmpty> : <div className="overflow-x-auto rounded-xl border border-border">
        <table className="mobile-table-preserve w-full min-w-[620px] text-left text-xs">
          <thead className="text-muted-foreground"><tr className="border-b border-border">{["Empresa", "Última comunicação", "Catálogo", "Pendentes", "Falhas", "Prévias publicadas"].map(title => <th key={title} scope="col" className="px-3 py-2 font-semibold">{title}</th>)}</tr></thead>
          <tbody>{data.agents.map(agent => <tr key={agent.organization_id} className="border-b border-border last:border-0">
            <td className="px-3 py-2 font-semibold text-foreground">{agent.name}</td>
            <td className="px-3 py-2">{when(agent.last_seen_at)}</td>
            <td className="px-3 py-2">{agent.audio_ready ? "Pronto" : "Aguardando atualização"}</td>
            <td className="px-3 py-2 tabular-nums">{agent.pending}</td>
            <td className={"px-3 py-2 tabular-nums " + (agent.failed ? STATUS_TONE_CLASSES.danger.text : "")}>{agent.failed}</td>
            <td className="px-3 py-2">{when(agent.previews)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>

  </div>;
}
