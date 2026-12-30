import { useCallback, useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { AdminFieldLabel, AdminSelect, FInput } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import {
  fetchAudioSelections, fetchCompanyCatalog, saveAudioSelections, uploadCatalogAudio, type CompanyCatalog,
} from "../application/pbx-audio-catalog";
import { AUDIO_CATEGORIES, ROLE_CATEGORIES, ROLE_LABEL, roleOptions, type AudioRole, type AudioSelectionRow } from "../domain/pbx-audio-catalog";
import { PbxAudioFileField, type PreparedAudio } from "./PbxAudioFileField";
import { PbxCatalogPlayer } from "./PbxCatalogPlayer";

type Changes = Partial<Record<AudioRole, string | null>>;

/** Escolhas do catálogo em uma fila ou fluxo. Sem resposta do catálogo, nada é exibido nem regravado. */
export function useCatalogSelections(organizationId: string | null, kind: "queue" | "flow", targetId: string | null, active: boolean) {
  const [catalog, setCatalog] = useState<CompanyCatalog | null>(null);
  const [rows, setRows] = useState<AudioSelectionRow[]>([]);
  const [changes, setChanges] = useState<Changes>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => { setCatalog(null); setRows([]); setChanges({}); }, [organizationId, kind, active]);
  // Um fluxo novo ganha identificador ao salvar: as escolhas pendentes continuam. Trocar de alvo as descarta.
  const previousTarget = useRef(targetId);
  useEffect(() => {
    if (previousTarget.current !== null && previousTarget.current !== targetId) { setRows([]); setChanges({}); }
    previousTarget.current = targetId;
  }, [targetId]);
  useEffect(() => {
    if (!active || !organizationId) return;
    const scope = new AbortController();
    void Promise.all([
      fetchCompanyCatalog(organizationId, scope.signal),
      targetId ? fetchAudioSelections(organizationId, kind, targetId, scope.signal) : Promise.resolve({ data: [] as AudioSelectionRow[], error: null }),
    ]).then(([audios, chosen]) => {
      if (scope.signal.aborted || audios.error !== null || chosen.error !== null) return;
      setCatalog(audios.data); setRows(chosen.data ?? []);
    });
    return () => scope.abort();
  }, [organizationId, kind, targetId, active, revision]);

  const saved = (role: AudioRole) => rows.find(row => row.role === role);
  const value = (role: AudioRole) => (role in changes ? changes[role] ?? null : saved(role)?.audio_id ?? null);
  const select = (role: AudioRole, id: string | null) => setChanges(current => {
    const next = { ...current };
    if (id === (saved(role)?.audio_id ?? null)) delete next[role]; else next[role] = id;
    return next;
  });
  /** Devolve a mensagem de erro, ou "" quando não há o que salvar ou a gravação deu certo. */
  const save = useCallback(async (target: string) => {
    if (!organizationId || Object.keys(changes).length === 0) return "";
    const result = await saveAudioSelections(organizationId, kind, target, changes);
    return result.error ?? "";
  }, [organizationId, kind, changes]);
  return { organizationId, catalog, saved, value, select, save, reload: () => setRevision(current => current + 1) };
}
export type CatalogSelections = ReturnType<typeof useCatalogSelections>;

/** Seleção de um áudio por função. `legacy` mantém as saudações personalizadas já existentes na mesma lista. */
export function PbxAudioRoleSelect({ state, role, defaultLabel, disabled, legacy }: {
  state: CatalogSelections; role: AudioRole; defaultLabel: string; disabled?: boolean;
  legacy?: { options: { value: string; label: string }[]; value: string | null; onChange: (value: string | null) => void };
}) {
  const current = state.saved(role);
  const chosen = state.value(role);
  const ready = state.catalog?.ready === true;
  // Antes de a central suportar o catálogo, só é possível manter o que já está escolhido ou voltar ao padrão.
  const catalog = roleOptions(state.catalog?.audios ?? [], role, current).filter(option => ready || option.value === current?.audio_id);
  if (!legacy && catalog.length === 0) return null;
  const value = chosen ?? legacy?.value ?? "";
  const audio = state.catalog?.audios.find(item => item.id === chosen);
  const sha = chosen && chosen === current?.audio_id ? current.sha256 : audio?.sha256;
  return <div className="space-y-1.5">
    <AdminFieldLabel label={ROLE_LABEL[role]} />
    <AdminSelect ariaLabel={ROLE_LABEL[role]} value={value} disabled={disabled}
      options={[{ value: "", label: defaultLabel }, ...(legacy?.options ?? []), ...catalog]}
      onValueChange={next => {
        const fromCatalog = catalog.some(option => option.value === next);
        state.select(role, fromCatalog ? next : null);
        legacy?.onChange(fromCatalog || !next ? null : next);
      }} />
    {sha && <PbxCatalogPlayer key={sha} sha256={sha} durationSeconds={audio?.duration_seconds ?? 0} />}
    {current?.revoked && chosen === current.audio_id && <p className="text-xs text-muted-foreground">A Union retirou este áudio. Ele continua tocando até você escolher outro.</p>}
  </div>;
}

/** Envio de áudio próprio, somente quando a Union liberou a empresa (o servidor confere novamente). */
export function PbxOwnAudioUpload({ state, roles, disabled }: { state: CatalogSelections; roles: readonly AudioRole[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [file, setFile] = useState<PreparedAudio | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  if (!state.catalog?.own_uploads || !state.organizationId) return null;
  const categories = AUDIO_CATEGORIES.filter(([key]) => roles.some(role => ROLE_CATEGORIES[role].includes(key))).map(([value, label]) => ({ value, label }));
  const selected = category || categories[0]?.value || "outros";
  const close = () => { if (saving) return; setOpen(false); setName(""); setCategory(""); setFile(null); setError(""); };
  async function publish() {
    if (saving || !file || name.trim().length < 2) return;
    setSaving(true); setError("");
    const result = await uploadCatalogAudio(file.blob, { owner_organization_id: state.organizationId!, name, category: selected });
    setSaving(false);
    if (result.error !== null) { setError(result.error); return; }
    notifyAdmin("Áudio enviado."); setOpen(false); setName(""); setCategory(""); setFile(null); state.reload();
  }
  return <>
    <AdminButton type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => setOpen(true)}><Upload size={14} /> Enviar áudio próprio</AdminButton>
    {open && <AdminDialog open onClose={close} title="Enviar áudio próprio" minimizable={false} className="!max-w-[520px]"
      footer={<AdminButton loading={saving} disabled={!file || name.trim().length < 2} onClick={() => void publish()}>Enviar</AdminButton>}>
      <div className="space-y-3">
        <FInput label="Nome" required value={name} maxLength={80} disabled={saving} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value)} />
        <div><AdminFieldLabel label="Categoria" required /><AdminSelect ariaLabel="Categoria" value={selected} options={categories} disabled={saving} onValueChange={value => { setCategory(value); setFile(null); }} /></div>
        <PbxAudioFileField key={selected} category={selected} disabled={saving} label="Arquivo de áudio" onPrepared={setFile} />
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </AdminDialog>}
  </>;
}
