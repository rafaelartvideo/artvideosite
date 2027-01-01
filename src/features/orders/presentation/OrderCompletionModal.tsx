import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { useEffect, useMemo, useState } from "react";
import { CircleHelp, Check, FileCheck2, MapPin, Package, Pencil, Printer, Wrench } from "lucide-react";
import { getAddressMapUrl, type Address } from "@/lib/address";
import {
  AdminButton,
  AdminDialog,
  AdminIconButton,
  BtnPrimary,
  BtnSecondary,
  Section,
} from "@/shared/ui/admin/AdminLayout";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { FCurrencyInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { formatCnpj, formatCpf, formatNumber, formatPhone } from "@/shared/domain/formatters";
import { phoneContactLinks } from "../domain/order-contact-actions";
import { OrderCallAction } from "./OrderCallAction";
import type { useOrderCompletion } from "../application/useOrderCompletion";
import type { OrderCommercialItem } from "../infrastructure/order-commercial-items.repository";
import { OrderCompletionPaymentActions, OrderCompletionPaymentSection, OrderCompletionEvidenceSection } from "./OrderCompletionPaymentSection";
import { useScopedMobileSessionOwner } from "@/features/device-capture/infrastructure/scoped-mobile-session-owner";
import { closeMobileOrderChecklistSession, type MobileOrderChecklistSession } from "@/features/checklists/infrastructure/order-mobile-checklist.gateway";
import { OrderChecklistMobileBridge } from "@/features/checklists/presentation/OrderChecklistMobileBridge";
import { OrderConclusionButton } from "./OrderConclusionButton";
import { useAuth } from "@/lib/auth";
import { adminPath } from "@/features/admin-shell/admin-routes";
import { useWhatsAppConversationModal } from "@/features/whatsapp-channels/presentation/WhatsAppConversationModal";

function customerAddress(customer: any): Address | null {
  const addresses = (Array.isArray(customer?.addresses) ? customer.addresses : []) as Address[];
  return addresses.find(address => address.is_default) || addresses[0] || null;
}

function customerName(customer: any) {
  return customer?.full_name || customer?.trade_name || customer?.legal_name || "—";
}

function customerDocument(customer: any) {
  const isCompany = customer?.customer_type === "PJ";
  if (isCompany) return formatCnpj(customer?.cnpj || customer?.document || "") || "—";
  return formatCpf(customer?.document || "") || "—";
}

function CustomerQuickActions({ customer, orderId, organizationId }: { customer: any; orderId: string; organizationId: string }) {
  const address = customerAddress(customer);
  const mapUrl = getAddressMapUrl(address);
  const whatsappContact = phoneContactLinks(customer?.whatsapp || customer?.phone);
  const { hasPermission } = useAuth();
  const { openWhatsAppConversation, whatsAppModal } = useWhatsAppConversationModal();
  const canOpenWhatsApp = Boolean(whatsappContact.whatsapp && hasPermission("whatsapp.inbox.view"));
  const actionClass = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors";

  return <>
    <OrderCallAction customer={customer} orderId={orderId} organizationId={organizationId}
      className={`${actionClass} border-primary/25 bg-card text-primary hover:bg-primary-soft`} labelClassName="hidden md:inline"/>

    <button
      type="button"
      disabled={!canOpenWhatsApp}
      aria-label="Abrir atendimento WhatsApp"
      title={!whatsappContact.whatsapp ? "WhatsApp não disponível" :
        !canOpenWhatsApp ? "Você não possui permissão para visualizar atendimentos WhatsApp" : "Abrir atendimento WhatsApp"}
      className={`${actionClass} ${canOpenWhatsApp
        ? "border-emerald-200 bg-card text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
        : "cursor-not-allowed border-border bg-card text-muted-foreground opacity-50"}`}
      onClick={() => {
        if (!canOpenWhatsApp) return;
        openWhatsAppConversation({
          organizationId,
          source: {
            kind: "order",
            orderId,
            customerId: customer?.id || undefined,
            phone: String(customer?.whatsapp || customer?.phone || ""),
            customerName: customerName(customer),
          },
        });
      }}
    >
      <WhatsAppBrandIcon size={14} />
      <span className="hidden md:inline">WhatsApp</span>
    </button>

    {mapUrl ? (
      <a
        href={mapUrl}
        target="_blank"
        rel="noreferrer"
        aria-label="Abrir endereço do cliente no mapa"
        title={address?.shared_map_url ? "Abrir localização enviada pelo cliente" : "Abrir endereço no mapa"}
        className={`${actionClass} border-primary/25 bg-card text-primary hover:bg-primary-soft`}
      >
        <MapPin size={14} />
        <span className="hidden md:inline">Mapa</span>
      </a>
    ) : (
      <button type="button" disabled aria-label="Endereço não disponível" title="Endereço não disponível" className={`${actionClass} cursor-not-allowed border-border bg-card text-muted-foreground opacity-50`}>
        <MapPin size={14} />
        <span className="hidden md:inline">Mapa</span>
      </button>
    )}
    {whatsAppModal}
  </>;
}

function InfoItem({ label, value, extra }: { label: string; value: string; extra?: React.ReactNode }) {
  return <div className="min-w-0">
    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
    <p className="mt-1 break-words text-sm font-semibold text-foreground">{value || "—"}{extra}</p>
  </div>;
}

function CommercialItemRow({
  item,
  formatCurrency,
  showPrices = true,
}: {
  item: OrderCommercialItem;
  formatCurrency: (value: number) => string;
  showPrices?: boolean;
}) {
  const quantity = Number(item.quantity || 0);
  const unitPrice = Number(item.unit_price || 0);
  const additionalCost = Number(item.additional_cost || 0);
  const total = Number(item.subtotal ?? quantity * unitPrice + additionalCost);
  const service = item.item_type !== "product";

  return <div className="flex min-w-0 flex-col gap-2 py-3 sm:flex-row sm:items-center">
    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${service ? "bg-blue-500/10 text-blue-600 dark:text-blue-400" : "bg-violet-500/10 text-violet-600 dark:text-violet-400"}`}>
      {service ? <Wrench size={15} /> : <Package size={15} />}
    </span>
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <p className="min-w-0 break-words text-base font-bold text-foreground">{item.title_snapshot || (service ? "Serviço" : "Produto")}</p>
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${service
          ? "bg-blue-500/10 text-blue-700 dark:text-blue-300"
          : "bg-violet-500/10 text-violet-700 dark:text-violet-300"}`}>
          {service ? "Serviço" : "Produto"}
        </span>
      </div>
      {item.description_snapshot && <p className="mt-0.5 break-words text-sm text-muted-foreground">{item.description_snapshot}</p>}
      <p className="mt-1 text-sm text-muted-foreground">
        {formatNumber(quantity)} {item.unit_snapshot || (service ? "serviço" : "un")}
        {showPrices ? ` × ${formatCurrency(unitPrice)}` : ""}
        {showPrices && additionalCost > 0 ? ` + ${formatCurrency(additionalCost)} adicional` : ""}
      </p>
    </div>
    {showPrices && <strong className="shrink-0 text-base font-bold tabular-nums text-foreground">{formatCurrency(total)}</strong>}
  </div>;
}

