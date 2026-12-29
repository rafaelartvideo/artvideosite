import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import type { ReactNode } from "react";
import { ProvisionalEquipmentPhoto } from "./OrderProvisionalEquipment";
import { hasPendingEquipment, fieldIsProvisional, PROVISIONAL_TEXT } from "../domain/order-provisional-equipment";
import { CustomerRecordings } from "@/features/customers/presentation/CustomerRecordings";
import { CustomerSavedAvatar } from "@/features/customers/presentation/CustomerSavedAvatar";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { CircleHelp, FilePenLine, MapPin, PackageCheck } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { getAddressMapUrl, type Address } from "@/lib/address";
import { formatCnpj, formatCpf, formatPhone } from "@/shared/domain/formatters";
import { AdminSectionEmpty, AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { phoneContactLinks } from "../domain/order-contact-actions";
import { OrderCallAction } from "./OrderCallAction";
import {
  getPriorityLabel,
  getResponsibleName,
  type ServiceOrderWithRelations,
} from "./OrderFormControls";
import { OrderImageDownloadMenu, OrderImageThumb, type OrderImage } from "./OrderImages";
import { CompanyWhatsAppAction } from "@/shared/ui/whatsapp/CompanyWhatsAppAction";
import { SiteQuoteMediaGallery } from "@/features/quotes/presentation/SiteQuoteMediaGallery";
import { isMobileDeviceType, OrderDeviceUnlockReadOnly } from "./OrderDeviceUnlockField";

export function InfoRow({
  label,
  value,
  extra,
}: {
  label: string;
  value?: string | null;
  extra?: React.ReactNode;
}) {
  return value ? (
    <div>
      <p className="text-[10px] font-bold text-[#5a6a82] uppercase mb-0.5">{label}</p>
      <p className="text-sm font-medium text-[#0d1b2e] break-words">{value}{extra}</p>
    </div>
  ) : null;
}

/** Seção completa compartilhada entre os detalhes da OS e o diagnóstico do retorno. */
export function OrderEquipmentDetailsSection({
  detail, hasPermission, orderImages, onViewImage, onReceiveEquipment, receivingLoading = false,
}: {
  detail: any;
  hasPermission: (permission: string) => boolean;
  orderImages: OrderImage[];
  onViewImage: (image: OrderImage) => void;
  onReceiveEquipment?: () => void;
  receivingLoading?: boolean;
}) {
  const technicalValues = Array.isArray(detail.technical_values) ? detail.technical_values : [];
  // The serial is a conditional technical field mirrored in the legacy OS column.
  const isSerialField = (value: any) => value.field_key_snapshot === "numero_serie"
    || (!value.field_key_snapshot && String(value.label_snapshot || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase() === "numero de serie");
  const serialField = technicalValues.find((value: any) => isSerialField(value) && String(value.value_text ?? value.value_number ?? "").trim());
  const serialValue = detail.serial_number || (serialField ? String(serialField.value_text ?? serialField.value_number) : undefined);
  const labelImages = orderImages.filter(image => image.kind === "label");
  const equipmentImages = orderImages.filter(image => image.kind !== "label" && image.kind !== "solution");
  return hasPermission("orders.section.equipment") ? (
<Section title={hasPendingEquipment(detail) ? <span className="inline-flex items-center gap-1.5">Preenchimento do equipamento
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" aria-label="Informações sobre o preenchimento do equipamento" className="inline-flex shrink-0 items-center rounded-full text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                <CircleHelp size={15} aria-hidden="true"/>
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={6} className="z-[280] w-72 max-w-[calc(100vw-2rem)] text-sm font-normal normal-case leading-relaxed tracking-normal text-foreground">
              Use Preencher equipamento para registrar os dados, as fotos e o recebimento físico.
            </PopoverContent>
          </Popover>
        </span> : "Equipamento"} actions={hasPendingEquipment(detail) && onReceiveEquipment ? <AdminButton variant="tertiary" onClick={onReceiveEquipment} loading={receivingLoading}><PackageCheck size={16}/> Preencher equipamento</AdminButton> : undefined}>
          {detail.equipment_received_at && <p className="mb-3 text-xs text-muted-foreground">Recebimento registrado em {new Date(detail.equipment_received_at).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</p>}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="grid min-w-0 content-start gap-3 sm:grid-cols-2">
            <InfoRow label="Equipamento" value={(detail.equipment_type as any)?.name || (hasPendingEquipment(detail) && fieldIsProvisional(detail,"equipment_type_id") ? PROVISIONAL_TEXT : undefined)} />
            <InfoRow label="Marca" value={(detail.equipment_brand as any)?.name || (hasPendingEquipment(detail) && fieldIsProvisional(detail,"equipment_brand_id") ? PROVISIONAL_TEXT : undefined)} />
            <InfoRow label="Modelo" value={(detail.equipment_model as any)?.name || detail.model || (hasPendingEquipment(detail) && fieldIsProvisional(detail,"equipment_model_id") ? PROVISIONAL_TEXT : undefined)} />
            <InfoRow label="Número de série" value={serialValue || (hasPendingEquipment(detail) && fieldIsProvisional(detail,"serial_number") ? PROVISIONAL_TEXT : undefined)} />
            {technicalValues.filter((value: any) => !isSerialField(value)).map((value: any) => <InfoRow key={value.id || value.technical_field_id} label={value.label_snapshot} value={value.value_text ?? (value.value_number == null ? undefined : String(value.value_number))} />)}
            {isMobileDeviceType((detail.equipment_type as any)?.name) && hasPermission("orders.unlock.view") && <OrderDeviceUnlockReadOnly orderId={detail.id} />}
            </div>
          {hasPermission("orders.section.images") && (
            <div className="min-w-0 space-y-4 border-t border-border/70 pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-[10px] font-black uppercase tracking-wider text-[#0057e7]">Foto da etiqueta</p>
                  <OrderImageDownloadMenu images={labelImages} label="foto da etiqueta" />
                </div>
                {labelImages.length > 0 ? <div className="flex flex-wrap gap-3">{labelImages.map(image => <OrderImageThumb key={image.key} image={image} onView={() => onViewImage(image)} />)}</div> : hasPendingEquipment(detail) && fieldIsProvisional(detail,"photo_label") ? <ProvisionalEquipmentPhoto kind="label" onView={onViewImage}/> : <AdminSectionEmpty compact>Nenhuma foto da etiqueta cadastrada.</AdminSectionEmpty>}
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-[10px] font-black uppercase tracking-wider text-[#5a6a82]">Registros do sintoma</p>
                  <OrderImageDownloadMenu images={equipmentImages} label="registros do sintoma" />
                </div>
                {equipmentImages.length > 0 ? <div className="flex flex-wrap gap-3">{equipmentImages.map(image => <OrderImageThumb key={image.key} image={image} onView={() => onViewImage(image)} />)}</div> : hasPendingEquipment(detail) && fieldIsProvisional(detail,"photo_equipment") ? <ProvisionalEquipmentPhoto kind="equipment" onView={onViewImage}/> : <AdminSectionEmpty compact>Nenhum registro do sintoma cadastrado.</AdminSectionEmpty>}
              </div>
            </div>
          )}
          </div>
        </Section>
  ) : null;
}

/** Seção Cliente única: mesmas informações e ações nos detalhes comuns e no diagnóstico do retorno. */
export function OrderCustomerDetailsSection({
  detail, hasPermission, onWhatsApp, onSendSignature, onOpenQuote,
}: {
  detail: any;
  hasPermission: (permission: string) => boolean;
  onWhatsApp?: () => void;
  onOpenQuote?: () => void;
  onSendSignature?: () => void;
}) {
  const customer = detail.customer as any;
  const whatsappContact = phoneContactLinks(customer?.whatsapp || customer?.phone);
  const customerAddress = (customer?.addresses || []).find((item: Address) => item.is_default) || customer?.addresses?.[0];
  const customerMapUrl = detail.service_type?.is_disposal ? null : getAddressMapUrl(customerAddress);
  const contactActionClass = "inline-flex !h-9 !min-h-9 w-9 shrink-0 items-center justify-center rounded-lg border !leading-none text-xs font-bold normal-case tracking-normal transition-colors sm:w-28 sm:gap-1.5 sm:px-2";
  const actionLabelClass = "hidden sm:inline";
  return hasPermission("orders.section.customer") ? (
        <Section
          title="Cliente"
          actions={<>
            {onSendSignature && <button type="button" onClick={onSendSignature} aria-label="Enviar documento para assinatura" title="Enviar documento para assinatura" className={`${contactActionClass} admin-action-blue-outline`}><FilePenLine size={14} /><span className={actionLabelClass}>Assinatura</span></button>}
            {customerMapUrl && (
              <a
                href={customerMapUrl}
                target="_blank"
                rel="noreferrer"
                aria-label="Abrir endereço no mapa"
                className={`${contactActionClass} admin-action-blue-outline`}
                title={customerAddress?.shared_map_url ? "Abrir localização enviada pelo cliente" : "Abrir endereço no mapa"}
              >
                <MapPin size={14} /><span className={actionLabelClass}>Mapa</span>
              </a>
            )}
            <CustomerRecordings organizationId={detail.organization_id} customerId={detail.customer_id} asButton className={`${contactActionClass} admin-action-blue-outline`} labelClassName={actionLabelClass}/>
            <OrderCallAction customer={customer} orderId={detail.id} organizationId={detail.organization_id} onOpenQuote={onOpenQuote}
              className={`${contactActionClass} admin-action-blue-outline`} labelClassName={actionLabelClass}/>
            {whatsappContact.whatsapp ? (
              onWhatsApp ? (
                <button
                  type="button"
                  onClick={onWhatsApp}
                  data-phone-number={`+${whatsappContact.phone}`}
                  aria-label="Abrir WhatsApp do cliente"
                  className={`${contactActionClass} admin-action-success`}
                  title="Abrir conversa no WhatsApp"
                >
                  <WhatsAppBrandIcon size={14} /><span className={actionLabelClass}>WhatsApp</span>
                </button>
              ) : (
                <CompanyWhatsAppAction
                  phone={customer?.whatsapp || customer?.phone}
                  name={customer?.full_name || customer?.trade_name || customer?.legal_name}
                  organizationId={detail.organization_id}
                  className={`${contactActionClass} admin-action-success`}
                  title="Abrir conversa no WhatsApp"
                >
                  <WhatsAppBrandIcon size={14} /><span className={actionLabelClass}>WhatsApp</span>
                </CompanyWhatsAppAction>
              )
            ) : (
              <button type="button" disabled aria-label="WhatsApp não disponível" title="WhatsApp não disponível" className={`${contactActionClass} admin-action-neutral-outline cursor-not-allowed opacity-50`}>
                <WhatsAppBrandIcon size={14} /><span className={actionLabelClass}>WhatsApp</span>
              </button>
            )}
          </>}
        >
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="flex items-center gap-2"><CustomerSavedAvatar organizationId={detail.organization_id} customerId={detail.customer_id} name={String(customer?.full_name||customer?.trade_name||"")}/><InfoRow label="Nome" value={(detail.customer as any)?.full_name} /></div>
            {(detail.customer as any)?.customer_type === "PJ" ? <>
              <InfoRow label="Tipo" value="Pessoa Jurídica" />
              <InfoRow label="CNPJ" value={formatCnpj((detail.customer as any)?.cnpj || "")} />
              <InfoRow label="Razão social" value={(detail.customer as any)?.legal_name} />
            </> : <InfoRow label="CPF" value={(detail.customer as any)?.document ? formatCpf((detail.customer as any).document) : null} />}
            <InfoRow label="WhatsApp" value={formatPhone((detail.customer as any)?.whatsapp)} extra={<WhatsAppValidatedMark customerRef={detail.customer_id} showJustification orderId={detail.id} whatsapp={(detail.customer as any)?.whatsapp} organizationId={detail.organization_id} />} />
            <InfoRow label="Telefone" value={formatPhone((detail.customer as any)?.phone)} />
            <InfoRow label="E-mail" value={(detail.customer as any)?.email} />
          </div>
        </Section>
  ) : null;
}

export function OrderDetailsContent({
  detail,
  formatDate,
  formatState,
  getSla,
  hasPermission,
  orderImages,
  onViewImage,
  onWhatsApp,
  onOpenQuote,
  onSendSignature,
  equipmentEditor,
  onReceiveEquipment,
  receivingLoading,
}: {
  detail: any;
  formatDate: (value?: string | null, time?: boolean) => string;
  formatState: (state: unknown) => string;
  getSla: (
    serviceTypeId?: string,
    situationId?: string,
    relatedSituation?: any,
  ) => { hours: number; isDefault: boolean } | null;
  hasPermission: (permission: string) => boolean;
  orderImages: OrderImage[];
  onViewImage: (image: OrderImage) => void;
  onWhatsApp?: () => void;
  onOpenQuote?: () => void;
  onSendSignature?: () => void;
  equipmentEditor?: ReactNode;
  onReceiveEquipment?: () => void;
  receivingLoading?: boolean;
}) {
  const fmtDate = formatDate;
  const stateLabel = formatState;
  const isReturnOrder = Boolean(detail.return_root_id);
  const isDisposal = detail.service_type?.is_disposal === true;
  const reportedProblem = isReturnOrder ? (detail.return_reason || detail.customer_notes) : detail.customer_notes;
  const showServiceLocation = !isReturnOrder && !isDisposal && hasPermission("orders.section.service_location");
  const showProblem = !isDisposal && Boolean(reportedProblem) && hasPermission("orders.section.problem");
  const getSlaForOrder = getSla;
  void getSlaForOrder;
  const customer = detail.customer as any;
  const customerAddress = (customer?.addresses || []).find((item: Address) => item.is_default) || customer?.addresses?.[0];

  return (
    <>
      <OrderCustomerDetailsSection detail={detail} hasPermission={hasPermission}
        onWhatsApp={onWhatsApp} onSendSignature={onSendSignature} onOpenQuote={onOpenQuote} />

      {/* A seção de endereço da OS comum é independente do local do atendimento.
          A ordem de retorno mantém o layout próprio do diagnóstico. */}
      {!isReturnOrder && !isDisposal && hasPermission("orders.section.address") && (
        <Section title="Dados de endereço">
          {customerAddress ? <div className="grid gap-3 sm:grid-cols-2">
            {(["zip_code", "street", "number", "complement", "neighborhood", "city", "state"] as const).map(key => {
              const labels: Record<string, string> = {
                zip_code: "CEP", street: "Rua", number: "Número", complement: "Complemento",
                neighborhood: "Bairro", city: "Cidade", state: "Estado",
              };
              return customerAddress[key]
                ? <InfoRow key={key} label={labels[key]} value={customerAddress[key]} />
                : null;
            })}
          </div> : <AdminSectionEmpty compact>Nenhum endereço cadastrado para este cliente.</AdminSectionEmpty>}
        </Section>
      )}

      {equipmentEditor || <OrderEquipmentDetailsSection detail={detail} hasPermission={hasPermission}
        orderImages={orderImages} onViewImage={onViewImage} onReceiveEquipment={onReceiveEquipment} receivingLoading={receivingLoading} />}


      {detail.quote_request_id && detail.organization_id && hasPermission("orders.section.images") && (
        <SiteQuoteMediaGallery quoteId={detail.quote_request_id} organizationId={detail.organization_id}/>
      )}

      {hasPermission("orders.section.information") && (
        <Section title="Informações da OS">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <InfoRow label="Nº da OS" value={detail.os_number} />
            {!isDisposal && <InfoRow label="OS Externa" value={detail.external_os_number?.trim() || "Não informada"} />}
            {detail.queue_ticket_number && <InfoRow label="Origem" value="Fila Eletrônica" />}
            {detail.queue_ticket_number && <InfoRow label="Senha da fila" value={detail.queue_ticket_number} />}
            {detail.queue_override_reason && <InfoRow label="Contingência da fila" value={detail.queue_override_reason} />}
            <InfoRow label="Tipo de atendimento" value={(detail.service_type as any)?.title} />
            {isReturnOrder && <InfoRow label="Classificação do retorno" value={detail.return_classification === "covered" ? "Mesma peça · Garantia" : detail.return_classification === "unrelated" ? "Outra peça · Novo orçamento" : detail.return_classification === "courtesy" ? "Cortesia" : detail.return_classification === "not_covered" ? "Fora da garantia" : "Em análise"} />}
            {isDisposal && <InfoRow label="Instituição destinatária" value={detail.disposal_partner?.name || "Não definida"} />}
            {!isDisposal && !hasPendingEquipment(detail) && (!isReturnOrder || !["covered","courtesy"].includes(detail.return_classification)) && <InfoRow label="Serviço" value={(detail.general_service as any)?.name || (detail.service as any)?.title} />}
            {!isDisposal && <InfoRow label="Responsável" value={getResponsibleName(detail as ServiceOrderWithRelations)} />}
            {!isDisposal && <InfoRow label="Vendedores" value={(detail.seller_links || []).length ? (detail.seller_links || []).map((link: any) => link.employee?.full_name).filter(Boolean).join(", ") : (detail.seller as any)?.full_name || "Nenhum vendedor atribuído"} />}
            {!isDisposal && <InfoRow label="Técnicos" value={(detail.technician_links || []).length ? (detail.technician_links || []).map((link: any) => link.employee?.full_name).filter(Boolean).join(", ") : (detail.technician as any)?.full_name || "Nenhum técnico atribuído"} />}
            <InfoRow label="Status" value={(detail.order_status as any)?.name} />
            <InfoRow label="Situação" value={(detail.situation as any)?.name} />
            {!isDisposal && <InfoRow label="Prioridade" value={getPriorityLabel(detail.priority) || undefined} />}
            <InfoRow label="Data de início" value={fmtDate(detail.created_at, true)} />
            {!isDisposal && <InfoRow label="Data agendada" value={fmtDate(detail.scheduled_at)} />}
            <InfoRow label="Concluída em" value={detail.completed_at ? fmtDate(detail.completed_at, true) : null} />
            {detail.completed_at && <InfoRow label="Concluída por" value={detail.completed_by_profile?.full_name || "Nome não informado"} />}
          </div>
        </Section>
      )}

      {detail.internal_notes && hasPermission("orders.section.internal_notes") && (
        <Section title="Observações internas"><p className="text-sm text-[#0d1b2e] whitespace-pre-line break-words">{detail.internal_notes}</p><p className="mt-2 text-xs text-muted-foreground">{detail.internal_notes_saved_at ? `Salvo por: ${detail.internal_notes_saved_by_name || "Usuário não identificado"} · ${fmtDate(detail.internal_notes_saved_at,true)}` : "Autor e data do registro anterior não identificados."}</p></Section>
      )}

      {(showProblem || showServiceLocation) && <div className={`grid min-w-0 gap-5 ${showProblem && showServiceLocation ? "lg:grid-cols-2" : "grid-cols-1"}`}>
        {showProblem && (
          <Section title={isReturnOrder ? "Motivo do retorno" : "Descrição do problema"}>
            <p className="text-sm text-[#0d1b2e] whitespace-pre-line break-words">{reportedProblem}</p>
          </Section>
        )}
        {showServiceLocation && (
          <Section title={detail.order_intake_mode ? "Posse do equipamento" : "Local do atendimento"}>
            <div className="grid gap-3 sm:grid-cols-2">
              <InfoRow label={detail.order_intake_mode ? "Posse" : "Tipo da OS"} value={detail.equipment_received_at || detail.order_intake_received_at || (detail.order_intake_mode==="store" && !hasPendingEquipment(detail)) ? "Na assistência" : detail.order_intake_mode==="pickup" ? "Coleta / recebimento pendente" : detail.order_intake_mode==="dropoff" ? "Aguardando recebimento" : detail.order_type === "external" ? "Externa" : "Interna"} />
              {detail.order_type === "external" && detail.order_intake_mode !== "dropoff" && <InfoRow label="Origem do endereço" value={detail.service_address_source === "customer" ? "Endereço cadastrado do cliente" : "Endereço informado para esta OS"} />}
              {detail.order_type === "external" && detail.order_intake_mode !== "dropoff" && <InfoRow label="CEP" value={detail.service_zip_code} />}
              {detail.order_type === "external" && detail.order_intake_mode !== "dropoff" && <InfoRow label="Estado" value={stateLabel(detail.service_state)} />}
              {detail.order_type === "external" && detail.order_intake_mode !== "dropoff" && <InfoRow label="Cidade" value={detail.service_city} />}
              {detail.order_type === "external" && detail.order_intake_mode !== "dropoff" && <InfoRow label="Bairro" value={detail.service_neighborhood} />}
              {detail.order_type === "external" && detail.order_intake_mode !== "dropoff" && <InfoRow label="Rua" value={detail.service_street} />}
              {detail.order_type === "external" && detail.order_intake_mode !== "dropoff" && <InfoRow label="Número" value={detail.service_number} />}
              {detail.order_type === "external" && detail.order_intake_mode !== "dropoff" && <InfoRow label="Complemento" value={detail.service_complement} />}
            </div>
          </Section>
        )}
      </div>}
    </>
  );
}

