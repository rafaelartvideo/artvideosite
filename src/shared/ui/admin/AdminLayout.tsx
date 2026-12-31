import { LoadingSpinner } from "./AdminLoadingSpinner";
import React, { useEffect } from "react";
import { AlertCircle, ArrowLeft, Check, ChevronLeft, GripHorizontal, MoreVertical, Pause, Play, X } from "lucide-react";
import { AdminBackContext, AdminPageContext } from "@/features/admin-shell/application/AdminNavigationContext";
import { cn } from "@/shared/domain/formatters";
import { SlidingIndicator, useSlidingIndicator } from "@/shared/ui/motion/sliding-indicator";
import { activateAdminFloatingDialog, clampAdminDialogPosition, fitNestedAdminDialog,preventAdminDialogOutsideInteraction, resolveAdminBrowserBottomInset } from "@/shared/ui/admin/admin-dialog-behavior.mjs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogMinimizeButton,
  DialogTitle,
} from "@/shared/ui/primitives/dialog";

export type AdminButtonVariant = "primary" | "secondary" | "tertiary" | "quaternary" | "success" | "warning" | "danger" | "ghost" | "icon";
export type AdminButtonSize = "sm" | "md" | "lg";

const AdminPageCloseContext = React.createContext<{ onClose: () => void; requestClose: () => void } | null>(null);
// Ações de retorno ficam compactas apenas nas toolbars mobile de todos os módulos.
const AdminStickyToolbarContext = React.createContext(false);
// Um fechamento de modal não é navegação para a etapa anterior.
const AdminDialogDismissContext = React.createContext<(() => void) | null>(null);

/** Estado visual de uma ação assíncrona. `idle` é o padrão; `loading` vem de `loading` ou do retorno de Promise. */
// Sem aviso de SSR (renderToString nos testes) e sem custo no navegador: layout effect só com DOM.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

export type AdminActionStatus = "idle" | "success" | "error";
/** Tempo em que o "Salvo"/"Erro" permanece antes de voltar ao rótulo normal. */
export const ADMIN_ACTION_FEEDBACK_MS = 1600;

type AdminButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  variant?: AdminButtonVariant;
  size?: AdminButtonSize;
  type?: React.ButtonHTMLAttributes<HTMLButtonElement>["type"];
  ariaLabel?: string;
  loading?: boolean;
  loadingText?: React.ReactNode;
  /**
   * Confirma o resultado de uma ação assíncrona no próprio botão (ex.: Salvar → Salvando → Salvo).
   * Opt-in: só use quando o `onClick` rejeita a Promise em caso de falha. Se a função captura o
   * erro e resolve, o botão mostraria sucesso falso. O sucesso só aparece depois de a Promise concluir.
   */
  feedback?: boolean;
  /** Estado controlado (alternativa a `feedback`), para fluxos com mutation própria. */
  status?: AdminActionStatus;
  successText?: React.ReactNode;
  errorText?: React.ReactNode;
};

/** Nos botões, mantém o indicador circular compacto — os três pontos são reservados para conteúdo. */
function ButtonLoadingSpinner() {
  return <LoadingSpinner size="sm" />;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return Boolean(value && typeof (value as PromiseLike<unknown>).then === "function");
}

// Pausar/inativar preserva os dados, ao contrário de excluir. Use a cor de
// atenção nos controles compartilhados, sem interferir em switches de configuração.
function pauseOrDeactivateAction(label: string): "pause" | "deactivate" | null {
  if (/^(pausar|pausando)(?:\s|[.…]|$)/i.test(label)) return "pause";
  if (/^(inativar|desativar)(?:\s|$)/i.test(label)) return "deactivate";
  return null;
}

