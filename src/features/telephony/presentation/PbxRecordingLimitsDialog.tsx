import { useCallback, useEffect, useState } from "react";
import { AdminButton, AdminModalMenu, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminInlineSearch } from "@/shared/ui/admin/AdminInlineSearch";
import { AdminFieldLabel, AdminSelect, FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import {
  DEFAULT_RECORDING_SETTINGS, fetchRecordingAdmin, setRecordingCeiling, setRecordingLimits,
  type RecordingAdmin, type RecordingCompany, type RecordingSettings,
} from "../application/recording-admin";
import { formatStorage, storageUsage } from "../domain/pbx-audio-catalog";
import { PbxStorageInput } from "./PbxStorageInput";

const when = (value: string | null) => value ? new Date(value).toLocaleString("pt-BR") : "—";

/** Limites de gravação por empresa: exclusivo da administração da Union (o banco confere cada operação). */
export function PbxRecordingLimitsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [data, setData] = useState<RecordingAdmin | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<RecordingSettings>(DEFAULT_RECORDING_SETTINGS);
  const [ceiling, setCeiling] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!open) { setEditing(null); setSearch(""); return; }
    const scope = new AbortController();
    void fetchRecordingAdmin(scope.signal).then(result => {
      if (scope.signal.aborted) return;
      if (result.error !== null) setError(result.error); else { setError(""); setData(result.data); setCeiling(null); }
    });
    return () => scope.abort();
  }, [open, revision]);

  const current = data?.companies.find(company => company.id === editing) ?? null;
  const update = (patch: Partial<RecordingSettings>) => setForm(value => ({ ...value, ...patch }));
  const edit = (company: RecordingCompany) => { setForm({ ...DEFAULT_RECORDING_SETTINGS, ...(company.settings ?? {}) }); setError(""); setEditing(company.id); };
  const valid = Number.isInteger(form.retention_max_days) && form.retention_max_days >= 1 && form.retention_max_days <= 36500
    && form.storage_max_bytes >= 67108864 && Number.isInteger(form.max_duration_seconds) && form.max_duration_seconds >= 300 && form.max_duration_seconds <= 7200
    && Number.isInteger(form.alert_percent) && form.alert_percent >= 50 && form.alert_percent <= 99;

  async function save() {
    if (saving || !current || !valid) return;
    setSaving(true); setError("");
    const result = await setRecordingLimits(current.id, form);
    setSaving(false);
    if (result.error !== null) { setError(result.error); return; }
    notifyAdmin("Limites salvos."); setEditing(null); refresh();
  }
  async function saveCeiling() {
    if (saving || ceiling === null || ceiling < 1024 ** 3) return;
    setSaving(true);
    const result = await setRecordingCeiling(ceiling);
    setSaving(false);
    if (result.error !== null) { notifyAdmin(result.error, "error"); return; }
    notifyAdmin("Teto salvo."); refresh();
  }
  const query = search.trim().toLocaleLowerCase("pt-BR");
  const list = (data?.companies ?? []).filter(company => !query || company.name.toLocaleLowerCase("pt-BR").includes(query));

  return <AdminModalMenu open={open} onClose={onClose} viewKey={current ? "company:" + current.id : "list"} minimizable={false}
    title={current ? current.name : "Limites de gravação"} onBack={current ? () => setEditing(null) : undefined} navigationBusy={saving}
    headerActions={current ? <FToggle label="Gravação liberada" checked={form.recording_allowed} disabled={saving} onChange={recording_allowed => update({ recording_allowed })} /> : undefined}
    footer={current ? <AdminButton loading={saving} disabled={!valid} onClick={() => void save()}>Salvar</AdminButton> : undefined}
    className="!h-[min(720px,92dvh)] !w-[calc(100vw-1.5rem)] !max-w-[900px]">
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-700 dark:text-red-400">{error}</p>}
      {!data && !error ? <AdminWorkspaceSkeleton variant="table" rows={4} /> : !data ? <AdminButton variant="secondary" onClick={refresh}>Tentar novamente</AdminButton>
        : current ? <div className="space-y-4">
          <div className="space-y-2">
            <FToggle label="Retenção ilimitada" checked={form.retention_unlimited} disabled={saving} onChange={retention_unlimited => update({ retention_unlimited })} />
            {!form.retention_unlimited && <FInput label="Retenção máxima (dias)" type="number" min={1} max={36500} value={form.retention_max_days} disabled={saving}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => update({ retention_max_days: Number(event.target.value) })} />}
          </div>
          <div className="space-y-2">
            <div><AdminFieldLabel label="Origem do limite de armazenamento" /><AdminSelect ariaLabel="Origem do limite de armazenamento" value={form.storage_source} disabled={saving}
              options={[{ value: "custom", label: "Específico desta empresa" }, { value: "plan", label: "Do plano contratado" }]}
              onValueChange={storage_source => update({ storage_source: storage_source as RecordingSettings["storage_source"] })} /></div>
            {form.storage_source === "plan" && <p className="text-xs text-muted-foreground">{current.plan_bytes === null
              ? "O plano desta empresa não define espaço de gravação: vale o limite abaixo." : "Plano: " + formatStorage(current.plan_bytes) + "."}</p>}
            {(form.storage_source === "custom" || current.plan_bytes === null) && <>
              <FToggle label="Armazenamento ilimitado" checked={form.storage_unlimited} disabled={saving} onChange={storage_unlimited => update({ storage_unlimited })} />
              {!form.storage_unlimited && <PbxStorageInput key={current.id} label="Armazenamento máximo" bytes={form.storage_max_bytes} disabled={saving} onChange={storage_max_bytes => update({ storage_max_bytes })} />}
            </>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FInput label="Duração máxima por gravação (minutos)" type="number" min={5} max={120} value={form.max_duration_seconds / 60} disabled={saving}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => update({ max_duration_seconds: Number(event.target.value) * 60 })} />
            <FInput label="Alertar a partir de (%)" type="number" min={50} max={99} value={form.alert_percent} disabled={saving}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => update({ alert_percent: Number(event.target.value) })} />
          </div>
          <p className="text-xs text-muted-foreground">Reduzir um limite não apaga gravações nem muda a expiração das já guardadas. Vale para as próximas. A empresa precisa ajustar a política dela para usar um limite ampliado.</p>
        </div> : <>
          <section aria-label="Plataforma" className="space-y-2 rounded-lg border border-border px-3 py-2.5">
            <div className="flex flex-wrap items-end gap-3">
              <p className="min-w-0 flex-1 text-xs text-foreground"><span className="font-semibold">Armazenamento total:</span> {formatStorage(data.platform.used_bytes)} de {formatStorage(data.platform.ceiling_bytes)}</p>
              <div className="w-64"><PbxStorageInput key={data.platform.ceiling_bytes} label="Teto para empresas ilimitadas" bytes={data.platform.ceiling_bytes} disabled={saving} onChange={setCeiling} /></div>
              {ceiling !== null && ceiling !== data.platform.ceiling_bytes && <AdminButton size="sm" loading={saving} disabled={ceiling < 1024 ** 3} onClick={() => void saveCeiling()}>Salvar teto</AdminButton>}
            </div>
            <p className="text-xs text-muted-foreground">Limpeza: última execução {when(data.cleanup.last_run_at)} · {data.cleanup.deleted_total} excluída(s) por prazo · última falha {when(data.cleanup.last_failure_at)}</p>
            {(data.orphan_objects > 0 || data.stale_uploads > 0 || data.stale_purges > 0) && <p role="status" className="text-xs font-semibold text-foreground">
              Atenção: {data.orphan_objects} arquivo(s) sem registro, {data.stale_uploads} envio(s) parado(s) há mais de um dia, {data.stale_purges} exclusão(ões) pendente(s).</p>}
          </section>
          <AdminInlineSearch size="compact" ariaLabel="Buscar empresa" placeholder="Buscar empresa" value={search} onChange={setSearch} />
          {list.length === 0 ? <AdminSectionEmpty>{data.companies.length ? "Nenhuma empresa com esse nome." : "Nenhuma empresa com o módulo PABX."}</AdminSectionEmpty>
            : <div className="overflow-x-auto rounded-lg border border-border"><table className="mobile-table-preserve w-full min-w-[620px] text-left text-sm">
              <thead className="text-xs text-muted-foreground"><tr className="border-b border-border">{["Empresa", "Gravação", "Utilizado", "Limite", "Retenção máxima"].map(title => <th key={title} scope="col" className="px-3 py-2 font-semibold">{title}</th>)}</tr></thead>
              <tbody>{list.map(company => {
                const limits = company.usage.limits;
                const space = storageUsage(company.usage.used_bytes, limits.storage_max_bytes);
                return <tr key={company.id} tabIndex={0} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40 focus-visible:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => edit(company)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); edit(company); } }}>
                  <td className="px-3 py-2 font-semibold text-foreground">{company.name}</td>
                  <td className="px-3 py-2 text-xs">{!limits.allowed ? "Não liberada" : company.enabled ? "Ativa" : "Liberada, desativada"}</td>
                  <td className="px-3 py-2 text-xs tabular-nums">{formatStorage(company.usage.used_bytes)}{space.percent === null ? "" : " · " + space.percent + "%"}{company.usage.blocked_at ? " · sem espaço" : ""}</td>
                  <td className="px-3 py-2 text-xs tabular-nums">{limits.storage_max_bytes === null ? "Ilimitado" : formatStorage(limits.storage_max_bytes)}</td>
                  <td className="px-3 py-2 text-xs tabular-nums">{limits.retention_max_days === null ? "Ilimitada" : limits.retention_max_days + " dias"}</td>
                </tr>;
              })}</tbody>
            </table></div>}
        </>}
    </div>
  </AdminModalMenu>;
}
