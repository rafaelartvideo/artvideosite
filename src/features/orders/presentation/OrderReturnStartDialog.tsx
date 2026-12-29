import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CircleAlert, CircleHelp, RotateCcw } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { adminPath } from "@/features/admin-shell/admin-routes";
import { cn, formatPhone } from "@/shared/domain/formatters";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { INPUT } from "@/shared/ui/admin/AdminFormControls";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { useAuth } from "@/lib/auth";
import { useUnvalidatedWhatsAppGate } from "@/features/customers/application/useUnvalidatedWhatsAppGate";
import { createCreationDismissal } from "@/features/customers/domain/whatsapp-validation.mjs";
import { CustomerWhatsAppReadField } from "@/features/customers/presentation/CustomerWhatsAppReadField";
import { ORDER_CREATION_PROMPT, UnvalidatedWhatsAppPrompt } from "@/features/customers/presentation/UnvalidatedWhatsAppPrompt";
import { getOrderReturnCustomer } from "../infrastructure/orders-customer.repository";

type Eligibility = {
  eligible: boolean;
  reason: "valid" | "expired" | "no_certificate" | "not_started" | "not_closed" | "active_return";
  active_order_id?: string;
  warranty_starts_at?: string;
  warranty_expires_at?: string;
  warranty_label?: string;
};

function formatWarrantyDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "—";
  return value.slice(8, 10) + "/" + value.slice(5, 7) + "/" + value.slice(0, 4);
}