export const AdminButton = React.forwardRef<HTMLButtonElement, AdminButtonProps>(function AdminButton({
  children,
  variant = "primary",
  size = "md",
  type = "button",
  className = "",
  ariaLabel,
  loading = false,
  loadingText,
  feedback = false,
  status,
  successText,
  errorText,
  disabled,
  onClick,
  style,
  ...buttonProps
}, forwardedRef) {
  const pageClose = React.useContext(AdminPageCloseContext);
  const inStickyToolbar = React.useContext(AdminStickyToolbarContext);
  const dialogDismiss = React.useContext(AdminDialogDismissContext);
  // UI centralizada para ações de retorno em todos os módulos do CRM.
  // Botões com ícone próprio já possuem JSX como filhos e não recebem ícone duplicado.
  const isCloseAction = typeof children === "string" && (/^fechar$/i.test(children.trim()) || (/^voltar$/i.test(children.trim()) && Boolean(dialogDismiss && onClick === dialogDismiss)));
  const isBackAction = typeof children === "string" && !isCloseAction && /^voltar(?:\s|$)/i.test(children.trim());
  const mobileBackOnly = inStickyToolbar && isBackAction;
  const renderedChildren = isCloseAction
    ? <><X size={17} className="shrink-0" aria-hidden="true" /><span>Fechar</span></>
    : isBackAction
    ? <><ArrowLeft size={17} className="shrink-0" aria-hidden="true" /><span className={mobileBackOnly ? "hidden sm:inline" : undefined}>{children}</span></>
    : children;
  const resolvedOnClick = pageClose && onClick && onClick === (pageClose.onClose as unknown as typeof onClick)
    ? (pageClose.requestClose as unknown as typeof onClick)
    : onClick;
  const innerRef = React.useRef<HTMLButtonElement | null>(null);
  const setRefs = React.useCallback((node: HTMLButtonElement | null) => {
    innerRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  }, [forwardedRef]);
  const [actionLoading, setActionLoading] = React.useState(false);
  const [localStatus, setLocalStatus] = React.useState<AdminActionStatus>("idle");
  const [lockedWidth, setLockedWidth] = React.useState<number | null>(null);
  const resetTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (resetTimer.current) clearTimeout(resetTimer.current); }, []);
  const resolvedLoading = loading || actionLoading;
  const resolvedStatus: AdminActionStatus = resolvedLoading ? "idle" : status ?? localStatus;
  const showStatus = resolvedStatus !== "idle";
  // Trava a largura do estado normal enquanto carrega ou confirma, evitando salto de layout.
  useIsomorphicLayoutEffect(() => {
    if (resolvedLoading || showStatus) {
      setLockedWidth(current => current ?? innerRef.current?.offsetWidth ?? null);
    } else {
      setLockedWidth(null);
    }
  }, [resolvedLoading, showStatus]);
  const visibleLabel = React.Children.toArray(children).filter(child => typeof child === "string").join(" ");
  const actionLabel = String(buttonProps["aria-label"] ?? ariaLabel ?? buttonProps.title ?? visibleLabel).trim();
  const pauseOrDeactivate = buttonProps["aria-pressed"] === undefined && buttonProps.role !== "switch" ? pauseOrDeactivateAction(actionLabel) : null;
  const effectiveVariant = pauseOrDeactivate ? "warning" : variant;
  const variants: Record<AdminButtonVariant, string> = {
    primary: "admin-primary-gradient border border-primary/30 text-white",
    secondary: "border border-border bg-card text-card-foreground hover:bg-muted",
    tertiary: "admin-action-blue-outline border",
    quaternary: "admin-action-red-outline border",
    success: "admin-action-success border",
    warning: "admin-action-warning border",
    danger: "admin-action-danger border",
    ghost: "border border-transparent bg-transparent text-muted-foreground hover:bg-muted hover:text-primary",
    icon: "border border-border bg-card text-muted-foreground hover:bg-muted hover:text-primary",
  };

  const sizes: Record<AdminButtonSize, string> = {
    sm: "min-h-9 gap-1.5 px-3 py-1.5 text-xs",
    md: "min-h-10 gap-2 px-4 py-2 text-sm",
    lg: "min-h-11 gap-2 px-5 py-2.5 text-sm",
  };

  const scheduleReset = () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setLocalStatus("idle"), ADMIN_ACTION_FEEDBACK_MS);
  };

  const handleClick: React.MouseEventHandler<HTMLButtonElement> = event => {
    if (!resolvedOnClick || resolvedLoading) return;
    const result = (resolvedOnClick as (event: React.MouseEvent<HTMLButtonElement>) => unknown)(event);
    if (!isPromiseLike(result)) return;
    setLockedWidth(innerRef.current?.offsetWidth ?? null);
    setLocalStatus("idle");
    setActionLoading(true);
    result.then(
      () => {
        setActionLoading(false);
        if (feedback) { setLocalStatus("success"); scheduleReset(); }
      },
      () => {
        setActionLoading(false);
        if (feedback) { setLocalStatus("error"); scheduleReset(); }
      },
    );
  };

  // Reserva a largura do maior estado (normal, carregando, confirmado): empilha os
  // conteúdos na mesma célula do grid e deixa só o ativo visível, sem salto de layout.
  const reserveStates = loadingText != null || feedback || status !== undefined;
  const statusContent = resolvedStatus === "success"
    ? <><Check size={16} aria-hidden="true" className="shrink-0 [animation:uw-check-pop_var(--motion-duration-state)_var(--motion-ease-out)_both]" /><span>{successText ?? "Concluído"}</span></>
    : resolvedStatus === "error"
    ? <><AlertCircle size={16} aria-hidden="true" className="shrink-0 [animation:uw-check-pop_var(--motion-duration-state)_var(--motion-ease-out)_both]" /><span>{errorText ?? "Não concluído"}</span></>
    : null;

  return <button
    {...buttonProps}
    ref={setRefs}
    type={type}
    onClick={handleClick}
    disabled={disabled || resolvedLoading}
    aria-busy={resolvedLoading || buttonProps["aria-busy"] === true ? true : undefined}
    title={buttonProps.title ?? buttonProps["aria-label"] ?? ariaLabel ?? (isCloseAction ? "Fechar" : mobileBackOnly ? String(children).trim() : undefined)}
    aria-label={buttonProps["aria-label"] ?? ariaLabel ?? (isCloseAction ? "Fechar" : mobileBackOnly ? String(children).trim() : undefined)}
    data-admin-back-action={mobileBackOnly ? "true" : undefined}
    data-admin-button-variant={effectiveVariant}
    data-admin-state-action={pauseOrDeactivate ?? undefined}
    data-admin-loading={resolvedLoading ? "true" : undefined}
    data-admin-has-spinner={resolvedLoading ? "true" : undefined}
    data-admin-status={showStatus ? resolvedStatus : undefined}
    style={lockedWidth ? { ...style, minWidth: lockedWidth } : style}
    className={cn(
      "inline-flex min-w-0 max-w-full cursor-default items-center justify-center overflow-hidden whitespace-nowrap rounded-lg bg-clip-padding font-bold motion-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-default disabled:opacity-50",
      variants[effectiveVariant],
      sizes[size],
      mobileBackOnly && "max-sm:!h-10 max-sm:!w-[72px] max-sm:!min-w-[72px] max-sm:!shrink-0 max-sm:!px-0",
      resolvedLoading && "[&_svg]:hidden",
      resolvedStatus === "success" && "!border-[var(--admin-success-border)] !bg-[var(--admin-success-surface)] !bg-none !text-[var(--admin-success-text)]",
      resolvedStatus === "error" && "!border-[var(--admin-error-border)] !bg-[var(--admin-error-surface)] !bg-none !text-[var(--admin-error-text)]",
      className,
    )}
  >
    {reserveStates
      ? (() => {
        const activeState = resolvedLoading ? "loading" : resolvedStatus === "idle" ? "idle" : resolvedStatus;
        const cells: Array<[string, React.ReactNode]> = [
          ["idle", renderedChildren],
          ["loading", <><ButtonLoadingSpinner />{loadingText ?? renderedChildren}</>],
        ];
        if (feedback || status !== undefined) cells.push(["success", <><Check size={16} aria-hidden="true" className="shrink-0" /><span>{successText ?? "Concluído"}</span></>]);
        if (activeState === "error") cells.push(["error", statusContent]);
        return <span className="inline-grid min-w-0 items-center justify-items-center gap-[inherit]">
          {cells.map(([key, node]) => <span key={key} aria-hidden={activeState === key ? undefined : true}
            className={cn("col-start-1 row-start-1 inline-flex min-w-0 items-center justify-center gap-[inherit]", activeState !== key && "invisible")}>
            {activeState === key && key !== "idle" && key !== "loading" ? statusContent : node}
          </span>)}
        </span>;
      })()
      : resolvedLoading ? <><ButtonLoadingSpinner />{loadingText ?? renderedChildren}</> : statusContent ?? renderedChildren}
  </button>;
});

