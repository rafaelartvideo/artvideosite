import { LoadingSpinner } from "./AdminLoadingSpinner";
export { LoadingSpinner } from "./AdminLoadingSpinner";
import { ADMIN_LOADING_DELAY_MS, useDelayedLoading } from "./useDelayedLoading";
import { getStatusTone, STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { systemErrorMessage } from "@/shared/domain/error-message";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle, Package, Plus, X } from "lucide-react";
import { cn } from "@/shared/domain/formatters";
import { AdminButton, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/primitives/alert-dialog";

const ADMIN_FEEDBACK_EVENT = "unionworld:admin-feedback";
const LEGACY_ADMIN_FEEDBACK_EVENT = "artvideo:admin-feedback";
const BUSY_ACTION_PATTERN = /\b(carregando|salvando|enviando|atualizando|processando|buscando|consultando|gerando|excluindo|removendo|concluindo|resolvendo|aprovando|rejeitando|convertendo|criando|cadastrando|entrando|anexando|entregando|devolvendo|registrando)\b/i;

type FeedbackType = "success" | "warning" | "error";
type AdminFeedbackEvent =
  | { kind: "loading-start"; token: string; text: string }
  | { kind: "loading-end"; token: string }
  | { kind: "toast"; message: string; type: FeedbackType }
  | { kind: "pinned-toast"; id: string; message: string; type: FeedbackType }
  | { kind: "pinned-dismiss"; id: string };

type LifecycleTone = "active" | "inactive" | "disabled";

const LIFECYCLE_STATUS_TONES: Record<string, LifecycleTone> = {
  ativo: "active",
  ativa: "active",
  active: "active",
  conectado: "active",
  habilitado: "active",
  habilitada: "active",
  enabled: "active",
  desativado: "disabled",
  desativada: "disabled",
  deactivated: "disabled",
  inativo: "inactive",
  inativa: "inactive",
  desconectado: "inactive",
  conectando: "inactive",
  inactive: "inactive",
  suspenso: "inactive",
  suspensa: "inactive",
  suspended: "inactive",
  desabilitado: "inactive",
  desabilitada: "inactive",
  disabled: "inactive",
};

function lifecycleStatusTone(status: string) {
  const normalized = (status || "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return LIFECYCLE_STATUS_TONES[normalized] || null;
}

function dispatchAdminFeedback(detail: AdminFeedbackEvent) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<AdminFeedbackEvent>(ADMIN_FEEDBACK_EVENT, { detail }));
}

export function beginAdminLoading(text = "Carregando...") {
  const token = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let finished = false;
  dispatchAdminFeedback({ kind: "loading-start", token, text });
  return () => {
    if (finished) return;
    finished = true;
    dispatchAdminFeedback({ kind: "loading-end", token });
  };
}

function normalizeFeedbackMessage(message: unknown) {
  const text = typeof message === "string" ? message.trim() : "";
  if (text && text !== "[object Object]" && text !== "undefined" && text !== "null") return text;
  return systemErrorMessage(message);
}

export function notifyAdmin(message: unknown, type: FeedbackType = "success") {
  dispatchAdminFeedback({ kind: "toast", message: normalizeFeedbackMessage(message), type });
}

/**
 * Aviso fixo: permanece até o usuário fechar, não some sozinho e ocupa um
 * espaço próprio, então outros avisos do CRM não o substituem. Chamar de novo
 * com o mesmo id substitui o aviso anterior (nunca acumula).
 */
export function notifyAdminPinned(id: string, message: unknown, type: FeedbackType = "warning") {
  dispatchAdminFeedback({ kind: "pinned-toast", id, message: normalizeFeedbackMessage(message), type });
}

export function dismissAdminPinned(id: string) {
  dispatchAdminFeedback({ kind: "pinned-dismiss", id });
}

export function isHexColor(value: string) {
  return /^#[0-9A-Fa-f]{6}$/.test(value.trim());
}

