import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { AdminStickyToolbar, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";

export function OrderFormActions({
  saving,
  canSave,
  editing,
  onCancel,
  onSave,
  rightActions,
  inDialog = false,
}: {
  saving: boolean;
  canSave: boolean;
  editing: boolean;
  onCancel: () => void;
  onSave: () => Promise<unknown>;
  rightActions?: ReactNode;
  inDialog?: boolean;
}) {
  const controls = <>
      <BtnSecondary onClick={onCancel} disabled={saving} className="shrink-0">
        {inDialog ? "Fechar" : "Voltar"}
      </BtnSecondary>
      <div className={`${inDialog ? "" : "ml-auto "}flex min-w-0 flex-wrap items-center justify-end gap-2`}>
        {rightActions}
        {canSave && (
          <BtnPrimary
            className="shrink-0"
            onClick={() => onSave()}
            loading={saving}
            loadingText={editing ? "Salvando..." : "Criando..."}
          >
            <span>{editing ? "Salvar" : "Criar"}</span>
            {!editing && <Plus size={16} aria-hidden="true" className="shrink-0" />}
          </BtnPrimary>
        )}
      </div>
    </>;
  // O AdminDialog já tem seu próprio rodapé. Não criar outra toolbar sticky,
  // borda primária ou área rolável concorrente dentro dele.
  if (inDialog) return <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-2">
    {controls}
  </div>;
  return <AdminStickyToolbar className="!justify-between gap-2 sm:gap-3">
    {controls}
  </AdminStickyToolbar>;
}