/** Gatilho de ações rápidas compartilhado pelas listas do CRM (OS, pedidos e orçamentos). */
export const AdminRowActionsTrigger = React.forwardRef<HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function AdminRowActionsTrigger({ label, className, onClick, ...props }, ref) {
  return <button {...props} ref={ref} type="button"
    aria-label={label} title="Ações rápidas"
    onClick={event => { event.stopPropagation(); onClick?.(event); }}
    className={cn(
      "inline-flex h-9 w-9 shrink-0 items-center justify-center bg-transparent text-foreground motion-press hover:opacity-65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
      className,
    )}>
    <MoreVertical size={17}/>
  </button>;
});

type AdminIconButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  variant?: "secondary" | "tertiary" | "quaternary" | "success" | "warning" | "danger" | "ghost";
  ariaLabel?: string;
  loading?: boolean;
};

export const AdminIconButton = React.forwardRef<HTMLButtonElement, AdminIconButtonProps>(function AdminIconButton({
  children,
  variant = "secondary",
  type = "button",
  ariaLabel,
  title,
  className = "",
  loading = false,
  disabled,
  onClick,
  ...buttonProps
}, ref) {
  const pageClose = React.useContext(AdminPageCloseContext);
  const resolvedOnClick = pageClose && onClick && onClick === (pageClose.onClose as unknown as typeof onClick)
    ? (pageClose.requestClose as unknown as typeof onClick)
    : onClick;
  const [actionLoading, setActionLoading] = React.useState(false);
  const resolvedLoading = loading || actionLoading;
  const variants = {
    secondary: "border border-border bg-card text-muted-foreground hover:bg-muted hover:text-primary",
    tertiary: "admin-action-blue-outline border hover:bg-primary/5",
    quaternary: "admin-action-red-outline border",
    success: "admin-action-success border",
    warning: "admin-action-warning border",
    danger: "admin-semantic-error border hover:brightness-95",
    ghost: "border border-transparent bg-transparent text-muted-foreground hover:bg-muted hover:text-primary",
  };
  const rawLabel = String(buttonProps["aria-label"] ?? ariaLabel ?? title ?? "").trim();
  const normalizedLabel = rawLabel.toLocaleLowerCase("pt-BR");
  // Ações de edição usam o terceiro estilo do CRM em todas as telas que
  // compartilham o botão de ícone, independentemente do módulo.
  const editAction = /^editar(?:\s|$)/i.test(normalizedLabel);
  const activeStateAction = normalizedLabel.startsWith("inativar") || normalizedLabel.startsWith("desativar")
    ? "deactivate"
    : normalizedLabel.startsWith("ativar")
      ? "activate"
      : null;
  const pauseAction = pauseOrDeactivateAction(normalizedLabel) === "pause" ? "pause" : null;
  const effectiveVariant = activeStateAction === "deactivate" ? "warning" : activeStateAction === "activate" ? "success" : pauseAction ? "warning" : editAction ? "tertiary" : variant;
  const resolvedLabel = activeStateAction === "deactivate"
    ? rawLabel.replace(/^(desativar|inativar)/i, "Inativar")
    : activeStateAction === "activate"
      ? rawLabel.replace(/^ativar/i, "Ativar")
      : rawLabel;


  const handleClick: React.MouseEventHandler<HTMLButtonElement> = event => {
    if (!resolvedOnClick || resolvedLoading) return;
    const result = (resolvedOnClick as (event: React.MouseEvent<HTMLButtonElement>) => unknown)(event);
    if (!isPromiseLike(result)) return;
    setActionLoading(true);
    result.then(
      () => setActionLoading(false),
      () => setActionLoading(false),
    );
  };

  return <button
    {...buttonProps}
    ref={ref}
    type={type}
    onClick={handleClick}
    disabled={disabled || resolvedLoading}
    aria-busy={resolvedLoading || buttonProps["aria-busy"] === true ? true : undefined}
    aria-label={activeStateAction ? resolvedLabel : (buttonProps["aria-label"] ?? ariaLabel ?? title)}
    title={activeStateAction ? resolvedLabel : (title ?? buttonProps["aria-label"] ?? ariaLabel)}
    data-admin-loading={resolvedLoading ? "true" : undefined}
    data-admin-icon-button-variant={effectiveVariant}
    data-admin-state-action={activeStateAction ?? pauseAction ?? undefined}
    data-admin-has-spinner={resolvedLoading ? "true" : undefined}
    className={cn(
      "inline-flex h-9 w-9 cursor-default items-center justify-center overflow-hidden rounded-lg bg-clip-padding motion-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-default disabled:opacity-40",
      variants[effectiveVariant],
      className,
    )}
  >
    {resolvedLoading
      ? <ButtonLoadingSpinner />
      : activeStateAction === "deactivate"
        ? <Pause size={15} />
        : activeStateAction === "activate"
          ? <Play size={15} />
          : children}
  </button>;
});

export function AdminCard({ className = "", children, square = false }: { className?: string; children: React.ReactNode; square?: boolean }) {
  return <div className={cn(
    "admin-card-surface min-w-0 max-w-full overflow-hidden break-words border border-border bg-card text-card-foreground shadow-[var(--admin-panel-shadow)]",
    square ? "rounded-none" : "rounded-xl has-[table]:rounded-none has-[.admin-card-header]:rounded-none",
    "[&_table]:w-full [&_table]:text-sm [&_table]:tabular-nums",
    "[&_thead]:border-b [&_thead]:border-border [&_thead]:bg-[var(--admin-panel-heading)] [&_thead]:text-[10px] [&_thead]:font-bold [&_thead]:uppercase [&_thead]:tracking-[0.06em] [&_thead]:text-muted-foreground",
    "[&_th]:px-4 [&_th]:py-3",
    "[&_tbody]:divide-y [&_tbody]:divide-border",
    "[&_tbody>tr]:cursor-default [&_tbody>tr]:transition-colors [&_tbody>tr:hover]:bg-[var(--admin-table-hover)]",
    "[&_td]:px-4 [&_td]:py-3.5",
    className,
  )}>{children}</div>;
}