export function LifecycleStatusBadge({ status }: { status: string }) {
  const tone = lifecycleStatusTone(status) || "inactive";
  return <span
    data-lifecycle-status-badge="true"
    data-lifecycle-status={tone}
  >
    <span className="truncate">{status || "—"}</span>
  </span>;
}
export function StatusBadge({ status, color }: { status: string; color?: string | null }) {
  // Uma cor cadastrada para a situação tem prioridade absoluta sobre as
  // cores semânticas calculadas a partir do nome (ex.: "Aguardando" ou "Pronto").
  const savedColor = color?.trim();
  const customColor = Boolean(savedColor && isHexColor(savedColor));
  if (!customColor) {
    const lifecycleTone = lifecycleStatusTone(status);
    if (lifecycleTone) return <LifecycleStatusBadge status={status} />;
  }

  const tone = getStatusTone(status);
  return (
    <span
      data-custom-status-color={customColor ? "true" : undefined}
      className={cn(
        "inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide",
        customColor ? "border-solid" : STATUS_TONE_CLASSES[tone].badge,
      )}
      style={customColor ? {
        color: savedColor,
        backgroundColor: `${savedColor}18`,
        borderColor: `${savedColor}66`,
        backgroundImage: "none",
        boxShadow: "none",
        animation: "none",
      } : undefined}
    >
      {status || "—"}
    </span>
  );
}

