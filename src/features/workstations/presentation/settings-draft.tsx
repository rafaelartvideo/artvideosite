import { useEffect, useState, type ReactNode } from "react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";

export type SettingsProps = { organizationId: string; onDirtyChange: (dirty: boolean) => void };
export const failSave = (error: unknown) => notifyAdmin(systemErrorMessage(error, "Não foi possível salvar."), "error");

/**
 * Rascunho de uma seção de configurações. A consulta pode ser refeita a qualquer momento: o rascunho só é
 * substituído quando o conteúdo salvo muda, para não perder o que está sendo editado.
 */
export function useDraft<T extends object>(source: T | null) {
  const signature = source ? JSON.stringify(source) : "";
  const [state, setState] = useState<{ signature: string; value: T | null }>({ signature, value: source });
  if (state.signature !== signature) setState({ signature, value: source });
  const draft = state.value;
  return {
    draft,
    set: (patch: Partial<T>) => setState(current => current.value ? { ...current, value: { ...current.value, ...patch } } : current),
    dirty: Boolean(draft) && JSON.stringify(draft) !== signature,
  };
}

/** Informa ao modal se há alterações não salvas, para avisar antes de sair da seção. */
export function useReportDirty(dirty: boolean, onDirtyChange: (dirty: boolean) => void) {
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
}

export function SaveRow({ dirty, error, onSave, children }: { dirty: boolean; error?: string | null; onSave: () => Promise<unknown>; children?: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-2">
    {error && <p role="alert" className="mr-auto text-xs text-red-600 dark:text-red-400">{error}</p>}
    {children}
    <AdminButton disabled={!dirty || Boolean(error)} onClick={onSave}>Salvar</AdminButton>
  </div>;
}

export function Loading({ error }: { error: boolean }) {
  return <p role={error ? "alert" : "status"} className="text-sm text-muted-foreground">{error ? "Não foi possível carregar estas configurações." : "Carregando…"}</p>;
}