export function AdminCardHeader({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("admin-card-header bg-[var(--admin-panel-heading)] flex min-h-14 min-w-0 items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5", className)}>{children}</div>;
}

export function AdminCardToolbar({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("flex min-h-14 min-w-0 flex-col gap-3 border-b border-border bg-card px-4 py-3.5 sm:flex-row sm:items-center sm:px-5", className)}>{children}</div>;
}

export function AdminCardContent({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("min-w-0 p-4 sm:p-5", className)}>{children}</div>;
}

export function AdminStickyToolbar({ className = "", children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div
    {...props}
    data-admin-sticky-toolbar="true"
    className={cn(
      "sticky bottom-0 z-20 flex min-w-0 items-center justify-between gap-3 border-t border-primary bg-card px-4 py-4 text-card-foreground sm:justify-start sm:px-5",
      className,
    )}
  ><AdminStickyToolbarContext.Provider value={true}>{children}</AdminStickyToolbarContext.Provider></div>;
}

export function AdminSegmentedControl<T extends string>({
  value,
  options,
  onChange,
  disabled,
  className,
  ariaLabel,
  tabs = false,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (nextValue: T) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  /** Troca a semântica de botões alternados (aria-pressed) por abas (tablist/tab). */
  tabs?: boolean;
}) {
  const indicator = useSlidingIndicator<HTMLDivElement>(value);
  return <div ref={indicator.containerRef} data-segmented-sliding="true" role={tabs ? "tablist" : "group"} aria-label={ariaLabel} className={cn("relative grid min-w-0 gap-0.5 rounded-lg border border-border bg-card p-0.5", className)}>
    <SlidingIndicator rect={indicator.rect} ready={indicator.ready} axis="box" className="rounded-lg border border-[var(--admin-selected-border,var(--primary))] bg-[var(--admin-selected-surface,var(--primary-soft))]" />
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        disabled={disabled}
        {...(tabs ? { role: "tab", "aria-selected": value === option.value } : { "aria-pressed": value === option.value })}
        data-indicator-active={value === option.value ? "true" : undefined}
        onClick={() => onChange(option.value)}
        className={cn(
          "admin-segment-control cursor-default rounded-lg border border-transparent relative z-[1] px-3 py-2 text-xs font-semibold tracking-wide motion-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-inset",
          value === option.value ? "bg-primary-soft text-primary border-primary" : "bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
          disabled && "cursor-default opacity-70",
        )}
      >
        {option.label}
      </button>
    ))}
  </div>;
}