/** Três pontos preservados exclusivamente para os estados de seleção/preparo de conversa nos canais de atendimento. */
export function LoadingDots({ className = "", size = "md" }: {
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  const dotSize = size === "sm" ? "h-1.5 w-1.5" : size === "lg" ? "h-3 w-3" : "h-2.5 w-2.5";
  const gap = size === "sm" ? "gap-1" : "gap-2";
  return <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center text-primary", gap, className)}>
    {[0, 1, 2].map(index => <span key={index}
      className={cn(dotSize, "rounded-full bg-current animate-bounce motion-reduce:animate-none")}
      style={{ animationDelay: `${index * 150}ms` }} />)}
  </span>;
}

/** Carregamento inline padronizado: spinner circular para todas as telas e modais do CRM. */
export function InlineLoading({ text = "Carregando...", className = "", size = "sm" }: {
  text?: React.ReactNode;
  className?: string;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  return <span role="status" aria-live="polite" aria-busy="true"
    className={cn("inline-flex min-w-0 items-center justify-center gap-2.5 text-xs font-medium text-muted-foreground", className)}>
    <span className="inline-flex text-primary"><LoadingSpinner size={size}/></span>
    <span>{text}</span>
  </span>;
}

export function LoadingOverlay({ show = true, text = "Carregando..." }: { show?: boolean; text?: string }) {
  if (!show) return null;
  return <div
    className="fixed inset-0 z-[260] flex items-center justify-center bg-[#0d1b2e]/40 px-4 backdrop-blur-[3px]"
    role="status"
    aria-live="polite"
    aria-busy="true"
  >
    <div className="flex min-w-[190px] flex-col items-center gap-3 px-6 py-5 text-center">
      <p className="text-sm font-semibold text-white drop-shadow-sm">{text}</p>
      <span className="text-white"><LoadingSpinner size="md" /></span>
    </div>
  </div>;
}

/** Keep one real subtitle line in place even before the delayed count appears. */
export function StableQuerySubtitle({loading,text,children}:{loading:boolean;text?:React.ReactNode;children:React.ReactNode}) {
  return <span className="block min-h-[1.625em] tabular-nums" aria-live="polite">{loading ? <DelayedLoadingText text={text || "Consultando quantidade..."} /> : children}</span>;
}

/** Use for passive query indicators, mounted only while the query is pending. */
export function DelayedLoadingText({ text }: { text: React.ReactNode }) {
  const visible = useDelayedLoading();
  return visible ? <InlineLoading size="xs" text={text} className="align-middle leading-none" /> : null;
}

/** Explicit preparation and user actions may pass delayMs={0} for instant feedback. */
export function LoadingState({ text = "Carregando...", delayMs }: { text?: React.ReactNode; delayMs?: number }) {
  const immediate = typeof text === "string" && /^(preparando|abrindo|salvando|enviando|gerando|excluindo|processando)\b/i.test(text.trim());
  const visible = useDelayedLoading(delayMs ?? (immediate ? 0 : undefined));
  if (!visible) return null;
  return <div
    data-admin-loading-state="true"
    className="flex min-h-[180px] w-full flex-col items-center justify-center gap-3 px-4 py-10 text-center"
    role="status"
    aria-live="polite"
    aria-busy="true"
  >
    <p className="text-sm font-semibold text-muted-foreground">{text}</p>
    <span className="text-primary"><LoadingSpinner size="md" /></span>
  </div>;
}

/** Módulo ou seção em carregamento: o que está acontecendo em cima, spinner embaixo, no centro. */
export function AdminModuleLoading({ label = "Carregando módulo", className = "" }: { label?: string; className?: string }) {
  return <div data-admin-module-loading="true" className={cn("flex min-h-[180px] w-full flex-col items-center justify-center gap-3 px-4 text-center", className)}
    role="status" aria-live="polite" aria-busy="true">
    <p className="text-sm font-semibold text-muted-foreground">{/(\.\.\.|…)$/.test(label) ? label : label + "..."}</p>
    <span className="text-primary"><LoadingSpinner size="md" /></span>
  </div>;
}

/** Keep the result area stable, without flashing a loader on a fast request. */
export const OPERATION_LOADING_DELAY_MS = ADMIN_LOADING_DELAY_MS;
export function OperationPreparing({ text = "Preparando operação..." }: { text?: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    setVisible(false);
    const timer = window.setTimeout(() => setVisible(true), OPERATION_LOADING_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  return visible ? <LoadingState text={text} delayMs={0} /> : null;
}

/** Opt-in for full-page empty lists: measure the space beneath the real header and
 * filters inside the existing scroll container, without introducing nested scroll. */
function ViewportEmptyState({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let root = node.parentElement;
    while (root && !/auto|scroll/.test(window.getComputedStyle(root).overflowY)) root = root.parentElement;
    const update = () => {
      if (!node.getClientRects().length) return;
      const top = node.getBoundingClientRect().top;
      const bottom = root
        ? root.getBoundingClientRect().top + root.clientTop + root.clientHeight - (parseFloat(window.getComputedStyle(root).paddingBottom) || 0)
        : window.innerHeight;
      const scrollTop = root?.scrollTop ?? window.scrollY;
      // Use the unscrolled content position, so the surface cannot grow while scrolling.
      const height = Math.max(180, Math.floor(bottom - top - scrollTop - 1));
      node.style.minHeight = height + "px";
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (root) observer?.observe(root);
    // Resizing the search panel, header or legend changes the available height.
    for (let element: HTMLElement | null = node; element && element !== root; element = element.parentElement) {
      for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) observer?.observe(sibling);
    }
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  return <div ref={ref} className="flex min-h-[180px] w-full flex-col items-center justify-center">{children}</div>;
}

export function EmptyState({ icon: Icon = Package, title, message, onAdd, addLabel = "Adicionar", fillViewport = false }: {
  icon?: React.ElementType;
  title: string;
  message?: string;
  onAdd?: () => void;
  addLabel?: string;
  fillViewport?: boolean;
}) {
  const content = <AdminSectionEmpty className="min-h-[180px] gap-4 py-12">
    <div className="w-16 h-16 bg-[#0057e7]/8 rounded-2xl flex items-center justify-center">
      <Icon size={28} className="text-[#0057e7]/50" />
    </div>
    <div className="text-center max-w-xs">
      <p className="mb-1 font-bold text-foreground">{title}</p>
      {message && <p className="text-sm text-muted-foreground">{message}</p>}
    </div>
    {onAdd && <AdminButton onClick={onAdd}>
      <Plus size={16} /> {addLabel}
    </AdminButton>}
  </AdminSectionEmpty>;
  return fillViewport ? <ViewportEmptyState>{content}</ViewportEmptyState> : content;
}

export function Toast({ message, type = "success", onClose, persistent = false, onRetry, pinned = false }: { message: unknown; type?: FeedbackType; onClose: () => void; persistent?: boolean; onRetry?: () => void; pinned?: boolean }) {
  // Avisos fixos são textos de negócio já prontos: nunca passam pelo tradutor de erros técnicos.
  const displayMessage = type === "error" && !pinned ? systemErrorMessage(message) : normalizeFeedbackMessage(message);
  useEffect(() => {
    if (persistent) return;
    const timeout = setTimeout(onClose, type === "error" ? 6000 : type === "warning" ? 4500 : 3000);
    return () => clearTimeout(timeout);
  }, [displayMessage, type, persistent, onClose]);

  return <div data-admin-pinned-toast={pinned ? "true" : undefined} className={cn(
    "fixed left-1/2 z-[var(--z-toast)] [animation:uw-feedback-in_var(--motion-duration-overlay-in)_var(--motion-ease-out)_both] flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-start gap-3 rounded-xl border px-4 py-3.5 text-left text-sm font-semibold shadow-[0_16px_40px_rgba(13,27,46,0.18)] md:left-auto md:right-6 md:w-auto md:min-w-[320px] md:max-w-md md:translate-x-0",
    // Aviso comum: rodapé no celular e canto superior no desktop. Aviso fixo usa
    // o lado oposto, para os dois nunca se sobreporem.
    pinned
      ? "top-[calc(1rem+env(safe-area-inset-top,0px))] md:bottom-6 md:top-auto pointer-events-auto"
      : "bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] md:bottom-auto md:top-6",
    type === "success" ? "admin-semantic-success" : type === "warning" ? "admin-semantic-warning" : "admin-semantic-error",
  )} role={type === "error" ? "alert" : "status"} aria-live={type === "error" ? "assertive" : "polite"}>
    {type === "success" ? <CheckCircle size={18} className="mt-0.5 shrink-0" /> : type === "warning" ? <AlertTriangle size={18} className="mt-0.5 shrink-0" /> : <AlertCircle size={18} className="mt-0.5 shrink-0" />}
    <span className="min-w-0 flex-1 leading-relaxed">{displayMessage}</span>
    {onRetry && <button type="button" onClick={onRetry} className="shrink-0 rounded-md border border-current/30 px-2 py-1 text-[11px] font-bold motion-press hover:bg-current/10">Tentar novamente</button>}
    <button type="button" onClick={onClose} className="shrink-0 rounded-md p-0.5 opacity-70 motion-press hover:opacity-100" aria-label="Fechar mensagem"><X size={15} /></button>
  </div>;
}

export function AdminFeedbackHost({ busy = false, busyText = "Carregando..." }: { busy?: boolean; busyText?: string }) {
  const [loaders, setLoaders] = useState<Array<{ token: string; text: string }>>([]);
  const [toast, setToast] = useState<{ message: string; type: FeedbackType; serial: number } | null>(null);
  const [pinnedToast, setPinnedToast] = useState<{ id: string; message: string; type: FeedbackType; serial: number } | null>(null);

  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<AdminFeedbackEvent>).detail;
      if (!detail) return;
      if (detail.kind === "loading-start") {
        setLoaders(current => [...current.filter(item => item.token !== detail.token), { token: detail.token, text: detail.text }]);
        return;
      }
      if (detail.kind === "loading-end") {
        setLoaders(current => current.filter(item => item.token !== detail.token));
        return;
      }
      if (detail.kind === "pinned-toast") {
        // Mesmo id: substitui o aviso anterior, ainda que o usuário já o tenha fechado.
        setPinnedToast(current => ({ id: detail.id, message: detail.message, type: detail.type, serial: (current?.serial || 0) + 1 }));
        return;
      }
      if (detail.kind === "pinned-dismiss") {
        setPinnedToast(current => current && current.id === detail.id ? null : current);
        return;
      }
      setToast(current => ({ message: detail.message, type: detail.type, serial: (current?.serial || 0) + 1 }));
    };
    window.addEventListener(ADMIN_FEEDBACK_EVENT, listener);
    window.addEventListener(LEGACY_ADMIN_FEEDBACK_EVENT, listener);
    return () => {
      window.removeEventListener(ADMIN_FEEDBACK_EVENT, listener);
      window.removeEventListener(LEGACY_ADMIN_FEEDBACK_EVENT, listener);
    };
  }, []);

  useEffect(() => {
    const root = document.querySelector(".admin-crm");
    if (!root) return;

    const syncAdminUi = () => {
      root.querySelectorAll("button").forEach(button => {
        const text = button.textContent || "";
        const hasExistingSpinner = Boolean(button.querySelector(".animate-spin"));
        const busyButton = button.disabled && (
          button.getAttribute("aria-busy") === "true" ||
          BUSY_ACTION_PATTERN.test(text) ||
          hasExistingSpinner
        );
        if (busyButton) {
          button.setAttribute("data-admin-loading", "true");
          button.setAttribute("data-admin-has-spinner", hasExistingSpinner ? "true" : "false");
        } else {
          button.removeAttribute("data-admin-loading");
          button.removeAttribute("data-admin-has-spinner");
        }
      });

      root.querySelectorAll<HTMLSpanElement>("span.rounded-full").forEach(badge => {
        if (badge.closest("[data-lifecycle-status-badge='true']")) return;
        const tone = lifecycleStatusTone(badge.textContent || "");
        if (tone) badge.setAttribute("data-lifecycle-status", tone);
        else badge.removeAttribute("data-lifecycle-status");
      });
    };

    syncAdminUi();
    // Coalesce as mutações: no máximo uma varredura por quadro. Sem isso, cada
    // alteração do DOM (digitação, realtime, linhas de tabela) varria todos os
    // botões e badges da tela de forma síncrona.
    let frame = 0;
    const scheduleSync = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => { frame = 0; syncAdminUi(); });
    };
    const observer = new MutationObserver(scheduleSync);
    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["disabled", "aria-busy", "class"],
    });
    return () => { observer.disconnect(); if (frame) window.cancelAnimationFrame(frame); };
  }, []);

  const activeLoader = loaders[loaders.length - 1];
  return <>
    <style>{`
      @keyframes admin-button-loading-spin { to { transform: rotate(360deg); } }
      .admin-crm button[data-admin-loading="true"] {
        pointer-events: none;
      }
      .admin-crm button[data-admin-loading="true"][data-admin-has-spinner="false"]::before {
        content: "";
        width: 1em;
        height: 1em;
        flex: 0 0 auto;
        border: 2px solid currentColor;
        border-right-color: transparent;
        border-radius: 9999px;
        animation: admin-button-loading-spin .85s linear infinite;
      }
      .admin-crm button[data-admin-loading="true"] > svg:not(.animate-spin):first-child {
        display: none !important;
      }
      .admin-crm span[data-lifecycle-status] {
        display: inline-flex !important;
        align-items: center !important;
        gap: .375rem !important;
        padding: .25rem .625rem !important;
        border-radius: 9999px !important;
        border: 1px solid !important;
        font-size: 11px !important;
        line-height: 1 !important;
        font-weight: 700 !important;
        letter-spacing: 0 !important;
        text-transform: none !important;
        white-space: nowrap !important;
      }
      .admin-crm span[data-lifecycle-status]::before {
        content: "";
        width: .625rem;
        height: .625rem;
        flex: 0 0 .625rem;
        border-radius: 9999px;
      }
      .admin-crm span[data-lifecycle-status="active"] {
        color: #065f46 !important;
        background: rgba(236,253,245,.82) !important;
        border-color: rgba(167,243,208,.9) !important;
        box-shadow: 0 1px 3px rgba(5,150,105,.08) !important;
      }
      .admin-crm span[data-lifecycle-status="active"]::before {
        background: radial-gradient(circle at 32% 28%, #ecfdf5 0%, #6ee7b7 24%, #10b981 54%, #047857 78%, #064e3b 100%);
        box-shadow: inset 1px 1px 1.5px rgba(255,255,255,.9), inset -1px -1px 2px rgba(6,78,59,.45), 0 1px 3px rgba(5,150,105,.38);
      }
      .admin-crm span[data-lifecycle-status="disabled"] {
        color: #991b1b !important;
        background: rgba(254,242,242,.84) !important;
        border-color: rgba(254,202,202,.95) !important;
        box-shadow: 0 1px 3px rgba(220,38,38,.08) !important;
      }
      .admin-crm span[data-lifecycle-status="disabled"]::before {
        background: radial-gradient(circle at 32% 28%, #fff1f2 0%, #fda4af 24%, #ef4444 54%, #b91c1c 78%, #7f1d1d 100%);
        box-shadow: inset 1px 1px 1.5px rgba(255,255,255,.9), inset -1px -1px 2px rgba(127,29,29,.45), 0 1px 3px rgba(220,38,38,.38);
      }
      .admin-crm span[data-lifecycle-status="inactive"] {
        color: #92400e !important;
        background: rgba(255,251,235,.86) !important;
        border-color: rgba(253,230,138,.95) !important;
        box-shadow: 0 1px 3px rgba(217,119,6,.08) !important;
      }
      .admin-crm span[data-lifecycle-status="inactive"]::before {
        background: radial-gradient(circle at 32% 28%, #fffbeb 0%, #fde68a 24%, #f59e0b 54%, #b45309 78%, #78350f 100%);
        box-shadow: inset 1px 1px 1.5px rgba(255,255,255,.9), inset -1px -1px 2px rgba(120,53,15,.42), 0 1px 3px rgba(217,119,6,.34);
      }
    `}</style>
    <LoadingOverlay show={busy || loaders.length > 0} text={activeLoader?.text || busyText} />
    {toast && <Toast key={toast.serial} message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    {pinnedToast && <Toast key={"pinned-" + pinnedToast.serial} pinned persistent message={pinnedToast.message} type={pinnedToast.type} onClose={() => setPinnedToast(null)} />}
  </>;
}

