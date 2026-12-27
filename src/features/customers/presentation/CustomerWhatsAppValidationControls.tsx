import { Check, Loader2, RotateCcw, Send, ShieldCheck, X } from "lucide-react";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import type { useCustomerWhatsAppValidation } from "../application/useCustomerWhatsAppValidation";

type Flow = ReturnType<typeof useCustomerWhatsAppValidation>;

// Mesmo botão acoplado do campo "Chave de acesso" da nota fiscal.
const ATTACHED = "flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-r-lg border border-primary bg-primary text-xs font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-45";
const ICON = "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-1 text-[11px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-default disabled:hover:bg-transparent";

/** `compact`: dentro de um campo estreito fica só o ícone (o texto continua no rótulo acessível). */
export function WhatsAppValidatedTag({ validatedAt, compact, label = "Validado" }: { validatedAt?: string | null; compact?: boolean; label?: string }) {
  return <span role="status" aria-label="WhatsApp validado pelo cliente"
    title={validatedAt ? "Validado pelo cliente em " + new Date(validatedAt).toLocaleString("pt-BR") : "Validado pelo cliente com código de segurança"}
    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-emerald-600/40 bg-emerald-500/15 px-1.5 py-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
    <ShieldCheck size={13} className="shrink-0" />
    <span className={compact ? "hidden @[19rem]:inline" : undefined}>{label}</span>
  </span>;
}

export function WhatsAppSendCodeButton({ flow, disabled }: { flow: Flow; disabled?: boolean }) {
  const offline = !flow.connected;
  const title = offline ? "WhatsApp da empresa desconectado: envio indisponível" : "Enviar código";
  return <span title={title} className="flex shrink-0">
    <button type="button" data-wa-validation-action="send" aria-label={title} aria-busy={flow.busy === "send" || undefined}
      disabled={disabled || offline || flow.busy !== ""} onClick={() => void flow.send()} className={ATTACHED + " min-w-[112px] whitespace-nowrap px-2.5"}>
      {flow.busy === "send" ? <Loader2 size={16} className="animate-spin" /> : <>Enviar código <Send size={14} className="shrink-0" /></>}
    </button>
  </span>;
}

export function WhatsAppValidationMessage({ error, notice }: { error?: string; notice?: string }) {
  if (error) return <p role="alert" className="mt-1 break-words text-[10px] font-semibold leading-relaxed text-red-600 dark:text-red-400">{error}</p>;
  return notice ? <p role="status" className="mt-1 break-words text-[10px] leading-relaxed text-muted-foreground">{notice}</p> : null;
}

/** O próprio campo de WhatsApp enquanto o código é digitado; o número original fica preservado no formulário. */
export function WhatsAppCodeInput({ flow, label, id, disabled }: { flow: Flow; label?: string; id?: string; disabled?: boolean }) {
  const verifying = flow.busy === "verify";
  const resending = flow.busy === "send";
  return <div className="min-w-0" data-customer-whatsapp-field="code">
    <div className="flex min-w-0 items-end">
      <div className="min-w-0 flex-1">
        <FInput
          id={id}
          label={label}
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={4}
          placeholder="Código de 4 dígitos"
          aria-label="Código de 4 dígitos"
          aria-invalid={Boolean(flow.error) || undefined}
          value={flow.code}
          disabled={disabled}
          readOnly={verifying}
          className="rounded-r-none border-r-0 !pr-20"
          onChange={(event: any) => flow.setCode(event.target.value)}
          onPaste={(event: any) => { event.preventDefault(); flow.setCode(event.clipboardData.getData("text")); }}
          onKeyDown={(event: any) => {
            if (event.key !== "Enter") return;
            // Enter valida o código sem enviar o formulário do cadastro ou da OS.
            event.preventDefault();
            event.stopPropagation();
            void flow.verify();
          }}
          rightAction={<div className="flex items-center">
            <button type="button" className={ICON} disabled={disabled || flow.busy !== "" || flow.resendIn > 0}
              aria-label={flow.resendIn > 0 ? `Reenviar disponível em ${flow.resendIn} segundos` : "Reenviar código"}
              title={flow.resendIn > 0 ? `Reenviar em ${flow.resendIn}s` : "Reenviar código"} onClick={() => void flow.send()}>
              {resending ? <Loader2 size={14} className="animate-spin" /> : flow.resendIn > 0 ? <span aria-hidden="true">{flow.resendIn}s</span> : <RotateCcw size={14} />}
            </button>
            <button type="button" className={ICON} disabled={verifying} aria-label="Cancelar validação" title="Cancelar e voltar ao número" onClick={flow.cancel}><X size={14} /></button>
          </div>}
        />
      </div>
      <button type="button" data-wa-validation-action="verify" aria-busy={verifying || undefined}
        disabled={disabled || flow.busy !== "" || flow.code.length !== 4} onClick={() => void flow.verify()} className={ATTACHED + " w-24"}>
        {verifying ? <Loader2 size={16} className="animate-spin" /> : <><Check size={14} /> Validar</>}
      </button>
    </div>
    <WhatsAppValidationMessage error={flow.error} notice={flow.notice} />
  </div>;
}