export function AdminDialog({
  open,
  onClose,
  title,
  titleAccessory,
  description,
  children,
  footer,
  headerActions,
  className,
  bodyClassName,
  draggable = false,
  floating = false,
  showOverlay = true,
  coverShell = false,
  modal,
  footerClassName,
  nestedScrollAssist = false,
  bodyRef,
  minimizable = true,
  minimizedTitle: minimizedTitleOverride,
  minimizedDescription,
  closable = true,
  hideHeader = false,
  preparing = false,
  preparingKey,
  preparingText = "Preparando informações...",
  preparingError,
  onRetryPreparing,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  titleAccessory?: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  headerActions?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Permite deslocar a janela pelo cabeçalho, com limites da viewport (desktop). */
  draggable?: boolean;
  /** Desktop windows share focus and pointer access; mobile keeps modal behavior. */
  floating?: boolean;
  /** Para janelas sobre outra já aberta, sem uma segunda camada escura. */
  showOverlay?: boolean;
  /** Escurece também o cabeçalho global, quando a janela exige foco integral. */
  coverShell?: boolean;
  /** Janelas secundárias dentro de outro diálogo não instalam outro bloqueio de scroll. */
  modal?: boolean;
  footerClassName?: string;
  /** Permite rolar o segundo modal mesmo quando a janela pai bloqueia wheel no portal. */
  nestedScrollAssist?: boolean;
  bodyRef?: React.Ref<HTMLDivElement>;
  minimizable?: boolean;
  minimizedTitle?: string;
  minimizedDescription?: React.ReactNode;
  closable?: boolean;
  hideHeader?: boolean;
  /** Exibe preparação apenas se há dependência de consulta real. */
  preparing?: boolean;
  /** Identifica o registro para repetir a preparação apenas ao trocar de entidade. */
  preparingKey?: string | number | null;
  /** Compatibilidade com chamadas existentes; mudanças de etapa são instantâneas. */
  transitionKey?: string | number | null;
  /** Compatibilidade: todos os AdminDialog já são instantâneos. */
  disableAnimation?: boolean;
  preparingText?: string;
  preparingError?: string | null;
  onRetryPreparing?: () => void;
}) {
  // Não esconder o modal novamente em refetch de filtros após a primeira abertura.
  // Ao trocar para outra entidade, começa um novo ciclo de preparação.
  const preparationRef = React.useRef<{ key: string | number | null | undefined; ready: boolean }>({
    key: preparingKey, ready: false,
  });
  if (!open || preparationRef.current.key !== preparingKey) {
    preparationRef.current = { key: preparingKey, ready: false };
  }
  if (open && !preparing && !preparingError) preparationRef.current.ready = true;
  const showPreparation = !preparationRef.current.ready && (preparing || Boolean(preparingError));
  const minimizedTitle = minimizedTitleOverride ?? (typeof title === "string" ? title : "Janela administrativa");
  const effectiveMinimizedDescription = minimizedDescription ?? (typeof description === "string" ? description : undefined);
  const [browserBottomInset, setBrowserBottomInset] = React.useState(0);
  const [desktopWindow, setDesktopWindow] = React.useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches);
  React.useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const update = () => setDesktopWindow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const floatingDesktop = floating && desktopWindow;
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const [dialogNode, setDialogNode] = React.useState<HTMLDivElement | null>(null);
  const attachDialogContent = React.useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    setDialogNode(node);
  }, []);
  // Aberta sobre outra janela, nunca fica maior que ela. Janelas flutuantes são
  // independentes e coverShell pede a tela inteira: as duas ficam fora da regra.
  useIsomorphicLayoutEffect(() => {
    if (!open || !dialogNode || floatingDesktop || coverShell) return;
    return fitNestedAdminDialog(dialogNode);
  }, [open, dialogNode, floatingDesktop, coverShell, showPreparation, className]);
  // Use native mouse events and write directly to the actual Radix portal.
  // React state/CSS translations were repeatedly blocked by global modal rules.
  const dragHeaderRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open || !draggable) return;
    const header = dragHeaderRef.current;
    const node = dialogNode;
    if (!header || !node) return;
    if (floatingDesktop) activateAdminFloatingDialog(node);

    let drag: { x: number; y: number; left: number; top: number; width: number; height: number } | null = null;
    const position = (left: number, top: number) => {
      const bounds = drag ?? node.getBoundingClientRect();
      const next = clampAdminDialogPosition({ left, top, width: bounds.width, height: bounds.height,
        viewportWidth: window.innerWidth, viewportHeight: window.innerHeight });
      // Inline !important wins over the CRM global top !important.
      node.style.setProperty("left", `${next.left}px`, "important");
      node.style.setProperty("top", `${next.top}px`, "important");
      node.style.setProperty("translate", "none", "important");
      node.style.setProperty("transform", "none", "important");
    };
    const onMove = (event: MouseEvent) => {
      if (!drag) return;
      position(drag.left + event.clientX - drag.x, drag.top + event.clientY - drag.y);
      if (event.cancelable) event.preventDefault();
    };
    const stopDrag = () => {
      drag = null;
      header.style.removeProperty("cursor");
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("mouseup", stopDrag, true);
      window.removeEventListener("blur", stopDrag);
    };
    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || window.matchMedia("(max-width: 767px)").matches ||
          (event.target instanceof Element &&
            event.target.closest("button,a,input,textarea,select,[data-no-dialog-drag]"))) return;
      const bounds = node.getBoundingClientRect();
      node.style.setProperty("transition", "none", "important");
      node.style.setProperty("animation", "none", "important");
      header.style.cursor = "grabbing";
      if (floatingDesktop) activateAdminFloatingDialog(node);
      drag = {
        x: event.clientX, y: event.clientY, left: bounds.left, top: bounds.top,
        width: bounds.width, height: bounds.height,
      };
      position(bounds.left, bounds.top); // freeze position without jumping
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", stopDrag, true);
      window.addEventListener("blur", stopDrag);
      event.preventDefault();
    };
    const center = (event: MouseEvent) => {
      if (event.target instanceof Element &&
          event.target.closest("button,a,input,textarea,select,[data-no-dialog-drag]")) return;
      stopDrag();
      for (const property of ["left", "top", "translate", "transform"])
        node.style.removeProperty(property);
    };
    header.addEventListener("mousedown", onMouseDown, true);
    header.addEventListener("dblclick", center);
    const keepVisible = () => {
      if (window.matchMedia("(max-width: 767px)").matches) {
        stopDrag();
        for (const property of ["left", "top", "translate", "transform", "transition", "animation"])
          node.style.removeProperty(property);
      } else if (node.style.left) {
        const bounds = node.getBoundingClientRect();
        if (drag) { drag.width = bounds.width; drag.height = bounds.height; }
        position(bounds.left, bounds.top);
      }
    };
    window.addEventListener("resize", keepVisible);
    const sizeObserver = new ResizeObserver(keepVisible);
    sizeObserver.observe(node);
    return () => {
      stopDrag();
      header.removeEventListener("mousedown", onMouseDown, true);
      header.removeEventListener("dblclick", center);
      window.removeEventListener("resize", keepVisible);
      sizeObserver.disconnect();
      for (const property of ["left", "top", "translate", "transform", "transition", "animation", "z-index"])
        node.style.removeProperty(property);
    };
  }, [open, draggable, dialogNode, floatingDesktop]);

  const scrollNestedDialog = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!nestedScrollAssist) return;
    const body = event.currentTarget;
    if (body.scrollHeight <= body.clientHeight + 1 || !event.deltaY) return;
    // Visualizadores consomem a roda para zoom; nunca antecipar a rolagem
    // do modal sobre esses gestos, inclusive em uma janela aninhada.
    if (event.target instanceof Element && event.target.closest("[data-wheel-zoom]")) return;
    // Campos com rolagem propria devem continuar recebendo o gesto.
    let target = event.target instanceof HTMLElement ? event.target : null;
    while (target && target !== body) {
      if (target.scrollHeight > target.clientHeight + 1 &&
          /auto|scroll/.test(window.getComputedStyle(target).overflowY)) return;
      target = target.parentElement;
    }
    // O Radix do dialog pai pode cancelar a rolagem nativa dos portais
    // aninhados. Aplicar o delta diretamente mantém o formulário navegável.
    event.stopPropagation();
    if (event.cancelable) event.preventDefault();
    body.scrollTop += event.deltaY;
  };
  // O conteúdo mantém a mesma janela, sem interpolação de tamanho entre etapas.

  React.useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia("(max-width: 767px)");
    const touch = window.matchMedia("(pointer: coarse)");
    const update = () => {
      // The mobile keyboard overlays the dialog. Do not use its height
      // or viewport pan as a layout inset: this shrinks the body and
      // pulls the footer up. Let the browser pan to the focused field.
      const measuredInset = !mobile.matches && !touch.matches && viewport
        ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
        : 0;
      setBrowserBottomInset(resolveAdminBrowserBottomInset(measuredInset, mobile.matches));
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    mobile.addEventListener("change", update);
    touch.addEventListener("change", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      mobile.removeEventListener("change", update);
      touch.removeEventListener("change", update);
    };
  }, [open]);

  const activateWindow = (event: React.SyntheticEvent<HTMLDivElement>) => {
    if (floatingDesktop && event.target instanceof Element &&
        event.target.closest('[data-admin-dialog-content="true"]') === event.currentTarget)
      activateAdminFloatingDialog(event.currentTarget);
  };
  return <Dialog open={open} modal={floatingDesktop ? false : modal} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
    <DialogContent
      ref={attachDialogContent}
      showClose={false}
      showOverlay={floatingDesktop ? false : showOverlay}
      showMinimizeControl={false}
      minimizable={minimizable}
      minimizedTitle={minimizedTitle}
      minimizedDescription={effectiveMinimizedDescription}
      overlayClassName={cn("admin-dialog-overlay", "admin-dialog-motion", coverShell && "admin-dialog-cover-shell")}
      onPointerDownOutside={preventAdminDialogOutsideInteraction}
      onInteractOutside={preventAdminDialogOutsideInteraction}
      onEscapeKeyDown={event => {
        // An inline media layer owns Escape until it closes; do not also close its parent.
        if (contentRef.current?.querySelector('[data-crm-media-overlay="true"]')) event.preventDefault();
      }}
      data-admin-dialog-content="true"
      data-admin-dialog-state={showPreparation ? "preparing" : "ready"}
      data-admin-dialog-draggable={draggable ? "true" : undefined}
      data-admin-dialog-floating={floatingDesktop ? "true" : undefined}
      onPointerDownCapture={activateWindow}
      onFocusCapture={activateWindow}
      style={{
        "--admin-browser-bottom-inset": `${browserBottomInset}px`,
        "--admin-browser-bottom-half-inset": `${Math.round(browserBottomInset / 2)}px`,
      } as React.CSSProperties}
      className={cn(
        "admin-crm z-[150] flex max-h-[calc(100dvh-1.5rem)] max-w-lg flex-col gap-0 overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl [&:has([data-crm-media-overlay])]:!outline-none [&:has([data-crm-media-overlay])]:!ring-0",
        showPreparation ? "w-[min(32rem,calc(100vw-1.5rem))] max-w-xl" : className,
        "admin-dialog-motion",
      )}
    >
      {hideHeader
        ? <DialogTitle className="sr-only">{title || "Janela administrativa"}</DialogTitle>
        : (title || description || onClose) && <div
          ref={dragHeaderRef}
          data-admin-dialog-drag-handle={draggable ? "true" : undefined}
          className={cn("flex min-w-0 shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4", draggable && "md:cursor-grab md:active:cursor-grabbing md:select-none md:touch-none")}
          title={draggable ? "Segure e arraste para mover. Duplo clique para centralizar." : undefined}
        >
        <div className="min-w-0 flex-1">
          {title ? <div className="flex items-center gap-2">
            {draggable && <GripHorizontal size={17} aria-hidden="true"
              className="pointer-events-none shrink-0 text-muted-foreground" />}
            <DialogTitle className="break-words text-base font-bold text-foreground">{title}</DialogTitle>
            {!showPreparation && titleAccessory}
          </div> : <DialogTitle className="sr-only">Janela administrativa</DialogTitle>}
          {description && <DialogDescription className="mt-1 break-words text-sm leading-relaxed text-muted-foreground">{description}</DialogDescription>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!showPreparation && headerActions}
          {minimizable && <DialogMinimizeButton title={minimizedTitle} description={effectiveMinimizedDescription} />}
          {closable && <AdminIconButton ariaLabel="Fechar" onClick={onClose} className="shrink-0" variant="secondary" data-admin-modal-control="true"><X size={15} /></AdminIconButton>}
        </div>
      </div>}
      {!description && <DialogDescription className="sr-only">Conteúdo e ações da janela {minimizedTitle}.</DialogDescription>}
      <div
        ref={bodyRef}
        onWheelCapture={nestedScrollAssist && !floatingDesktop ? scrollNestedDialog : undefined}
        data-admin-dialog-preparing={showPreparation ? "true" : undefined}
        data-admin-dialog-ready={!showPreparation ? "true" : undefined}
        className={cn(
          "min-h-0 min-w-0 flex-1 overflow-y-auto p-5",
          "[&:has(>_[data-admin-loading-state])]:flex [&:has(>_[data-admin-loading-state])]:items-center [&:has(>_[data-admin-loading-state])]:justify-center",
          !showPreparation && bodyClassName,
        )}
      >
        {showPreparation && <div
          role={preparingError ? "alert" : "status"}
          aria-live="polite"
          aria-busy={!preparingError}
          className="flex min-h-[260px] flex-col items-center justify-center gap-3 px-3 py-6 text-center"
        >
          {preparingError
            ? <>
                <AlertCircle size={23} className="text-destructive" aria-hidden="true" />
                <p className="text-sm font-semibold text-destructive">{preparingError}</p>
                {onRetryPreparing && <BtnPrimary onClick={onRetryPreparing}>Tentar novamente</BtnPrimary>}
              </>
            : <>
                <p className="text-sm font-semibold text-muted-foreground">{preparingText}</p>
                <span className="text-primary"><LoadingSpinner size="md" /></span>
              </>}
        </div>}
        {/* Não remonta os filhos: consultas e formulários permanecem na mesma árvore. */}
        <div className={showPreparation ? "hidden" : "contents"} aria-hidden={showPreparation ? true : undefined}>
          {children}
        </div>
      </div>
      {!showPreparation && footer && <div data-admin-dialog-footer="true" className={cn("flex shrink-0 flex-wrap items-center justify-end gap-2 [&>div]:max-w-full [&>div.flex:not(.flex-col):not(.flex-col-reverse)]:justify-end border-t border-border bg-muted/60 px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] md:py-4", footerClassName)}><AdminDialogDismissContext.Provider value={onClose}>{footer}</AdminDialogDismissContext.Provider></div>}
    </DialogContent>
  </Dialog>;
}