/** Sem as opções, é a confirmação de exclusão. `tone="primary"` serve a autorizações que não apagam nada. */
export function ConfirmDialog({ message, onConfirm, onCancel, title = "Confirmar exclusão", confirmLabel = "Excluir", busyLabel = "Excluindo...", tone = "danger" }: { message: string; onConfirm: () => void | Promise<unknown>; onCancel: () => void; title?: string; confirmLabel?: string; busyLabel?: string; tone?: "danger" | "primary" }) {
  const [confirming, setConfirming] = useState(false);

  const confirm = () => {
    if (confirming) return;
    const result = onConfirm();
    if (!result || typeof (result as PromiseLike<unknown>).then !== "function") return;
    setConfirming(true);
    result.then(
      () => setConfirming(false),
      () => setConfirming(false),
    );
  };

  return <AlertDialog open onOpenChange={(open) => { if (!open && !confirming) onCancel(); }}>
    <AlertDialogContent className="admin-crm max-w-sm rounded-2xl border-border bg-card">
      <AlertDialogHeader className="flex-row items-start gap-3 text-left">
        <div className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full ${tone === "danger" ? "bg-red-100" : "bg-primary/10"}`}>
          <AlertTriangle size={18} className={tone === "danger" ? "text-red-600" : "text-primary"} />
        </div>
        <div>
          <AlertDialogTitle className="mb-1 text-base font-bold text-foreground">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-sm leading-relaxed text-muted-foreground">{message}</AlertDialogDescription>
        </div>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={confirming} className="border-border bg-card text-foreground hover:bg-muted">Cancelar</AlertDialogCancel>
        <AlertDialogAction disabled={confirming} aria-busy={confirming || undefined} onClick={confirm} className={`inline-flex items-center gap-2 disabled:opacity-60 ${tone === "danger" ? "bg-red-600 text-white hover:bg-red-700" : "bg-primary text-primary-foreground hover:bg-primary/90"}`}>{confirming && <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" />}{confirming ? busyLabel : confirmLabel}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}