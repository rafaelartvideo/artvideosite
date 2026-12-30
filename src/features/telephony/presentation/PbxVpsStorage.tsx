import { useState } from "react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { setVpsStorageReserve } from "../application/pbx-storage";
import { formatStorage, STORAGE_UNITS } from "../domain/pbx-audio-catalog";
import { storageRows } from "../domain/central-status";
import { PbxStorageInput } from "./PbxStorageInput";

/** Consumo de disco da VPS e reserva mínima: abaixo dela, gravações novas não começam. */
export function PbxVpsStorage({ vpsId, metrics, reserve, onSaved }: { vpsId: string; metrics: Record<string, unknown>; reserve: number | null; onSaved: () => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const valid = draft !== null && draft >= STORAGE_UNITS.GB && draft <= 50 * STORAGE_UNITS.GB;
  async function save() {
    if (draft === null) return;
    const message = await setVpsStorageReserve(vpsId, draft);
    if (message) { notifyAdmin(message, "error"); throw new Error(message); }
    notifyAdmin("Reserva de disco salva. A VPS passa a usá-la na próxima comunicação.");
    setDraft(null); onSaved();
  }
  return <div className="space-y-2 border-t border-border pt-3">
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
      {storageRows(metrics).map(row => [
        <dt key={row.label} className="text-muted-foreground">{row.label}</dt>,
        <dd key={row.label + "-valor"} className="text-right text-foreground">{row.value}</dd>,
      ])}
      {reserve !== null && <><dt className="text-muted-foreground">Reserva para gravações</dt><dd className="text-right text-foreground">{formatStorage(reserve)}</dd></>}
    </dl>
    {reserve !== null && <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-[180px] flex-1"><PbxStorageInput key={reserve} label="Espaço livre mínimo (1 a 50 GB)" bytes={reserve} onChange={setDraft} /></div>
      <AdminButton size="sm" variant="secondary" disabled={!valid || draft === reserve} onClick={save}>Salvar</AdminButton>
    </div>}
  </div>;
}