/**
 * Modal Menu: navegação entre telas na mesma janela, retorno no título.
 * O consumidor reinicia o fluxo ao abrir, nunca durante o fechamento.
 */
export function AdminModalMenu({ viewKey, onBack, navigationBusy = false, title, open, bodyRef, onClose, ...props }:
  React.ComponentProps<typeof AdminDialog> & {
    viewKey: string; onBack?: () => void; navigationBusy?: boolean;
  }) {
  const localBody = React.useRef<HTMLDivElement | null>(null);
  const attachBody = React.useCallback((node: HTMLDivElement | null) => {
    localBody.current = node;
    if (typeof bodyRef === "function") bodyRef(node);
    else if (bodyRef) (bodyRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
  }, [bodyRef]);
  useIsomorphicLayoutEffect(() => {
    if (open && localBody.current) localBody.current.scrollTop = 0;
  }, [open, viewKey]);
  const current = { props, title, onBack, navigationBusy };
  const lastOpenView = React.useRef(current);
  useIsomorphicLayoutEffect(() => { if (open) lastOpenView.current = current; });
  // Radix retains content during exit animation. Freeze the last committed screen
  // even if a caller resets its navigation in the same event as onClose.
  const view = open ? current : lastOpenView.current;
  return <AdminDialog {...view.props} open={open} onClose={onClose} bodyRef={attachBody}
    minimizedTitle={view.props.minimizedTitle ?? (typeof view.title === "string" ? view.title : undefined)}
    title={<span className="flex min-w-0 items-center gap-2">
      {view.onBack && <AdminIconButton variant="secondary" ariaLabel="Voltar" disabled={view.navigationBusy} onClick={view.onBack}><ChevronLeft size={18}/></AdminIconButton>}
      <span className="min-w-0 break-words">{view.title}</span>
    </span>} />;
}

export function AdminPage({ open, onClose, title, subtitle, titleVariant = "default", breadcrumb, children, maxW = "max-w-6xl", fullPage = false, closing = false, smoothMotion = false, disableAnimation = false }: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  titleVariant?: "default" | "order-number";
  breadcrumb: string;
  children: React.ReactNode;
  maxW?: string;
  fullPage?: boolean;
  closing?: boolean;
  smoothMotion?: boolean;
  disableAnimation?: boolean;
}) {
  const setPage = React.useContext(AdminPageContext)?.setPage;
  const onCloseRef = React.useRef(onClose);
  const closeTimerRef = React.useRef<number | null>(null);
  const closingRef = React.useRef(false);
  const [internalClosing, setInternalClosing] = React.useState(false);
  const [browserBottomInset, setBrowserBottomInset] = React.useState(0);
  onCloseRef.current = onClose;
  const stableOnClose = React.useCallback(() => onCloseRef.current(), []);
  const requestClose = React.useCallback(() => {
    if (closingRef.current) return;
    if (!smoothMotion || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      closingRef.current = true;
      stableOnClose();
      return;
    }
    closingRef.current = true;
    setInternalClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      stableOnClose();
    }, 150);
  }, [smoothMotion, stableOnClose]);

  // Sincronize cabeçalho/rota antes do próximo paint: evita um frame com o
  // título antigo ou vazio ao alternar OS > Documentos > OS.
  React.useLayoutEffect(() => {
    if (!open) {
      closingRef.current = false;
      setInternalClosing(false);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      return;
    }
    setPage?.({ breadcrumb, title, subtitle, titleVariant, onBack: requestClose });
    // Não fechar a página por trás quando Escape é usado para fechar um modal
    // (incluindo os diálogos minimizáveis) ou quando outro componente já tratou a tecla.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat) return;
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
      requestClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      setPage?.(current => current?.onBack === requestClose ? null : current);
    };
  }, [open, breadcrumb, title, subtitle, titleVariant, requestClose, setPage]);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    if (!viewport) {
      setBrowserBottomInset(0);
      return;
    }

    const updateBottomInset = () => {
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setBrowserBottomInset(Math.min(110, Math.round(inset)));
    };

    updateBottomInset();
    viewport.addEventListener("resize", updateBottomInset);
    viewport.addEventListener("scroll", updateBottomInset);
    window.addEventListener("resize", updateBottomInset);

    return () => {
      viewport.removeEventListener("resize", updateBottomInset);
      viewport.removeEventListener("scroll", updateBottomInset);
      window.removeEventListener("resize", updateBottomInset);
    };
  }, [open]);

  if (!open) return null;
  const isClosing = closing || internalClosing;
  const legacyCompactWidths = new Set(["max-w-xl", "max-w-2xl", "max-w-3xl"]);
  const resolvedMaxW = legacyCompactWidths.has(maxW) ? "max-w-6xl" : maxW;
  return <AdminPageCloseContext.Provider value={{ onClose, requestClose }}><div
    className={cn(
      "admin-page-mobile-safe absolute inset-0 z-[35] bg-background text-foreground motion-reduce:animate-none",
      disableAnimation
        ? "!animate-none !transition-none"
        : isClosing
          ? "pointer-events-none animate-out fade-out duration-150 ease-out"
          : smoothMotion
            ? "animate-in fade-in duration-150 ease-out"
            : "motion-reduce:animate-none",
    )}
    role="main"
    aria-label={title}
    style={{ "--admin-browser-bottom-inset": `${browserBottomInset}px` } as React.CSSProperties}
  >
    {!fullPage && <button type="button" onClick={requestClose} aria-label="Fechar" className="absolute right-4 top-4 z-10 cursor-default rounded-lg border border-border bg-card p-2 text-muted-foreground hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2"><X size={16} /></button>}
    <div className={cn("mx-auto w-full min-w-0 p-4 sm:p-6 lg:p-8", resolvedMaxW)}>{children}</div>
  </div></AdminPageCloseContext.Provider>;
}

