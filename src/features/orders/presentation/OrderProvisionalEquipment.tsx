import { ClipboardPen, ImageOff } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import type { ProvisionalField } from "../domain/order-provisional-equipment";

export function ProvisionalFieldButton({ field, label, active, onToggle }: {
  field: ProvisionalField; label: string; active: boolean; onToggle: (field: ProvisionalField) => void;
}) {
  const title = active ? "Remover preenchimento provisório: " + label : "Preencher como não informado: " + label;
  return <AdminButton variant="secondary" type="button" aria-label={title} title={title}
    aria-pressed={active} onClick={() => onToggle(field)}
    className={"h-[42px] w-[42px] shrink-0 !p-0 " + (active ? "text-amber-700 dark:text-amber-400" : "")}>
    <ClipboardPen size={17} />
  </AdminButton>;
}

/** Ilustração visual: nunca é enviada como mídia nem contada como foto real. */
export function ProvisionalEquipmentPhoto({ kind }: { kind: "label" | "equipment" }) {
  return <svg viewBox="0 0 400 260" role="img" aria-label={kind === "label" ? "Foto provisória da etiqueta" : "Foto provisória do equipamento"}
    className="block h-auto w-full rounded-lg border border-border">
    <rect x="0" y="0" width="400" height="260" fill="#f4f4f5"/>
    <text x="200" y="44" textAnchor="middle" fill="#27272a" fontSize="22" fontWeight="700">FOTO PROVISÓRIA</text>
    <ImageOff x={165} y={83} width={70} height={70} stroke="#71717a" strokeWidth={1.5}/>
    <text x="200" y="208" textAnchor="middle" fill="#b91c1c" fontSize="16" fontWeight="600">Trocar pela foto real</text>
    <text x="200" y="230" textAnchor="middle" fill="#b91c1c" fontSize="16" fontWeight="600">do equipamento</text>
  </svg>;
}