function ResolutionProductRow({
  item,
  formatCurrency,
  showPrices = true,
}: {
  item: any;
  formatCurrency: (value: number) => string;
  showPrices?: boolean;
}) {
  const quantity = Number(item.quantity || 0);
  const unitPrice = Number(item.unit_sale_price || item.inventory_item?.sale_price || 0);
  const total = Number(item.total_sale_price ?? quantity * unitPrice);

  return <div className="flex min-w-0 flex-col gap-2 py-3 sm:flex-row sm:items-center">
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-500/10 text-violet-600 dark:text-violet-400"><Package size={17} /></span>
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <p className="min-w-0 break-words text-base font-bold text-foreground">{item.inventory_item?.name || "Produto utilizado"}</p>
        <span className="rounded-full bg-violet-500/10 px-2.5 py-1 text-xs font-bold text-violet-700 dark:text-violet-300">Produto</span>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {formatNumber(quantity)} {item.inventory_item?.unit || "un"}{showPrices ? ` × ${formatCurrency(unitPrice)}` : ""}
        {item.inventory_item?.sku ? ` · SKU ${item.inventory_item.sku}` : ""}
      </p>
    </div>
    {showPrices && <strong className="shrink-0 text-base font-bold tabular-nums text-foreground">{formatCurrency(total)}</strong>}
  </div>;
}