/** Estado sem conteúdo padronizado para qualquer seção do CRM.
 * Centraliza a mensagem nos dois eixos, sem criar uma nova caixa ou ícone
 * e sem alterar o alinhamento de registros que efetivamente existem.
 */
export function AdminSectionEmpty({
  children,
  className = "",
  compact = false,
}: {
  children: React.ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return <div
    data-admin-section-empty="true"
    role="status"
    className={cn(
      "flex w-full min-w-0 flex-col items-center justify-center px-3 text-center text-xs leading-relaxed text-muted-foreground",
      compact ? "min-h-16 py-3" : "min-h-24 py-6",
      className,
    )}
  >{children}</div>;
}

export function Section({
  title,
  description,
  actions,
  children,
  emptyMessage,
  flush = false,
  className = "",
  contentClassName = "",
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  /** Centraliza estados vazios com o mesmo padrão em todas as seções do CRM. */
  emptyMessage?: React.ReactNode;
  flush?: boolean;
  className?: string;
  contentClassName?: string;
}) {
  return <AdminCard square className={className}>
    <AdminCardHeader>
      <div className="min-w-0 flex-1">
        <h3 className="break-words text-xs font-black uppercase leading-tight tracking-[0.12em] text-foreground">{title}</h3>
        {description && <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {actions && (
        <div className="flex shrink-0 items-center justify-end gap-2 [&_button]:!h-9 [&_button]:!min-h-9 [&_button]:!w-9 [&_button]:!min-w-9 [&_button]:!justify-center [&_button]:!gap-0 [&_button]:!px-0 [&_button]:!text-[0px] md:[&_button]:!w-auto md:[&_button]:!min-w-0 md:[&_button]:!gap-1.5 md:[&_button]:!px-3 md:[&_button]:!text-xs">
          {actions}
        </div>
      )}
    </AdminCardHeader>
    <AdminCardContent className={cn(flush ? "p-0 sm:p-0" : "", contentClassName)}>{emptyMessage ? <AdminSectionEmpty>{emptyMessage}</AdminSectionEmpty> : children}</AdminCardContent>
  </AdminCard>;
}

export function PageHeader({ title, subtitle, eyebrow, actions, className = "" }: { title: React.ReactNode; subtitle?: React.ReactNode; eyebrow?: string; actions?: React.ReactNode; className?: string }) {
  const onBack = React.useContext(AdminBackContext);
  return (
    <header className={cn("admin-page-header flex min-w-0 flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between", className)}>
      <div className="min-w-0 flex-1">
        {eyebrow && <p className="mb-1 break-words text-[10px] font-black uppercase tracking-[0.16em] text-primary">{eyebrow}</p>}
        <h1 className="break-words text-2xl font-bold leading-tight tracking-[-0.025em] text-foreground">{title}</h1>
        {subtitle && <p className="mt-1 max-w-3xl break-words text-sm leading-relaxed text-muted-foreground">{subtitle}</p>}
      </div>
      {(actions || onBack) && (
        <div className="flex min-w-0 flex-shrink-0 flex-wrap items-center gap-2">
          {onBack && <InternalBackButton onBack={onBack} inHeader />}
          {actions && (
            <div className="flex min-w-0 flex-wrap items-center gap-2 [&_button]:h-11 [&_button]:min-w-11 [&_button]:px-3 [&_button_svg]:h-[17px] [&_button_svg]:w-[17px] sm:[&_button]:px-4">
              {actions}
            </div>
          )}
        </div>
      )}
    </header>
  );
}

/** Cabeçalho das páginas de Operação: navegação e ação principal na mesma linha. */
export function OperationPageHeader({title, subtitle, actions, onBack, className = ""}: {
  title: React.ReactNode; subtitle?: string; actions?: React.ReactNode; onBack?: () => void; className?: string;
}) {
  const contextualBack = React.useContext(AdminBackContext);
  const back = onBack ?? contextualBack;
  return <header className={cn("admin-page-header flex min-w-0 items-start gap-3 border-b border-border pb-5", className)}>
    {back && <button type="button" onClick={back} aria-label="Voltar" title="Voltar" className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"><ChevronLeft size={20} aria-hidden="true" /></button>}
    <div className="min-w-0 flex-1">
      <h1 className="break-words text-xl font-bold leading-tight tracking-[-0.025em] text-foreground sm:text-2xl">{title}</h1>
      {subtitle && <p className="mt-1 max-w-3xl break-words text-sm leading-relaxed text-muted-foreground">{subtitle}</p>}
    </div>
    {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
  </header>;
}

/** Formulários mantêm as ações de confirmação, em fluxo normal, sem sobrepor conteúdo. */
export function OperationActionFooter({className = "", children, ...props}: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={cn("flex min-w-0 flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-4 sm:px-5",className)}>{children}</div>;
}

export function BtnPrimary({ children, onClick, disabled, loading = false, loadingText, type = "button", className = "" }: {
  children: React.ReactNode;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  loading?: boolean;
  loadingText?: React.ReactNode;
  type?: "button" | "submit";
  className?: string;
}) {
  return <AdminButton type={type} onClick={onClick} disabled={disabled} loading={loading} loadingText={loadingText} className={className}>{children}</AdminButton>;
}

export function BtnSecondary({ children, onClick, disabled, loading = false, loadingText, className = "" }: {
  children: React.ReactNode;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  loading?: boolean;
  loadingText?: React.ReactNode;
  className?: string;
}) {
  const lookupAction = typeof children === "string" && /^consultar(?:\s|$)/i.test(children.trim());
  return <AdminButton variant={lookupAction ? "tertiary" : "secondary"} onClick={onClick} disabled={disabled} loading={loading} loadingText={loadingText} className={className}>{children}</AdminButton>;
}

export function InternalBackButton({ onBack, inHeader = false }: { onBack: () => void; inHeader?: boolean }) {
  const contextualBack = React.useContext(AdminBackContext);
  const pageClose = React.useContext(AdminPageCloseContext);
  const resolvedBack = pageClose && onBack === pageClose.onClose ? pageClose.requestClose : onBack;
  if (!inHeader && contextualBack === onBack) return null;
  return <button type="button" onClick={resolvedBack} className="inline-flex cursor-default items-center gap-1.5 text-xs font-bold text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2"><ArrowLeft size={14} /> Voltar</button>;
}



