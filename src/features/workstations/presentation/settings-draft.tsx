import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FToggle } from "@/shared/ui/admin/AdminFormControls";
import { AdminModuleLoading, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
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

export type SaveAction = { dirty: boolean; error?: string | null; save: () => Promise<unknown> };
export const SettingsChrome = createContext<{
  header: HTMLElement | null;
  register: (id: string, action: SaveAction) => () => void;
  saving: boolean;
} | null>(null);

/** A ação é registrada no rodapé do modal, sem duplicar botões no formulário. */
export function SaveRow({ dirty, error, onSave }: { dirty: boolean; error?: string | null; onSave: () => Promise<unknown> }) {
  const chrome = useContext(SettingsChrome);
  const register = chrome?.register;
  const id = useId();
  const latest = useRef(onSave);
  latest.current = onSave;
  useLayoutEffect(() => register?.(id, { dirty, error, save: () => latest.current() }), [register, id, dirty, error]);
  return null;
}

export function HeaderToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  const chrome = useContext(SettingsChrome);
  return chrome?.header ? createPortal(<div title={label}><FToggle label={checked ? "Ativo" : "Inativo"} checked={checked} onChange={onChange} disabled={chrome.saving} /></div>, chrome.header) : null;
}

export function Loading({ error }: { error: boolean }) {
  return error ? <p role="alert" className="text-sm text-muted-foreground">Não foi possível carregar estas configurações.</p> : <AdminModuleLoading label="Carregando configurações" />;
}
