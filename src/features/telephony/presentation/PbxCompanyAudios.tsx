import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { AdminInlineSearch } from "@/shared/ui/admin/AdminInlineSearch";
import { AdminFieldLabel, AdminSelect, FInput, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { ConfirmDialog, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import {
  deleteOwnAudio, fetchCompanyLibrary, saveOwnAudio, uploadCatalogAudio, type CompanyLibrary, type OwnAudio,
} from "../application/pbx-audio-catalog";
import { AUDIO_CATEGORIES, ROLE_LABEL, categoryLabel, formatDuration, formatStorage, storageUsage } from "../domain/pbx-audio-catalog";
import { PbxAudioFileField, type PreparedAudio } from "./PbxAudioFileField";
import { PbxCatalogPlayer } from "./PbxCatalogPlayer";
import { PbxSettingsSpinner, usePbxSettingsPreparation } from "./PbxSettingsPreparation";

type Form = { name: string; category: string; description: string; voice: string; active: boolean };
const blank: Form = { name: "", category: "boas_vindas", description: "", voice: "", active: true };
const formOf = (audio: OwnAudio): Form => ({
  name: audio.name, category: audio.category, description: audio.description ?? "", voice: audio.voice ?? "", active: audio.active,
});
const usageStatus = (status: string | null) => status === "applied" ? "Aplicado" : status === "failed" ? "Falhou na central" : "Aguardando a central";

/** Áudios próprios da empresa: somente os dela. Globais e exclusivos da Union não aparecem aqui. */
export function PbxCompanyAudios() {
  const { activeOrganizationId } = useAuth();
  const [data, setData] = useState<CompanyLibrary | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  // undefined = listagem; null = áudio novo; string = edição.
  const [editing, setEditing] = useState<string | null | undefined>(undefined);
  const [form, setForm] = useState<Form>(blank);
  const [file, setFile] = useState<PreparedAudio | null>(null);
  const [converting, setConverting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [removing, setRemoving] = useState(false);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!activeOrganizationId) return;
    const scope = new AbortController();
    void fetchCompanyLibrary(activeOrganizationId, scope.signal).then(result => {
      if (scope.signal.aborted) return;
      if (result.error !== null) setError(result.error); else { setError(""); setData(result.data); }
    });
    return () => scope.abort();
  }, [activeOrganizationId, revision]);

  const embedded = usePbxSettingsPreparation(!data && !error);
  if (!data) {
    if (error) return <div className="space-y-2"><p role="alert" className="text-sm text-destructive">{error}</p><AdminButton variant="secondary" size="sm" onClick={refresh}>Tentar novamente</AdminButton></div>;
    return embedded ? null : <PbxSettingsSpinner />;
  }

  const current = editing ? data.audios.find(audio => audio.id === editing) ?? null : null;
  const canPublish = data.can_manage && data.own_uploads;
  const usage = storageUsage(data.used_bytes, data.limit_bytes);
  const query = search.trim().toLocaleLowerCase("pt-BR");
  const list = data.audios.filter(audio => !query || audio.name.toLocaleLowerCase("pt-BR").includes(query));
  const update = (patch: Partial<Form>) => setForm(value => ({ ...value, ...patch }));
  const edit = (audio: OwnAudio | null) => {
    setForm(audio ? formOf(audio) : blank); setFile(null); setConverting(false); setFormError(""); setEditing(audio?.id ?? null);
  };
  const close = () => { if (!saving) setEditing(undefined); };
  const valid = canPublish && form.name.trim().length >= 2 && (editing !== null || file !== null);

  async function save() {
    if (saving || converting || !valid || !activeOrganizationId) return;
    setSaving(true); setFormError("");
    try {
      let id = editing ?? "";
      if (file) {
        const uploaded = await uploadCatalogAudio(file.blob, {
          ...(editing ? { audio_id: editing } : { owner_organization_id: activeOrganizationId }),
          name: form.name, category: form.category, description: form.description, voice: form.voice || null,
        });
        if (uploaded.error !== null) { setFormError(uploaded.error); return; }
        id = uploaded.data.audio_id;
      }
      const saved = await saveOwnAudio(activeOrganizationId, { id, ...form, voice: form.voice || null });
      if (saved.error !== null) {
        setFormError(saved.error); if (editing === null) { setEditing(id); setFile(null); } refresh(); return;
      }
      const deferred = saved.data.targets_deferred;
      notifyAdmin(deferred > 0 ? "Áudio salvo. " + deferred + " fila(s) ou fluxo(s) seguem com a versão anterior até o destino ficar disponível." : "Áudio salvo.",
        deferred > 0 ? "warning" : "success");
      setEditing(undefined); refresh();
    } finally { setSaving(false); }
  }
  async function remove() {
    if (!current || !activeOrganizationId) return;
    const result = await deleteOwnAudio(activeOrganizationId, current.id);
    setRemoving(false);
    if (result.error !== null) { notifyAdmin(result.error, "error"); return; }
    notifyAdmin("Áudio excluído."); setEditing(undefined); refresh();
  }

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <AdminInlineSearch size="compact" ariaLabel="Buscar áudio" placeholder="Buscar áudio" value={search} onChange={setSearch} />
      {canPublish && <AdminButton size="sm" disabled={usage.full} title={usage.full ? "Limite de armazenamento atingido" : undefined} onClick={() => edit(null)}><Plus size={15} /> Novo áudio</AdminButton>}
    </div>
    <section aria-label="Armazenamento de áudios" className="space-y-1.5 rounded-lg border border-border px-3 py-2">
      <p className="text-xs text-foreground">
        <span className="font-semibold">Armazenamento:</span>{" "}
        {data.limit_bytes === null ? formatStorage(data.used_bytes) + " · sem limite definido"
          : formatStorage(data.used_bytes) + " de " + formatStorage(data.limit_bytes) + " · disponível " + formatStorage(usage.available ?? 0) + " · " + usage.percent + "%"}
      </p>
      {usage.percent !== null && <div role="progressbar" aria-label="Uso do armazenamento" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usage.percent} className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={"h-full rounded-full " + STATUS_TONE_CLASSES[usage.full ? "danger" : usage.percent >= 80 ? "waiting" : "success"].dot} style={{ width: usage.percent + "%" }} />
      </div>}
      {usage.full && <p className="text-xs text-muted-foreground">Limite atingido: os áudios atuais continuam funcionando. Exclua um áudio sem uso ou peça à Union para ampliar o limite.</p>}
      {!data.own_uploads && <p className="text-xs text-muted-foreground">O envio de áudios próprios não está liberado para esta empresa.</p>}
    </section>
    {list.length === 0 ? <AdminSectionEmpty>{data.audios.length ? "Nenhum áudio com esse nome." : "Nenhum áudio próprio."}</AdminSectionEmpty>
      : <div className="overflow-x-auto rounded-lg border border-border"><table className="mobile-table-preserve w-full min-w-[520px] text-left text-sm">
        <thead className="text-xs text-muted-foreground"><tr className="border-b border-border">{["Áudio", "Duração", "Espaço", "Em uso", "Situação"].map(title => <th key={title} scope="col" className="px-3 py-2 font-semibold">{title}</th>)}</tr></thead>
        <tbody>{list.map(audio => <tr key={audio.id} tabIndex={0} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40 focus-visible:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          onClick={() => edit(audio)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); edit(audio); } }}>
          <td className="px-3 py-2"><p className="font-semibold text-foreground">{audio.name}</p><p className="text-xs text-muted-foreground">{categoryLabel(audio.category)}</p></td>
          <td className="px-3 py-2 text-xs tabular-nums">{formatDuration(audio.duration_seconds ?? 0)}</td>
          <td className="px-3 py-2 text-xs tabular-nums">{formatStorage(audio.stored_bytes)}</td>
          <td className="px-3 py-2 text-xs tabular-nums">{audio.usage.length || "—"}</td>
          <td className="px-3 py-2 text-xs"><span className={"rounded-md border px-2 py-0.5 font-semibold " + STATUS_TONE_CLASSES[audio.active ? "success" : "waiting"].badge}>{audio.active ? "Ativo" : "Inativo"}</span></td>
        </tr>)}</tbody>
      </table></div>}

    {editing !== undefined && <AdminDialog open onClose={close} title={current?.name ?? "Novo áudio"} minimizable={false} className="!max-w-[620px]"
      headerActions={<FToggle label="Ativo" checked={form.active} disabled={saving || !canPublish} onChange={active => update({ active })} />}
      footer={canPublish ? <AdminButton loading={saving} disabled={!valid || converting} onClick={() => void save()}>{editing === null ? "Enviar" : "Salvar"}</AdminButton> : undefined}>
      <div className="space-y-3">
        {formError && <p role="alert" className="text-xs text-destructive">{formError}</p>}
        <FInput label="Nome" required value={form.name} maxLength={80} disabled={saving || !canPublish} onChange={(event: React.ChangeEvent<HTMLInputElement>) => update({ name: event.target.value })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div><AdminFieldLabel label="Categoria" required /><AdminSelect ariaLabel="Categoria" value={form.category} disabled={saving || !canPublish} options={AUDIO_CATEGORIES.map(([value, label]) => ({ value, label }))} onValueChange={category => { update({ category }); setFile(null); }} /></div>
          <div><AdminFieldLabel label="Voz" /><AdminSelect ariaLabel="Voz" value={form.voice} disabled={saving || !canPublish} options={[{ value: "", label: "Não se aplica" }, { value: "feminino", label: "Feminina" }, { value: "masculino", label: "Masculina" }]} onValueChange={voice => update({ voice })} /></div>
        </div>
        <FTextarea label="Descrição" rows={2} maxLength={300} value={form.description} disabled={saving || !canPublish} onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => update({ description: event.target.value })} />
        {current?.sha256 && <div className="space-y-2"><AdminFieldLabel label={"Arquivo atual · versão " + current.version} />
          <PbxCatalogPlayer key={current.sha256} sha256={current.sha256} durationSeconds={current.duration_seconds ?? 0} /></div>}
        {canPublish && <PbxAudioFileField key={(editing ?? "new") + form.category} category={form.category} disabled={saving} label={current ? "Substituir arquivo" : "Arquivo de áudio"} onPrepared={setFile} onBusyChange={setConverting} />}
        {current && <>
          <section className="space-y-2 border-t border-border pt-3" aria-label="Onde é usado">
            <h3 className="text-sm font-semibold text-foreground">Onde é usado</h3>
            {current.usage.length === 0 ? <p className="text-xs text-muted-foreground">Nenhuma fila ou fluxo usa este áudio.</p>
              : <ul className="divide-y divide-border rounded-lg border border-border">{current.usage.map((use, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <span className="text-foreground">{use.kind === "queue" ? "Fila" : "Fluxo"} {use.name ?? ""} · {ROLE_LABEL[use.role]}</span>
                <span className={use.status === "failed" ? STATUS_TONE_CLASSES.waiting.text : "text-muted-foreground"}>{usageStatus(use.status)}</span>
              </li>)}</ul>}
          </section>
          {data.can_manage && <div className="flex justify-end border-t border-border pt-3">
            <AdminButton variant="danger" size="sm" disabled={saving || current.usage.length > 0} title={current.usage.length > 0 ? "Áudio em uso: desative em vez de excluir" : undefined}
              onClick={() => setRemoving(true)}><Trash2 size={14} /> Excluir</AdminButton>
          </div>}
        </>}
      </div>
    </AdminDialog>}
    {removing && current && <ConfirmDialog title="Excluir áudio" message={"Excluir \"" + current.name + "\"? O espaço dele é liberado."} onConfirm={remove} onCancel={() => setRemoving(false)} />}
  </div>;
}
