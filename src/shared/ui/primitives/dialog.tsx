"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Minimize2, XIcon } from "lucide-react";

import {
  useAdminDialogOwner,
  useOptionalAdminDialogManager,
} from "@/shared/ui/admin/AdminDialogManager";
import { cn } from "./utils";
import { usePortalContainer } from "./portal-container";
import { dialogSizingClass, resolveDialogModalMode } from "@/shared/ui/admin/admin-dialog-behavior.mjs";

type DialogRuntimeValue = {
  id: string;
  ownerKey: string;
  minimized: boolean;
  requestClose: () => void;
};

const DialogRuntimeContext = React.createContext<DialogRuntimeValue | null>(null);

function Dialog({
  open,
  defaultOpen,
  modal,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const manager = useOptionalAdminDialogManager();
  const unregisterDialog = manager?.unregisterDialog;
  const ownerKey = useAdminDialogOwner();
  const id = React.useId();
  const [internalOpen, setInternalOpen] = React.useState(Boolean(defaultOpen));
  const effectiveOpen = open ?? internalOpen;
  const managedTask = manager?.tasks.find(task => task.id === id);
  const minimized = Boolean(managedTask?.minimized);
  const isManaged = Boolean(managedTask);

  const commitOpenChange = React.useCallback((nextOpen: boolean) => {
    if (open === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  }, [open, onOpenChange]);

  const handleOpenChange = React.useCallback((nextOpen: boolean) => {
    // Ao restaurar outra janela, o gerenciador transforma esta em minimizada.
    // O Radix pode emitir um close quando o foco muda entre portais; esse close
    // não deve destruir a janela estacionada no dock.
    if (!nextOpen && minimized) return;
    commitOpenChange(nextOpen);
  }, [commitOpenChange, minimized]);

  React.useEffect(() => {
    if (!effectiveOpen) unregisterDialog?.(id);
  }, [effectiveOpen, id, unregisterDialog]);

  React.useEffect(() => () => {
    unregisterDialog?.(id);
  }, [id, unregisterDialog]);

  const runtime = React.useMemo<DialogRuntimeValue>(() => ({
    id,
    ownerKey,
    minimized,
    requestClose: () => commitOpenChange(false),
  }), [id, ownerKey, minimized, commitOpenChange]);

  return <DialogRuntimeContext.Provider value={runtime}>
    <DialogPrimitive.Root
      data-slot="dialog"
      {...props}
      // A janela minimizada permanece montada para preservar seus dados,
      // mas a raiz do Radix deve estar fechada para liberar o fundo.
      // Ao restaurar, abre de novo como modal completo: overlay + scroll lock.
      open={effectiveOpen && !minimized}
      modal={resolveDialogModalMode(isManaged, modal)}
      onOpenChange={handleOpenChange}
    />
  </DialogRuntimeContext.Provider>;
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  const container = usePortalContainer();
  return <DialogPrimitive.Portal data-slot="dialog-portal" container={container} {...props} />;
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

// forwardRef: o Presence do Radix precisa do elemento para aguardar a animação de saída.
const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(function DialogOverlay({
  className,
  ...props
}, forwardedRef) {
  return (
    <DialogPrimitive.Overlay
      ref={forwardedRef}
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className,
      )}
      {...props}
    />
  );
});

function useDialogMinimizeAction(title: string, description?: React.ReactNode) {
  const runtime = React.useContext(DialogRuntimeContext);
  const manager = useOptionalAdminDialogManager();

  return () => {
    if (!runtime || !manager) return;
    manager.pinDialog({
      id: runtime.id,
      ownerKey: runtime.ownerKey,
      title,
      description,
      onClose: runtime.requestClose,
    });
  };
}

function DialogMinimizeButton({
  title = "Janela minimizada",
  description,
  className,
}: {
  title?: string;
  description?: React.ReactNode;
  className?: string;
}) {
  const runtime = React.useContext(DialogRuntimeContext);
  const manager = useOptionalAdminDialogManager();
  const minimize = useDialogMinimizeAction(title, description);

  if (!runtime || !manager || runtime.minimized) return null;

  return <button
    type="button"
    onClick={minimize}
    data-admin-modal-control="true"
    className={cn(
      "inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
      className,
    )}
    aria-label={`Minimizar ${title}`}
    title="Minimizar"
  >
    <Minimize2 size={15} />
  </button>;
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    showClose?: boolean;
    showOverlay?: boolean;
    minimizable?: boolean;
    showMinimizeControl?: boolean;
    minimizedTitle?: string;
    minimizedDescription?: React.ReactNode;
    overlayClassName?: string;
  }
>(function DialogContent({
  className,
  children,
  showClose = true,
  showOverlay = true,
  minimizable,
  showMinimizeControl = true,
  minimizedTitle,
  minimizedDescription,
  overlayClassName,
  style,
  ...props
}, forwardedRef) {
  const isAdminDialog = typeof className === "string" && className.includes("admin-crm");
  const runtime = React.useContext(DialogRuntimeContext);
  const manager = useOptionalAdminDialogManager();
  const instant = isAdminDialog || Boolean(manager);
  const canMinimize = Boolean((minimizable ?? isAdminDialog) && runtime && manager);
  const fallbackTitle = typeof props["aria-label"] === "string" ? props["aria-label"] : "Janela minimizada";
  const dockTitle = minimizedTitle || fallbackTitle;
  const minimize = useDialogMinimizeAction(dockTitle, minimizedDescription);
  const minimizing = Boolean(canMinimize && runtime?.minimized);

  // Minimizar remove o diálogo na hora: o dock é o feedback.
  if (minimizing) return null;

  return (
    <DialogPortal data-slot="dialog-portal">
      {showOverlay && <DialogOverlay className={cn(isAdminDialog && "admin-dialog-overlay z-[140]", instant && "admin-dialog-motion", overlayClassName)} />}
      <DialogPrimitive.Content
        ref={forwardedRef}
        data-slot="dialog-content"
        data-admin-dialog-content={isAdminDialog ? "true" : undefined}
        className={cn(
          "bg-background fixed top-[50%] left-[50%] z-50 grid translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg duration-200 motion-reduce:animate-none",
          // Modais administrativos usam a transição curta tokenizada (design-tokens.css).
          instant
            ? "admin-dialog-motion"
            : "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=open]:slide-in-from-bottom-4",
          dialogSizingClass(isAdminDialog),
          isAdminDialog && "z-[150]",
          className,
        )}
        style={style}
        {...props}
      >
        {children}
        {canMinimize && showMinimizeControl && <button
          type="button"
          onClick={minimize}
          data-admin-modal-control="true"
          className={cn(
            "absolute top-4 inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
            "right-[3.75rem]",
          )}
          aria-label={`Minimizar ${dockTitle}`}
          title="Minimizar"
        >
          <Minimize2 size={15} />
        </button>}
        {showClose && <DialogPrimitive.Close data-admin-modal-control="true" aria-label="Fechar" title="Fechar" className="absolute top-4 right-4 inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none">
          <XIcon size={15} />
          <span className="sr-only">Fechar</span>
        </DialogPrimitive.Close>}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-none font-semibold", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogMinimizeButton,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