export function OrderCompletionModal({
  detail,
  usedItems,
  completion,
  saving,
  preparing = false,
  preparingError = "",
  onRetryPreparing,
  onCancelPreparing,
  formatCurrency,
}: {
  detail: any;
  usedItems: any[];
  completion: ReturnType<typeof useOrderCompletion>;
  saving: boolean;
  preparing?: boolean;
  preparingError?: string;
  onRetryPreparing?: () => void;
  onCancelPreparing?: () => void;
  formatCurrency: (value: number) => string;
}) {
  const mobileSessionOwner=useScopedMobileSessionOwner<MobileOrderChecklistSession>(`${completion.open}:${detail?.organization_id||""}:${detail?.id||completion.paymentProofOrderId||""}:payment-proof`,closeMobileOrderChecklistSession);
  const [addressExpanded, setAddressExpanded] = useState(false);

  useEffect(() => {
    if (completion.open) setAddressExpanded(false);
  }, [completion.open, detail?.id]);

  const commercialServices = useMemo(
    () => completion.commercialItems.filter(item => item.item_type === "service" || item.item_type === "custom_service"),
    [completion.commercialItems],
  );
  const commercialProducts = useMemo(
    () => completion.commercialItems.filter(item => item.item_type === "product"),
    [completion.commercialItems],
  );
  const commercialProductIds = useMemo(
    () => new Set(commercialProducts.map(item => item.inventory_item_id).filter(Boolean)),
    [commercialProducts],
  );
  const resolutionOnlyItems = useMemo(
    () => usedItems.filter(item => !item.inventory_item_id || !commercialProductIds.has(item.inventory_item_id)),
    [usedItems, commercialProductIds],
  );
  const hasProducts = commercialProducts.length > 0 || resolutionOnlyItems.length > 0;
  const hasServices = detail && (completion.commercialPricing
    ? commercialServices.length > 0
    : Boolean(detail.general_service?.name));

  if ((!completion.open && !preparing) || (!detail && !preparing)) return null;

  const close = () => {
    if (saving) return;
    if (preparing && onCancelPreparing) onCancelPreparing();
    else completion.closeCompletion();
  };

  const preparingConclusion = preparing || completion.billingPreparing || Boolean(completion.billingError) || (
    completion.open && !completion.completedSuccessfully && (
      completion.commercialItemsLoading
      || completion.financeOptionsLoading
      || completion.paymentProofRequirementLoading
    )
  );

  // Modal único desde o primeiro clique; mantém a mesma instância durante
  // a hidratação da OS e as consultas da conclusão, sem flash intermediário.
  if (preparingConclusion) {
    return <AdminDialog open minimizable={false} onClose={close}
      title={`Concluir OS ${detail?.os_number || ""}`}
      preparing preparingText="Preparando conclusão..."
      preparingError={preparingError || completion.billingError}
      onRetryPreparing={onRetryPreparing || (()=>{void completion.openCompletion(detail)})}
      className="max-w-xl">
      <span className="hidden" />
    </AdminDialog>;
  }

  if (!detail) return null;
  const customer = detail.customer as any;
  const address = customerAddress(customer);
  const isCompany = customer?.customer_type === "PJ";

  if (completion.completedSuccessfully) {
    return <AdminDialog
      open={completion.open} onClose={close}
      title="Conclusão da OS"
      minimizable={false}
      className="max-w-lg"
      footer={<div className="flex w-full min-w-0 flex-wrap justify-end gap-2">
        <BtnSecondary onClick={close} disabled={saving || completion.certificateBusy}>Fechar</BtnSecondary>
        {completion.generatesWarranty && (completion.issuedCertificate ? <BtnPrimary onClick={() => void completion.printCertificate()}
          disabled={completion.certificateBusy} loading={completion.certificateBusy} loadingText="Preparando...">
          <Printer size={15} /> Imprimir certificado
        </BtnPrimary> : <BtnPrimary onClick={() => void completion.retryCertificate()}
          disabled={completion.certificateBusy} loading={completion.certificateBusy} loadingText="Gerando...">
          <FileCheck2 size={15} /> Tentar gerar certificado
        </BtnPrimary>)}
      </div>}
    >
      <div className="space-y-5 py-3">
        <div role="status" className="flex flex-col items-center gap-3 px-2 py-5 text-center">
          <div className="grid size-20 place-items-center rounded-full bg-emerald-100 dark:bg-emerald-500/15"><span className="grid size-14 place-items-center rounded-full bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950"><Check size={32} strokeWidth={2.8} aria-hidden="true" /></span></div>
          <div><p className="text-xl font-bold text-foreground">Ordem de serviço concluída</p>
            <p className="mt-1.5 text-sm text-muted-foreground">OS {detail.os_number} · {customerName(customer)}</p></div>
        </div>
        {completion.generatesWarranty && (completion.issuedCertificate ? <div className="rounded-xl border border-border p-4 text-center">
          <p className="text-sm font-bold text-foreground">Certificado de garantia gerado</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {completion.issuedCertificate.warranty_option_label} · {completion.issuedCertificate.warranty_days} dias ·
            válido até {new Date(completion.issuedCertificate.expires_at + "T12:00:00").toLocaleDateString("pt-BR")}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">Também ficará disponível na opção Imprimir dos detalhes da OS.</p>
        </div> : <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
          <p className="text-sm font-bold text-foreground">{completion.certificateBusy ? "Gerando certificado..." : "A OS foi concluída, mas o certificado não pôde ser emitido."}</p>
          {completion.certificateError && <p role="alert" className="mt-2 text-xs font-semibold text-red-600">{completion.certificateError}</p>}
        </div>)}
        {completion.noCustomerCharge && <div className="rounded-xl border border-border bg-muted/30 p-4">
          <p className="text-sm font-bold text-foreground">Conta a receber de garantia gerada</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Sem cobrança ao cliente. O valor, fabricante e vencimento serão preenchidos no Financeiro ao dar baixa.
          </p>
          <a href={adminPath("finance","receivables",detail?.financial_entry_id||null)}
            target="_blank" rel="noopener noreferrer"
            className="mt-2 inline-flex text-xs font-bold text-primary hover:underline">
            Abrir em Contas a Receber
          </a>
        </div>}
        {completion.issuedCertificate && completion.certificateError && <p role="alert" className="text-xs font-semibold text-red-600">{completion.certificateError}</p>}
      </div>
    </AdminDialog>;
  }

  const completionBlocked = completion.returnAwaitingClassification || completion.discountExceedsMax
    || completion.discountExceedsServicePrice
    || (!completion.coverageFree && Boolean(completion.servicePriceValidationMessage))
    || completion.financeOptionsLoading
    || completion.commercialItemsLoading
    || (completion.generatesWarranty && (completion.warrantyLoading || !completion.warrantyStart || Boolean(completion.warrantyStartError)))
    || (completion.generatesWarranty && Boolean(completion.warrantyError || completion.warrantyPriceError))
    || (completion.commercialPricing && Boolean(completion.commercialItemsError))
    || completion.paymentProofRequirementLoading
    || Boolean(completion.removingEvidenceId)
    || Boolean(completion.paymentProofRequirementError)
    || (completion.deliveryEvidenceFiles.length > 0 && !completion.paymentProofRequirementLoading && !completion.deliveryEvidenceAlreadyOnOrder
      && Boolean(completion.paymentProofRequirementError))
    || (Boolean(completion.paymentProofFile) && (completion.paymentProofTypeLoading || Boolean(completion.paymentProofTypeError)));

  return <AdminDialog
    open={completion.open}
    onClose={close}
    title={`Concluir OS ${detail.os_number || ""}`}
    description={completion.noCustomerCharge ? "Confira a OS antes de finalizar. A conta a receber será preenchida no Financeiro." : "Confira a composição da OS, os valores e o recebimento antes de finalizar."}
    minimizedDescription={completion.noCustomerCharge ? customerName(customer) : `${customerName(customer)} · ${formatCurrency(completion.finalTotal)}`}
    minimizable={!saving}
    className="!max-w-6xl"
    footer={<div className="flex min-w-0 flex-wrap justify-end gap-3">
      <BtnSecondary onClick={close} disabled={saving}>Cancelar</BtnSecondary>
      <OrderConclusionButton
        label="Concluir OS"
        onClick={() => void completion.submit()}
        disabled={completionBlocked}
        loading={saving}
      />
    </div>}
  >
    <div className="min-w-0 space-y-5">
      <Section
        title="Cliente e resumo"
        actions={<CustomerQuickActions customer={customer} orderId={detail.id} organizationId={detail.organization_id} />}
      >
        <div className={completion.noCustomerCharge ? "grid min-w-0 gap-5" : "grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)]"}>
          <div className="min-w-0 space-y-4">
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <InfoItem label="Nome" value={customerName(customer)} />
              <InfoItem label={isCompany ? "CNPJ" : "CPF"} value={customerDocument(customer)} />
              <InfoItem label="Telefone" value={formatPhone(customer?.phone) || "—"} />
              <InfoItem label="WhatsApp" value={formatPhone(customer?.whatsapp) || "—"} extra={<WhatsAppValidatedMark customerRef={customer?.id || detail.customer_id} whatsapp={customer?.whatsapp} organizationId={detail.organization_id} />} />
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => setAddressExpanded(value => !value)}
              className="text-xs font-bold text-primary hover:underline disabled:opacity-50"
            >
              {addressExpanded ? "Ocultar endereço ▲" : "Mostrar endereço ▼"}
            </button>

            {addressExpanded && (
              <div className="border-t border-border pt-4">
                {address ? (
                  <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                    <InfoItem label="CEP" value={address.zip_code || "—"} />
                    <InfoItem label="Rua" value={address.street || "—"} />
                    <InfoItem label="Número" value={address.number || "—"} />
                    <InfoItem label="Complemento" value={address.complement || "—"} />
                    <InfoItem label="Bairro" value={address.neighborhood || "—"} />
                    <InfoItem label="Cidade" value={address.city || "—"} />
                    <InfoItem label="Estado" value={address.state || "—"} />
                  </div>
                ) : <AdminSectionEmpty compact>Nenhum endereço cadastrado para este cliente.</AdminSectionEmpty>}
              </div>
            )}
          </div>

          {!completion.noCustomerCharge && <div className="space-y-3 border-t border-border pt-4 xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0">
            <div className="flex items-center justify-between gap-4 text-sm">
              <span className="text-muted-foreground">Serviços</span>
              <strong className="text-emerald-700 dark:text-emerald-300">{formatCurrency(completion.servicePrice)}</strong>
            </div>
            {hasProducts && <div className="flex items-center justify-between gap-4 text-sm">
              <span className="text-muted-foreground">Produtos</span>
              <strong className="text-emerald-700 dark:text-emerald-300">{formatCurrency(completion.partsTotal)}</strong>
            </div>}
            {completion.warrantyAmount>0 && <div className="flex items-center justify-between gap-4 text-sm">
              <span className="text-muted-foreground">Garantia adicional</span>
              <strong className="text-emerald-700 dark:text-emerald-300">{formatCurrency(completion.warrantyAmount)}</strong>
            </div>}
            <div className="flex items-center justify-between gap-4 border-t border-border pt-3 text-sm">
              <span className="font-bold text-foreground">Subtotal</span>
              <strong className="text-emerald-700 dark:text-emerald-300">{formatCurrency(completion.subtotal)}</strong>
            </div>
            <div className="flex items-center justify-between gap-4 text-sm">
              <span className="text-muted-foreground">
                {completion.noCustomerCharge ? "Cobertura integral pelo fabricante" : completion.coverageFree ? "Cobertura integral da garantia / cortesia" : completion.discountMode === "percentage"
                  ? `Desconto (${formatNumber(completion.discountValue, { maximumFractionDigits: 2 })}%)`
                  : "Desconto"}
              </span>
              <strong className="text-red-600 dark:text-red-400">- {formatCurrency(completion.discountAmount)}</strong>
            </div>
            <div className="flex items-end justify-between gap-4 border-t border-border pt-4">
              <span className="text-sm font-black text-foreground">{completion.noCustomerCharge ? "Valor ao cliente" : "Valor final"}</span>
              <strong className="text-2xl font-black text-emerald-700 dark:text-emerald-300">{formatCurrency(completion.finalTotal)}</strong>
            </div>
          </div>}
        </div>
      </Section>

      {completion.returnAwaitingClassification && <p role="alert" className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm font-semibold text-orange-800">
        Classifique a garantia do retorno antes de concluir.
      </p>}
      <Section title="Produtos e serviços">
        <div className={completion.generatesWarranty ? "grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)]" : "grid min-w-0 gap-5"}>
          <div className="min-w-0">
            {completion.commercialItemsError && <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-w-0 text-sm font-semibold text-red-700">
                Não foi possível carregar Produtos e Serviços: {completion.commercialItemsError}
              </p>
              <AdminButton variant="secondary" size="sm" onClick={() => void completion.reloadCommercialItems()} disabled={completion.commercialItemsLoading}>
                Tentar novamente
              </AdminButton>
            </div>}

            {!completion.commercialItemsError && !completion.commercialItemsLoading && !hasServices && !hasProducts &&
              <AdminSectionEmpty compact className="text-sm">Nenhum produto ou serviço utilizado.</AdminSectionEmpty>}

            {!completion.commercialItemsError && !completion.commercialItemsLoading && (hasServices || hasProducts) && <>
              {hasServices && <div>
                {completion.commercialPricing
                  ? commercialServices.map(item => <CommercialItemRow key={item.id} item={item} formatCurrency={formatCurrency} showPrices={!completion.noCustomerCharge} />)
                  : <div className="flex min-w-0 flex-col gap-3 py-3 sm:flex-row sm:items-center">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400"><Wrench size={17} /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="break-words text-base font-bold text-foreground">{detail.general_service.name}</p>
                          <span className="rounded-full bg-blue-500/10 px-2.5 py-1 text-xs font-bold text-blue-700 dark:text-blue-300">Serviço</span>
                        </div>
                      </div>
                      {completion.priceAtCompletion && !completion.noCustomerCharge
                        ? <div className="w-full shrink-0 sm:w-[190px]">
                            <FCurrencyInput label="Valor do serviço" value={completion.servicePriceInput}
                              onChange={(event: any) => completion.setServicePriceInput(event.target.value)}
                              error={completion.servicePriceValidationMessage || undefined}
                              disabled={saving} />
                          </div>
                        : !completion.noCustomerCharge && <strong className="shrink-0 text-base font-bold tabular-nums text-foreground">{formatCurrency(completion.servicePrice)}</strong>}
                    </div>}
              </div>}

              {hasProducts && <div className={hasServices ? "border-t border-border pt-2" : ""}>
                {completion.commercialPricing && commercialProducts.map(item =>
                  <CommercialItemRow key={item.id} item={item} formatCurrency={formatCurrency} showPrices={!completion.noCustomerCharge} />)}
                {(completion.commercialPricing ? resolutionOnlyItems : usedItems).map(item =>
                  <ResolutionProductRow key={`used-${item.id}`} item={item} formatCurrency={formatCurrency} showPrices={!completion.noCustomerCharge} />)}
              </div>}
            </>}
          </div>
          {completion.generatesWarranty && <div className="min-w-0 border-t border-border pt-4 xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0">
            <p className="mb-3 text-xs font-black uppercase tracking-[0.1em] text-foreground">Certificado de garantia</p>
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-muted-foreground">
              {detail.return_root_id && ["covered", "courtesy"].includes(detail.return_classification)
                ? "Retorno sem cobrança: será emitido um certificado próprio do R1/R2, mantendo o prazo de garantia do certificado original, sem reiniciar sua contagem."
                : "Escolha a garantia que será aplicada nesta OS. O certificado ficará disponível para imprimir novamente após a conclusão."}
            </p>
            <div className="mb-3">
              <label htmlFor="warranty-start-date" className="mb-1 block text-xs font-semibold">Data de início da garantia</label>
              <div className="flex items-center gap-2">
                <input id="warranty-start-date" type="date" className="admin-input min-w-0 flex-1 rounded-lg border border-border px-3 py-2 text-sm"
                  value={completion.warrantyStart?.starts_on||""} min={completion.warrantyStart?.min_date} max={completion.warrantyStart?.max_date}
                  disabled={saving||!completion.warrantyStart||completion.warrantyStart.locked||!completion.warrantyStartEditing}
                  onChange={event=>completion.setWarrantyStartDate(event.target.value)}/>
                {!completion.warrantyStart?.locked&&<AdminIconButton ariaLabel={completion.warrantyStartEditing?"Confirmar data":"Editar data de início da garantia"}
                  disabled={saving||!completion.warrantyStart} onClick={()=>completion.setWarrantyStartEditing(!completion.warrantyStartEditing)}>
                  {completion.warrantyStartEditing?<Check size={16}/>:<Pencil size={16}/>}
                </AdminIconButton>}
              </div>
              {completion.warrantyStartError&&<p role="alert" className="mt-1 text-xs text-destructive">{completion.warrantyStartError}</p>}
            </div>
            <FSelect label="Prazo da garantia" value={completion.warrantyOptionId}
              disabled={saving || Boolean(detail.return_root_id && ["covered", "courtesy"].includes(detail.return_classification))} loading={completion.warrantyLoading}
              options={completion.warrantyOptions.length ? completion.warrantyOptions.map(option => ({
                value: option.id, label: option.label + " · " + option.warranty_days + " dias" + (option.percentage != null ? " · " + Number(option.percentage).toLocaleString("pt-BR") + "%" : option.price == null ? " · Sem preço" : " · " + formatCurrency(Number(option.price))) + (option.is_default ? " (padrão)" : ""),
              })) : [{ value: "", label: completion.warrantyLoading ? "Selecionar garantia..." : "Garantia padrão · 90 dias" }]}
              onChange={(event: any) => completion.setWarrantyOptionId(event.target.value)} />
            {completion.selectedPaidWarranty && <FCurrencyInput label="Valor da garantia" value={completion.warrantyPriceInput} onChange={event=>completion.setWarrantyPriceInput(event.target.value)} disabled={saving || !completion.canEditWarrantyPrice} error={completion.warrantyPriceError || undefined} required/>}
            {completion.selectedPaidWarranty && completion.warrantyPercentage != null && <p className="text-xs text-muted-foreground">{Number(completion.warrantyPercentage).toLocaleString("pt-BR")}% sobre o valor da OS após descontos, sem incluir a garantia.</p>}
            {completion.selectedPaidWarranty && completion.canEditWarrantyPrice && completion.warrantyPriceOverridden && <button type="button" disabled={saving} className="text-xs font-semibold text-primary hover:underline" onClick={completion.resetWarrantyPrice}>Restaurar valor automático ({formatCurrency(completion.automaticWarrantyPrice)})</button>}
            {completion.selectedPaidWarranty && !completion.canEditWarrantyPrice && <p className="text-xs text-muted-foreground">Seu perfil não permite alterar o valor da garantia.</p>}
            {completion.warrantyError && <p role="alert" className="text-sm font-semibold text-red-600">{completion.warrantyError}</p>}
          </div>
          </div>}
        </div>
      </Section>
      {(completion.noCustomerCharge || completion.coverageFree) ? null : <Section title={<span className="inline-flex items-center gap-2">Parcelas e formas
        <Popover>
          <PopoverTrigger asChild><button type="button" aria-label="Ajuda sobre parcelas e formas" className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:text-primary"><CircleHelp size={16}/></button></PopoverTrigger>
          <PopoverContent align="start" sideOffset={8} className="z-[350] w-72 max-w-[85vw] text-sm font-normal normal-case tracking-normal leading-relaxed">
            Informe as parcelas, formas de pagamento e os valores já pagos pelo cliente.
          </PopoverContent>
        </Popover>
      </span>} actions={<OrderCompletionPaymentActions completion={completion} saving={saving}/>}>
        <OrderCompletionPaymentSection completion={completion} saving={saving} formatCurrency={formatCurrency} />
      </Section>}
      {(completion.paymentProofEnabled || completion.deliveryEvidenceEnabled || completion.paymentProofRequirementError) && (
        <Section title="Evidências de conclusão" actions={
          completion.canAttachPaymentProof && completion.paymentProofOrderId ? (
            <OrderChecklistMobileBridge
              sessionOwner={mobileSessionOwner}
              orderId={completion.paymentProofOrderId}
              osNumber={completion.paymentProofOsNumber}
              scope="payment-proof"
              disabled={saving}
              onDocumentsUpdated={completion.refreshPaymentProofFromMobile}
            />
          ) : null
        } description={completion.paymentProofRequirementError ? <span role="alert" className="font-semibold text-destructive">{completion.paymentProofRequirementError}</span> : undefined}>
          <OrderCompletionEvidenceSection completion={completion} saving={saving} />
        </Section>
      )}
    </div>
  </AdminDialog>;
}

