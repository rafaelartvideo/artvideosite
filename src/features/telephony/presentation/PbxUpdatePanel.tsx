import { useCallback, useEffect, useState } from "react";
import { AdminButton, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { ConfirmDialog, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import {
  cancelVpsUpdate, fetchReleaseOverview, requestVpsRollback, requestVpsUpdate, setVpsAutoUpdate, withdrawRelease,
  type PbxUpdateHost, type ReleaseOverview,
} from "../application/pbx-releases";
import { UPDATE_LABEL, canCancelUpdate, compareVersions, hostUpdateState } from "../domain/pbx-releases";

const when = (value: string | null) => (value ? new Date(value).toLocaleString("pt-BR") : "—");
type Confirmation = { title: string; message: string; label: string; run: () => Promise<{ error: string | null }> };

/** Versões oficiais assinadas e atualização de cada VPS. A VPS confere a assinatura antes de instalar. */
export function PbxUpdatePanel() {
  const [data, setData] = useState<ReleaseOverview | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [schedule, setSchedule] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const busy = data?.hosts.some(host => host.active) ?? false;

  useEffect(() => {
    const scope = new AbortController();
    const load = () => void fetchReleaseOverview(scope.signal).then(result => {
      if (scope.signal.aborted) return;
      if (result.error !== null) setError(result.error); else { setError(""); setData(result.data); }
    });
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, busy ? 10000 : 30000);
    return () => { clearInterval(timer); scope.abort(); };
  }, [revision, busy]);

  async function apply(action: Promise<{ error: string | null }>, done: string) {
    const result = await action;
    if (result.error !== null) notifyAdmin(result.error, "error"); else notifyAdmin(done);
    refresh();
  }

  if (error && !data) return <div className="space-y-2"><p role="alert" className="text-xs text-red-700 dark:text-red-400">{error}</p><AdminButton variant="secondary" size="sm" onClick={refresh}>Tentar novamente</AdminButton></div>;
  if (!data) return <AdminWorkspaceSkeleton variant="cards" rows={2} />;
  const latest = data.releases.find(release => !release.withdrawn) ?? null;

  const hostCard = (host: PbxUpdateHost) => {
    const state = hostUpdateState(host.installed_version, host.drift, latest?.version ?? null, host.active);
    const available = !host.active && latest && (!host.installed_version || compareVersions(latest.version, host.installed_version) > 0) ? latest : null;
    const reversible = !host.active && data.history.some(entry => entry.name === host.name && entry.action === "install" && entry.state === "done");
    const planned = schedule[host.id] ?? "";
    return <li key={host.id} className="space-y-2 p-3 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">{host.name}</p>
        <span role="status" className={"rounded-md border px-2 py-0.5 text-xs font-semibold " + STATUS_TONE_CLASSES[state.tone].badge}>{state.label}</span>
      </div>
      <p className="text-xs text-muted-foreground">Instalada: {host.installed_version ?? "o provisionador ainda não informa"} · Oficial: {latest?.version ?? "nenhuma versão publicada"} · Última comunicação: {when(host.last_seen_at)}</p>
      {host.drift.length > 0 && <p className="break-words text-xs text-red-700 dark:text-red-400">Arquivos diferentes do publicado: {host.drift.join(", ")}</p>}
      {host.active && <p className="text-xs text-foreground">
        {host.active.action === "rollback" ? "Reversão" : "Versão " + (host.active.version ?? "")}{host.active.automatic ? " (automática)" : ""}
        {host.active.state === "pending" && new Date(host.active.scheduled_for).getTime() > Date.now() ? " · agendada para " + when(host.active.scheduled_for) : ""}
        {host.active.detail ? " · " + host.active.detail : ""}{host.active.cancel_requested ? " · cancelamento solicitado" : ""}
      </p>}
      <div className="flex flex-wrap items-end gap-2">
        {available && <>
          <AdminButton size="sm" onClick={() => setConfirm({ title: "Atualizar a VPS", label: "Atualizar",
            message: "Instalar a versão " + available.version + " em " + host.name + "? A instalação espera não haver chamadas e desfaz sozinha se algo falhar.",
            run: () => requestVpsUpdate(host.id, available.id, null) })}>Atualizar agora</AdminButton>
          <div className="w-56"><FInput label="Agendar para" type="datetime-local" value={planned} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSchedule(value => ({ ...value, [host.id]: event.target.value }))} /></div>
          <AdminButton size="sm" variant="secondary" disabled={!planned || new Date(planned).getTime() <= Date.now()}
            onClick={() => apply(requestVpsUpdate(host.id, available.id, new Date(planned).toISOString()), "Atualização agendada.")}>Agendar</AdminButton>
        </>}
        {host.active && canCancelUpdate(host.active.state) && !host.active.cancel_requested &&
          <AdminButton size="sm" variant="secondary" onClick={() => apply(cancelVpsUpdate(host.active!.id), "Cancelamento registrado.")}>Cancelar</AdminButton>}
        {reversible && <AdminButton size="sm" variant="danger" onClick={() => setConfirm({ title: "Reverter a atualização", label: "Reverter",
          message: "Voltar " + host.name + " à versão anterior a partir do backup da própria VPS?", run: () => requestVpsRollback(host.id) })}>Reverter</AdminButton>}
      </div>
      <FToggle label="Atualizar automaticamente quando não houver chamadas" checked={host.auto_update}
        onChange={enabled => void apply(setVpsAutoUpdate(host.id, enabled), enabled ? "Atualização automática ligada." : "Atualização automática desligada.")} />
    </li>;
  };

  return <div className="space-y-4">
    {data.hosts.length === 0 ? <AdminSectionEmpty>Nenhuma VPS cadastrada.</AdminSectionEmpty>
      : <ul className="divide-y divide-border rounded-xl border border-border" aria-label="Atualização por VPS">{data.hosts.map(hostCard)}</ul>}

    <section className="space-y-2" aria-label="Versões publicadas">
      <h3 className="text-sm font-semibold text-foreground">Versões publicadas</h3>
      {data.releases.length === 0 ? <AdminSectionEmpty>Nenhuma versão assinada publicada.</AdminSectionEmpty>
        : <ul className="divide-y divide-border rounded-xl border border-border">{data.releases.map(release => <li key={release.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-foreground">{release.version}{release.withdrawn ? " · retirada" : ""} <span className="font-normal text-muted-foreground">· {when(release.published_at)}</span></p>
            {release.notes.map((note, index) => <p key={index} className="break-words text-muted-foreground">{note}</p>)}
          </div>
          {!release.withdrawn && <AdminButton size="sm" variant="secondary" onClick={() => setConfirm({ title: "Retirar versão", label: "Retirar",
            message: "Retirar a versão " + release.version + "? Ela deixa de ser oferecida e o que ainda não começou é cancelado.", run: () => withdrawRelease(release.id) })}>Retirar</AdminButton>}
        </li>)}</ul>}
    </section>

    {data.history.length > 0 && <section className="space-y-2" aria-label="Histórico de atualizações">
      <h3 className="text-sm font-semibold text-foreground">Histórico de atualizações</h3>
      <ul className="divide-y divide-border rounded-xl border border-border">{data.history.map(entry => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
        <span className="min-w-0 break-words text-foreground">{entry.name} · {entry.action === "rollback" ? "Reversão" : "Versão " + (entry.version ?? "")} · {UPDATE_LABEL[entry.state]}{entry.detail ? " · " + entry.detail : ""}</span>
        <span className="text-muted-foreground">{when(entry.finished_at ?? entry.created_at)}</span>
      </li>)}</ul>
    </section>}
    {confirm && <ConfirmDialog title={confirm.title} message={confirm.message} confirmLabel={confirm.label} busyLabel="Enviando..."
      onConfirm={async () => { await apply(confirm.run(), "Pedido registrado."); setConfirm(null); }} onCancel={() => setConfirm(null)} />}
  </div>;
}
