import { useState } from "react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, FToggle, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { setStorageLimit, type CatalogCompany } from "../application/pbx-audio-catalog";
import { formatStorage, limitFromInput, limitToInput, storageUsage, type StorageUnit } from "../domain/pbx-audio-catalog";

/** Limite de armazenamento de áudios próprios de uma empresa. Só a administração da Union (o banco confere). */
export function PbxStorageLimitField({ company, onSaved }: { company: CatalogCompany; onSaved: () => void }) {
  const [input, setInput] = useState(() => limitToInput(company.limit_bytes));
  const [saving, setSaving] = useState(false);
  const bytes = limitFromInput(input);
  const changed = bytes !== undefined && bytes !== company.limit_bytes;
  const usage = storageUsage(company.used_bytes, company.limit_bytes);

  async function save() {
    if (saving || bytes === undefined) return;
    setSaving(true);
    const result = await setStorageLimit(company.id, bytes);
    setSaving(false);
    if (result.error !== null) { notifyAdmin(result.error, "error"); return; }
    notifyAdmin("Limite salvo."); onSaved();
  }

  return <div className="flex flex-wrap items-center gap-2">
    <p className="min-w-0 flex-1 text-xs text-muted-foreground">
      Áudios próprios: {formatStorage(company.used_bytes)}{company.limit_bytes === null ? " · ilimitado" : " de " + formatStorage(company.limit_bytes) + " · " + usage.percent + "%"}
    </p>
    <FToggle label="Ilimitado" checked={input.unlimited} disabled={saving} onChange={unlimited => setInput(value => ({ ...value, unlimited }))} />
    {!input.unlimited && <>
      <input aria-label={"Limite de " + company.name} inputMode="decimal" className={INPUT + " !w-24"} value={input.value} disabled={saving}
        onChange={event => setInput(value => ({ ...value, value: event.target.value }))} />
      <div className="w-24"><AdminSelect ariaLabel="Unidade" value={input.unit} disabled={saving} options={[{ value: "MB", label: "MB" }, { value: "GB", label: "GB" }]}
        onValueChange={unit => setInput(value => ({ ...value, unit: unit as StorageUnit }))} /></div>
    </>}
    {changed && <AdminButton size="sm" loading={saving} onClick={() => void save()}>Salvar</AdminButton>}
  </div>;
}