export function OrderReturnStartDialog({
  order, open, onClose, onStarted, mode = "return",
}: {
  order: any | null;
  open: boolean;
  onClose: () => void;
  onStarted?: () => void;
  mode?: "return" | "reopen";
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [loading, setLoading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [eligibilityRetry, setEligibilityRetry] = useState(0);
  const [checkedOrderId, setCheckedOrderId] = useState("");
  const orderId = String(order?.id || "");
  const isReopening = mode === "reopen";
  const { activeOrganizationId } = useAuth();
  const [showNumber, setShowNumber] = useState(false);
  const [whatsAppDismissal] = useState(createCreationDismissal);
  // Retorno e reabertura criam uma OS nova: a mesma confirmação da abertura vale aqui.
  const customer = useQuery({
    queryKey: ["orders", "return-customer", activeOrganizationId, orderId],
    queryFn: () => getOrderReturnCustomer(activeOrganizationId!, orderId),
    enabled: open && Boolean(activeOrganizationId && orderId),
    staleTime: 0,
    retry: false,
  });
  const whatsAppGate = useUnvalidatedWhatsAppGate({
    organizationId: activeOrganizationId,
    customerRef: customer.data?.id || null,
    phone: customer.data?.whatsapp,
    scope: "order",
    onGoToNumber: () => setShowNumber(true),
  });

  useEffect(() => {
    whatsAppDismissal.clear();
    whatsAppGate.dismiss();
    setShowNumber(false);
  }, [open, orderId]);

  useEffect(() => {
    if (!open || !orderId) return;
    if (isReopening) { setLoading(false); setEligibility(null); setReason(""); setError(""); return; }
    let active = true;
    setCheckedOrderId("");
    setEligibility(null);
    setError("");
    setReason("");
    setLoading(true);
    void supabase.rpc("check_service_order_return_eligibility_v1", { p_order_id: orderId })
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) throw queryError;
        setEligibility(data as Eligibility);
        setCheckedOrderId(orderId);
      })
      .catch(cause => { if (active) setError(systemErrorMessage(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, orderId, isReopening, eligibilityRetry]);

  if (!open || !order) return null;

  const process = async (kind: "return" | "new") => {
    if (loading || processing || (!eligibility && !isReopening)) return;
    if (reason.trim().length < 5) {
      setError("Informe o motivo do retorno com pelo menos 5 caracteres.");
      return;
    }
    if (kind === "return" && !eligibility?.eligible) return;
    if (kind === "new" && !isReopening && eligibility?.eligible) return;
    const record = customer.data;
    if (record && !whatsAppDismissal.matches(record.id, record.whatsapp)) {
      const choice = await whatsAppGate.confirm();
      if (choice === "cancel") return;
      if (choice === "dismissed") whatsAppDismissal.set(record.id, record.whatsapp);
    }
    setProcessing(true);
    setError("");
    try {
      const { data, error: actionError } = kind === "return"
        ? await supabase.rpc("create_service_order_return_v1", {
            p_order_id: orderId, p_reason: reason.trim(), p_classification: "analysis",
          })
        : await supabase.rpc("reopen_service_order_as_new_v2", {
            p_order_id: orderId, p_reason: reason.trim(),
          });
      if (actionError) throw actionError;
      const newId = String(data || "");
      if (!newId) throw new Error("A nova OS não retornou identificador.");
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["order-return-chain"] });
      notifyAdmin(kind === "return"
        ? "Retorno iniciado. Registre o diagnóstico antes de continuar."
        : "OS reaberta como novo atendimento, com numeração independente.", "success");
      onClose();
      onStarted?.();
      navigate(adminPath("orders", newId));
    } catch (cause) {
      setError(systemErrorMessage(cause));
    } finally {
      setProcessing(false);
    }
  };

  const expired = eligibility && !eligibility.eligible
    && ["expired", "no_certificate", "not_started", "not_quote", "warranty_disabled"].includes(eligibility.reason);
  const dialogTitle = isReopening || expired
    ? "Reabrir OS " + String(order.os_number || "")
    : "Iniciar retorno da OS " + String(order.os_number || "");

  const preparingReturn = customer.isLoading || (!isReopening && (loading || (checkedOrderId !== orderId && !error)));
  const eligibilityError = !isReopening && !eligibility && !loading ? error : null;

  return <AdminDialog
    open={open}
    preparing={preparingReturn}
    preparingKey={orderId}
    preparingText="Preparando retorno..."
    preparingError={eligibilityError}
    onRetryPreparing={() => { setEligibility(null); setError(""); setEligibilityRetry(value => value + 1); }}
    onClose={() => { if (!processing) onClose(); }}
    title={isReopening || expired
      ? <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span>{dialogTitle}</span>
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" aria-label="Informações sobre a reabertura da OS"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                <CircleHelp size={17} aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" side="bottom" sideOffset={6}
              className="z-[350] w-80 max-w-[calc(100vw-2rem)] text-xs leading-relaxed text-popover-foreground">
              Os dados do cliente, equipamento, campos técnicos e fotos serão reutilizados.
              Valores, pagamentos, soluções anteriores, checklists e aprovações não serão copiados.
            </PopoverContent>
          </Popover>
        </span>
      : <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span>{dialogTitle}</span>
          {!loading && eligibility?.eligible && eligibility.warranty_expires_at && <span className="text-sm font-semibold text-primary">
            Garantia válida até {formatWarrantyDate(eligibility.warranty_expires_at)}.
          </span>}
        </span>}
    minimizedTitle={dialogTitle}
    className="max-w-lg"
    footer={<div className="flex w-full flex-wrap justify-end gap-2">
      <BtnSecondary onClick={onClose} disabled={processing}>Fechar</BtnSecondary>
      {isReopening && <BtnPrimary disabled={processing || loading || reason.trim().length < 5} onClick={() => void process("new")}>
        <RotateCcw size={15} /> {processing ? "Reabrindo..." : "Confirmar"}
      </BtnPrimary>}
      {!isReopening && eligibility?.eligible && <BtnPrimary disabled={processing || loading || reason.trim().length < 5}
        onClick={() => void process("return")}>
        <RotateCcw size={15} /> {processing ? "Criando retorno..." : "Confirmar retorno"}
      </BtnPrimary>}
      {!isReopening && expired && <BtnPrimary disabled={processing || loading || reason.trim().length < 5} onClick={() => void process("new")}>
        {processing ? "Reabrindo OS..." : "Confirmar"}
      </BtnPrimary>}
      {!isReopening && eligibility?.reason === "active_return" && eligibility.active_order_id &&
        <BtnPrimary onClick={() => { onClose(); onStarted?.(); navigate(adminPath("orders", eligibility.active_order_id!)); }}>
          Abrir retorno existente <ArrowUpRight size={15} />
        </BtnPrimary>}
    </div>}
  >
    {isReopening && <p className="text-sm font-semibold text-foreground">
      Será criada uma nova ordem de serviço com um novo número.
    </p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
      {error}
    </p>}
    {(isReopening || (!loading && (eligibility?.eligible || expired))) && <div className="space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
          Motivo do retorno <span className="text-red-600" aria-hidden="true">*</span>
        </span>
        <textarea
          value={reason} onChange={event => setReason(event.target.value)}
          minLength={5} maxLength={2000} rows={4} disabled={processing} required
          placeholder="Relato do problema informado pelo cliente..."
          className={cn(INPUT, "min-h-28 h-auto resize-y text-sm")}
        />
      </label>
    </div>}
    {showNumber && customer.data && <div ref={whatsAppGate.scopeRef}>
      <CustomerWhatsAppReadField key={customer.data.id} customerRef={customer.data.id} whatsapp={customer.data.whatsapp}
        fallback={<p className="text-sm text-foreground">WhatsApp: {formatPhone(customer.data.whatsapp || "") || "—"}</p>} />
    </div>}
    {!isReopening && !loading && expired && <div className="space-y-3">
      <div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-400/70 bg-amber-50 px-4 py-3.5 text-amber-950 shadow-sm dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-100">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-200 text-amber-950 dark:bg-amber-400/20 dark:text-amber-200" aria-hidden="true">
          <CircleAlert size={19} strokeWidth={2.5} />
        </span>
        <p className="min-w-0 flex-1 pt-1 text-sm font-bold leading-6">
          {eligibility.reason === "expired"
            ? "A garantia da OS " + String(order.os_number || "") + " venceu em " + formatWarrantyDate(eligibility.warranty_expires_at) + "."
            : eligibility.reason === "no_certificate"
              ? "Esta OS não possui certificado de garantia registrado."
              : eligibility.reason === "not_quote"
                ? "Este tipo de atendimento não utiliza o fluxo de orçamento. Use Reabrir OS para criar um novo atendimento."
                : eligibility.reason === "warranty_disabled"
                  ? "Este tipo de atendimento não emite garantia. Use Reabrir OS para criar um novo atendimento."
                  : "A vigência do certificado ainda não começou."}
        </p>
      </div>
    </div>}
    {!isReopening && !loading && eligibility?.reason === "active_return" && <p className="text-sm text-foreground">
      Esta OS já possui um retorno em andamento.
    </p>}
    <UnvalidatedWhatsAppPrompt gate={whatsAppGate} {...ORDER_CREATION_PROMPT} />
    {!isReopening && !loading && eligibility?.reason === "not_closed" && <p className="text-sm text-foreground">
      A OS precisa estar concluída para iniciar um retorno.
    </p>}
  </AdminDialog>;
}

