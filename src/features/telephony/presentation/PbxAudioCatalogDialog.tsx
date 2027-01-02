import { useCallback, useEffect, useState } from "react";
import { Library, Plus, Trash2, Users } from "lucide-react";
import { AdminButton, AdminModalMenu, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminInlineSearch } from "@/shared/ui/admin/AdminInlineSearch";
import { AdminFieldLabel, AdminSelect, FInput, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { ConfirmDialog, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import {
  deleteCatalogAudio, fetchCatalogAdmin, fetchCatalogHistory, saveCatalogAudio, setOwnUploads, uploadCatalogAudio,
  type CatalogAdmin, type CatalogAudio, type CatalogCompany, type CatalogHistory,
} from "../application/pbx-audio-catalog";
import {
  AUDIO_CATEGORIES, AVAILABILITY_LABEL, DEFAULT_ROLE_LABEL, EMPTY_FILTERS, ROLE_LABEL, audienceLabel, categoryLabel, filterCatalog, formatDuration, isInUse, usingCompanies,
  type AudioAvailability, type CatalogFilters,
} from "../domain/pbx-audio-catalog";
import { PbxAudioFileField, type PreparedAudio } from "./PbxAudioFileField";
import { PbxCatalogPlayer } from "./PbxCatalogPlayer";
import { PbxStorageLimitField } from "./PbxStorageLimitField";

type Tab = "audios" | "companies";
type Form = {
  name: string; category: string; description: string; voice: string; availability: AudioAvailability; companies: string[]; active: boolean;
};
const blank: Form = { name: "", category: "boas_vindas", description: "", voice: "", availability: "union", companies: [], active: true };
const formOf = (audio: CatalogAudio): Form => ({
  name: audio.name, category: audio.category, description: audio.description ?? "", voice: audio.voice ?? "",
  availability: audio.availability, companies: audio.companies, active: audio.active,
});
const HISTORY_LABEL: Record<string, string> = { create: "Criação", new_version: "Arquivo substituído", update: "Dados ou disponibilidade", delete: "Exclusão" };
const when = (value: string) => new Date(value).toLocaleString("pt-BR");

/** Catálogo central de áudios: exclusivo da administração da Union (o banco confere em cada operação). */
export function PbxAudioCatalogDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("audios");
  const [data, setData] = useState<CatalogAdmin | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [filters, setFilters] = useState<CatalogFilters>(EMPTY_FILTERS);
  // undefined = listagem; null = áudio novo; string = edição.
  const [editing, setEditing] = useState<string | null | undefined>(undefined);
  const [form, setForm] = useState<Form>(blank);
  const [file, setFile] = useState<PreparedAudio | null>(null);
  const [converting, setConverting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<CatalogHistory[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!open) { setEditing(undefined); setFilters(EMPTY_FILTERS); setTab("audios"); return; }
    const scope = new AbortController();
    void fetchCatalogAdmin(scope.signal).then(result => {
      if (scope.signal.aborted) return;
      if (result.error !== null) setError(result.error); else { setError(""); setData(result.data); }
    });
    return () => scope.abort();
  }, [open, revision]);

  const audios = data?.audios ?? [];
  const companies = data?.companies ?? [];
  const current = editing ? audios.find(audio => audio.id === editing) ?? null : null;
  const list = filterCatalog(audios, filters);
  const update = (patch: Partial<Form>) => setForm(value => ({ ...value, ...patch }));
  const edit = (audio: CatalogAudio | null) => {
    setForm(audio ? formOf(audio) : blank); setFile(null); setConverting(false); setHistory(null); setEditing(audio?.id ?? null);
  };
  const owner = current?.owner_organization_id ?? null;
  const valid = form.name.trim().length >= 2 && (editing !== null || file !== null) && (form.availability !== "selected" || form.companies.length > 0);

  async function save() {
    if (saving || converting || !valid) return;
    setSaving(true); setError("");
    try {
      let id = editing ?? "";
      if (file) {
        const uploaded = await uploadCatalogAudio(file.blob, {
          ...(editing ? { audio_id: editing } : {}), name: form.name, category: form.category, description: form.description, voice: form.voice || null,
        });
        if (uploaded.error !== null) { setError(uploaded.error); return; }
        id = uploaded.data.audio_id;
      }
      const saved = await saveCatalogAudio({ id, ...form, voice: form.voice || null, companies: form.availability === "selected" ? form.companies : [] });
      if (saved.error !== null) {
        // O arquivo novo já está guardado; a disponibilidade anterior continua valendo até salvar.
        setError(saved.error); if (editing === null) { setEditing(id); setFile(null); } refresh(); return;
      }
      const waiting = saved.data.companies_in_transition, deferred = saved.data.targets_deferred;
      const notes = [
        waiting > 0 ? waiting + " empresa(s) ainda usam a versão anterior até escolherem outro áudio." : "",
        deferred > 0 ? deferred + " fila(s) ou fluxo(s) seguem com a versão anterior porque têm um destino indisponível; salve o áudio de novo depois de corrigir." : "",
      ].filter(Boolean);
      notifyAdmin(["Áudio salvo.", ...notes].join(" "), notes.length ? "warning" : "success");
      setEditing(undefined); refresh();
    } finally { setSaving(false); }
  }
  async function remove() {
    if (!current) return;
    const result = await deleteCatalogAudio(current.id);
    setRemoving(false);
    if (result.error !== null) { notifyAdmin(result.error, "error"); return; }
    notifyAdmin("Áudio excluído."); setEditing(undefined); refresh();
  }
  async function toggleOwnUploads(id: string, enabled: boolean) {
    const result = await setOwnUploads(id, enabled);
    if (result.error !== null) notifyAdmin(result.error, "error"); else refresh();
  }
  const companyName = (id: string) => companies.find(item => item.id === id)?.name ?? "Empresa indisponível";
  const isEditing = editing !== undefined;

  return <AdminModalMenu open={open} onClose={onClose} viewKey={isEditing ? "audio:" + (editing ?? "new") : tab} minimizable={false}
    title={isEditing ? (current?.name ?? "Novo áudio") : "Catálogo de áudios"}
    onBack={isEditing ? () => setEditing(undefined) : undefined} navigationBusy={saving}
    headerActions={isEditing ? <FToggle label="Ativo" checked={form.active} disabled={saving} onChange={active => update({ active })} /> : undefined}
    footer={isEditing ? <AdminButton loading={saving} disabled={!valid || converting} onClick={() => void save()}>{editing === null ? "Publicar áudio" : "Salvar"}</AdminButton> : undefined}
    className="!h-[min(760px,92dvh)] !w-[calc(100vw-1.5rem)] !max-w-[980px]">
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-700 dark:text-red-400">{error}</p>}
      {!data && !error ? <AdminWorkspaceSkeleton variant="table" rows={4} /> : !data ? <AdminButton variant="secondary" onClick={refresh}>Tentar novamente</AdminButton>
        : isEditing ? <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <FInput label="Nome" required value={form.name} maxLength={80} disabled={saving} onChange={(event: React.ChangeEvent<HTMLInputElement>) => update({ name: event.target.value })} />
            <div><AdminFieldLabel label="Categoria" required /><AdminSelect ariaLabel="Categoria" value={form.category} disabled={saving} options={AUDIO_CATEGORIES.map(([value, label]) => ({ value, label }))} onValueChange={category => update({ category })} /></div>
            <div><AdminFieldLabel label="Voz" /><AdminSelect ariaLabel="Voz" value={form.voice} disabled={saving} options={[{ value: "", label: "Não se aplica" }, { value: "feminino", label: "Feminina" }, { value: "masculino", label: "Masculina" }]} onValueChange={voice => update({ voice })} /></div>
            <div><AdminFieldLabel label="Disponibilidade" /><AdminSelect ariaLabel="Disponibilidade" value={form.availability} disabled={saving || Boolean(owner)}
              options={Object.entries(AVAILABILITY_LABEL).map(([value, label]) => ({ value, label }))} onValueChange={availability => update({ availability: availability as AudioAvailability })} /></div>
          </div>
          {form.availability === "selected" && <fieldset className="space-y-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-semibold text-foreground">Empresas autorizadas</legend>
            {owner ? <p className="text-sm text-foreground">{companyName(owner)} (áudio próprio da empresa)</p>
              : <div className="grid max-h-48 gap-1.5 overflow-y-auto sm:grid-cols-2">{companies.map(company => <label key={company.id} className="flex min-w-0 items-center gap-2 text-sm text-foreground">
                <input type="checkbox" className="accent-primary" disabled={saving} checked={form.companies.includes(company.id)}
                  onChange={event => update({ companies: event.target.checked ? [...form.companies, company.id] : form.companies.filter(id => id !== company.id) })} />
                <span className="truncate">{company.name}</span></label>)}</div>}
          </fieldset>}
          <FTextarea label="Descrição" rows={2} maxLength={300} value={form.description} disabled={saving} onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => update({ description: event.target.value })} />
          {current?.sha256 && <div className="space-y-2"><AdminFieldLabel label={"Arquivo atual · versão " + current.version} />
            <PbxCatalogPlayer key={current.sha256} sha256={current.sha256} durationSeconds={current.duration_seconds ?? 0} /></div>}
          <PbxAudioFileField key={editing ?? "new"} category={form.category} disabled={saving} label={current ? "Substituir arquivo" : "Arquivo de áudio"} onPrepared={setFile} onBusyChange={setConverting} />

          {current && <>
            <section className="space-y-2 border-t border-border pt-3" aria-label="Onde é usado">
              <h3 className="text-sm font-semibold text-foreground">Onde é usado</h3>
              {!isInUse(current) ? <p className="text-xs text-muted-foreground">Nenhuma fila ou fluxo usa este áudio.</p>
                : <ul className="divide-y divide-border rounded-lg border border-border">{(current.defaults ?? []).map(item => <li key={item.organization_id + item.role + item.voice} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <span className="text-foreground">{companyName(item.organization_id)} · Aviso padrão · {DEFAULT_ROLE_LABEL[item.role]}</span>
                  <span className="text-muted-foreground">Voz {item.voice === "feminino" ? "feminina" : "masculina"}</span>
                </li>)}{current.usage.map((use, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <span className="text-foreground">{companyName(use.organization_id)} · {use.kind === "queue" ? "Fila" : "Fluxo"} · {ROLE_LABEL[use.role]}</span>
                  <span className={use.revoked || use.status === "failed" ? STATUS_TONE_CLASSES.waiting.text : "text-muted-foreground"}>
                    {use.revoked ? "Sem acesso: mantém a versão anterior" : use.status === "applied" ? "Aplicado" : use.status === "failed" ? "Falhou na central" : "Aguardando a central"}</span>
                </li>)}</ul>}
            </section>
            {(current.versions?.length ?? 0) > 1 && <section className="space-y-2" aria-label="Versões"><h3 className="text-sm font-semibold text-foreground">Versões</h3>
              <ul className="divide-y divide-border rounded-lg border border-border">{current.versions!.map(version => <li key={version.version} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <span className="text-foreground">Versão {version.version} · {formatDuration(version.duration_seconds)} · {when(version.created_at)}</span>
                <PbxCatalogPlayer sha256={version.sha256} durationSeconds={version.duration_seconds} />
              </li>)}</ul></section>}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <AdminButton variant="ghost" size="sm" onClick={async () => {
                const result = await fetchCatalogHistory(current.id);
                if (result.error !== null) notifyAdmin(result.error, "error"); else setHistory(result.data);
              }}>Ver histórico</AdminButton>
              <AdminButton variant="danger" size="sm" disabled={saving || isInUse(current)} title={current.defaults?.length ? "Aviso padrão de uma empresa: publique uma nova versão em vez de excluir" : current.usage.length > 0 ? "Áudio em uso: desative em vez de excluir" : undefined}
                onClick={() => setRemoving(true)}><Trash2 size={14} /> Excluir</AdminButton>
            </div>
            {history && <ul className="space-y-1 text-xs text-muted-foreground">{history.map((entry, index) => <li key={index}>{when(entry.created_at)} · {HISTORY_LABEL[entry.action] ?? entry.action}{entry.actor ? " · " + entry.actor : ""}</li>)}</ul>}
          </>}
        </div> : <>
          <AdminSubsectionTabs<Tab> ariaLabel="Catálogo de áudios" value={tab} onChange={setTab} items={[
            { id: "audios", label: "Áudios", Icon: Library, count: audios.length }, { id: "companies", label: "Empresas", Icon: Users, count: companies.length }]} />
          {tab === "audios" ? <>
            <div className="flex flex-wrap items-center gap-2">
              <AdminInlineSearch size="compact" ariaLabel="Buscar áudio" placeholder="Buscar áudio" value={filters.search} onChange={search => setFilters(value => ({ ...value, search }))} />
              <div className="min-w-[150px] flex-1"><AdminSelect ariaLabel="Filtrar por categoria" value={filters.category} options={[{ value: "", label: "Todas as categorias" }, ...AUDIO_CATEGORIES.map(([value, label]) => ({ value, label }))]} onValueChange={category => setFilters(value => ({ ...value, category }))} /></div>
              <div className="min-w-[150px] flex-1"><AdminSelect ariaLabel="Filtrar por disponibilidade" value={filters.availability} options={[{ value: "", label: "Toda disponibilidade" }, ...Object.entries(AVAILABILITY_LABEL).map(([value, label]) => ({ value, label }))]} onValueChange={availability => setFilters(value => ({ ...value, availability }))} /></div>
              <div className="min-w-[150px] flex-1"><AdminSelect ariaLabel="Filtrar por empresa" value={filters.company} options={[{ value: "", label: "Todas as empresas" }, ...companies.map(company => ({ value: company.id, label: company.name }))]} onValueChange={company => setFilters(value => ({ ...value, company }))} /></div>
              <div className="min-w-[120px]"><AdminSelect ariaLabel="Filtrar por situação" value={filters.status} options={[{ value: "", label: "Todos" }, { value: "active", label: "Ativos" }, { value: "inactive", label: "Inativos" }]} onValueChange={status => setFilters(value => ({ ...value, status }))} /></div>
              <AdminButton size="sm" onClick={() => edit(null)}><Plus size={15} /> Novo áudio</AdminButton>
            </div>
            {list.length === 0 ? <AdminSectionEmpty>{audios.length ? "Nenhum áudio com esses filtros." : "Nenhum áudio no catálogo. Publique o primeiro."}</AdminSectionEmpty>
              : <div className="overflow-x-auto rounded-lg border border-border"><table className="mobile-table-preserve w-full min-w-[680px] text-left text-sm">
                <thead className="text-xs text-muted-foreground"><tr className="border-b border-border">{["Áudio", "Disponibilidade", "Duração", "Versão", "Em uso", "Situação"].map(title => <th key={title} scope="col" className="px-3 py-2 font-semibold">{title}</th>)}</tr></thead>
                <tbody>{list.map(audio => <tr key={audio.id} tabIndex={0} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40 focus-visible:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => edit(audio)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); edit(audio); } }}>
                  <td className="px-3 py-2"><p className="font-semibold text-foreground">{audio.name}</p><p className="text-xs text-muted-foreground">{categoryLabel(audio.category)}</p></td>
                  <td className="px-3 py-2 text-xs">{audienceLabel(audio, companies)}</td>
                  <td className="px-3 py-2 text-xs tabular-nums">{formatDuration(audio.duration_seconds ?? 0)}</td>
                  <td className="px-3 py-2 text-xs tabular-nums">{audio.version ?? "—"}</td>
                  <td className="px-3 py-2 text-xs tabular-nums">{usingCompanies(audio) || "—"}</td>
                  <td className="px-3 py-2 text-xs"><span className={"rounded-md border px-2 py-0.5 font-semibold " + STATUS_TONE_CLASSES[audio.active ? "success" : "waiting"].badge}>{audio.active ? "Ativo" : "Inativo"}</span></td>
                </tr>)}</tbody>
              </table></div>}
          </> : companies.length === 0 ? <AdminSectionEmpty>Nenhuma empresa com o módulo PABX.</AdminSectionEmpty>
            : <ul className="divide-y divide-border rounded-lg border border-border">{companies.map((company: CatalogCompany) => <li key={company.id} className="space-y-2 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{company.name}</p>
                  <p className="text-xs text-muted-foreground">{company.ready ? "Central pronta para o catálogo" : "Central aguardando atualização ou desconectada"}</p></div>
                <FToggle label="Permitir áudios próprios" checked={company.own_uploads} onChange={enabled => void toggleOwnUploads(company.id, enabled)} />
              </div>
              <PbxStorageLimitField key={company.id + ":" + company.limit_bytes} company={company} onSaved={refresh} />
            </li>)}</ul>}
        </>}
    </div>
    {removing && current && <ConfirmDialog title="Excluir áudio" message={"Excluir \"" + current.name + "\" do catálogo? Ele deixa de aparecer para as empresas."} onConfirm={remove} onCancel={() => setRemoving(false)} />}
  </AdminModalMenu>;
}
