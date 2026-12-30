import { useCallback, useEffect, useState } from "react";
import { AdminButton, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { version as officialVersion, digest as officialDigest } from "../../../../scripts/union-pbx-agent/release.json";
import { fetchReleaseStatus, type ReleaseStatus } from "../application/pbx-audio-catalog";
import { releaseState } from "../domain/pbx-audio-catalog";

const when = (value: string | null) => (value ? new Date(value).toLocaleString("pt-BR") : "—");
const official = { version: officialVersion, digest: officialDigest };

/** Versão oficial do código da VPS (a deste CRM) contra a instalada, e a sincronização de áudios por empresa. */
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
    <p className="text-xs text-muted-foreground">Versão oficial: <span className="font-semibold text-foreground">{official.version}</span> · <code>{official.digest.slice(0, 12)}</code>. O mesmo código atende todas as empresas.</p>
    {data.hosts.length === 0 ? <AdminSectionEmpty>Nenhuma VPS cadastrada.</AdminSectionEmpty> : <ul className="divide-y divide-border rounded-xl border border-border" aria-label="Versão instalada por VPS">{data.hosts.map(host => {
      const state = releaseState(official, host.release);
      return <li key={host.id} className="space-y-1 p-3 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-foreground">{host.name}</p>
          <span className={"rounded-md border px-2 py-0.5 text-xs font-semibold " + STATUS_TONE_CLASSES[state.tone].badge}>{state.label}</span>
        </div>
        <p className="text-xs text-muted-foreground">Instalada: {host.release ? host.release.version + " · " + host.release.digest.slice(0, 12) : "o provisionador ainda não informa"} · desde {when(host.release_at)}</p>
        {host.release && host.release.drift.length > 0 && <p className="break-words text-xs text-red-700 dark:text-red-400">Arquivos diferentes do publicado: {host.release.drift.join(", ")}</p>}
      </li>;
    })}</ul>}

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

    {data.history.length > 0 && <section className="space-y-2" aria-label="Histórico de atualizações">
      <h3 className="text-sm font-semibold text-foreground">Histórico de atualizações</h3>
      <ul className="divide-y divide-border rounded-xl border border-border">{data.history.map((entry, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
        <span className="text-foreground">{entry.name} · versão {entry.version} · <code>{entry.digest.slice(0, 12)}</code>{entry.drift ? " · " + entry.drift + " divergência(s)" : ""}</span>
        <span className="text-muted-foreground">{when(entry.seen_at)}</span>
      </li>)}</ul>
    </section>}
  </div>;
}
