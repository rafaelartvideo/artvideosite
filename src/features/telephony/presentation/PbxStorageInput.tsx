import { useState } from "react";
import { AdminFieldLabel, AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { STORAGE_UNITS, limitFromInput, limitToInput, type StorageUnit } from "../domain/pbx-audio-catalog";

/** Tamanho em MB ou GB. Devolve 0 enquanto o texto não for um valor válido, para o formulário recusar. */
export function PbxStorageInput({ label, bytes, onChange, disabled }: { label: string; bytes: number; onChange: (bytes: number) => void; disabled?: boolean }) {
  const [input, setInput] = useState(() => limitToInput(bytes));
  const apply = (next: { value: string; unit: StorageUnit }) => {
    setInput({ unlimited: false, ...next });
    onChange(limitFromInput({ unlimited: false, ...next }) ?? 0);
  };
  return <div className="min-w-0">
    <AdminFieldLabel label={label} />
    <div className="flex gap-2">
      <input aria-label={label} inputMode="decimal" className={INPUT + " min-w-0 flex-1"} value={input.value} disabled={disabled}
        onChange={event => apply({ value: event.target.value, unit: input.unit })} />
      <div className="w-24 shrink-0"><AdminSelect ariaLabel={"Unidade de " + label} value={input.unit} disabled={disabled}
        options={Object.keys(STORAGE_UNITS).map(unit => ({ value: unit, label: unit }))}
        onValueChange={unit => apply({ value: input.value, unit: unit as StorageUnit })} /></div>
    </div>
  </div>;
}
