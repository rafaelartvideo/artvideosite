import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { loadOrderPrintEquipmentPhotos } from "../application/loadOrderPrintEquipmentPhotos";
import { readSignatureEmployeeCpf } from "@/features/documents/infrastructure/signature-employee-cpf.repository";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { getOrderChecklist } from "@/features/checklists/infrastructure/checklists.repository";
import { buildOrderDocumentSignatureSnapshot } from "@/features/documents/domain/document-signature";
import { freezeOrderPrintPdf } from "@/features/documents/domain/order-print-pdf-freeze";
import { loadPublicTrackingPrint } from "@/features/service-tracking/application/public-tracking-print";
import type { PrintTemplate } from "@/features/documents/domain/print-template";
import { isOrderTerminalSignatureEligible, isTerminalDocumentType } from "../domain/order-terminal-document-visibility";
import { loadPrintTemplateEditorValue } from "@/features/documents/infrastructure/documents.repository";
import {
  attachFrozenPrintPdf,
  cancelSignatureRequest,
  createSignatureRequest,
  getSignatureAdminLink,
  listOrderSignatureRequests,
  listOrderSignatureContacts,
  type DocumentSignatureContact,
} from "@/features/documents/infrastructure/document-signatures.repository";
import { getOrderWhatsAppAvailability, sendOrderSignatureViaUnionWhatsApp, signatureInviteText } from "../application/order-signature-whatsapp";
import { buildSignatureWhatsAppUrl, isActiveSignatureStatus } from "@/features/documents/domain/document-signature-ui.mjs";
import type { DocumentSignatureRequestSummary } from "@/features/documents/domain/document-signature";
import { getCompanyPrintContext } from "@/features/settings/infrastructure/company-settings.repository";
import { resolveMediaStorageUrl } from "@/shared/infrastructure/media.repository";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatCpf, formatCnpj, formatPhone, formatPhoneInput, isValidCpf, normalizeDigits } from "@/shared/domain/formatters";
import { AdminSelect, AdminFieldLabel, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";

const signerOptions = [
  { value: "customer", label: "Cliente da OS" },
  { value: "contact", label: "Responsável / contato" },
];

function phoneDigits(value:unknown) {
  const digits=normalizeDigits(value);
  return (digits.length===12||digits.length===13)&&digits.startsWith("55")?digits.slice(2):digits;
}
function displayPhone(value:unknown) {
  const digits=phoneDigits(value);
  return digits.length===10||digits.length===11?formatPhone(digits):digits;
}
function displayDocument(value:string) {
  const digits=normalizeDigits(value);
  return digits.length===14?formatCnpj(digits):digits.length===11?formatCpf(digits):"Não informado";
}
function customerName(customer: any) {
  return String(customer?.full_name || customer?.trade_name || customer?.legal_name || "").trim();
}

function customerDocument(customer: any) {
  return String(customer?.cnpj || customer?.document || "").trim();
}

export function OrderSignatureRequestDialog({
  open,
  order,
  templates,
  preferredDocumentType,
  usedItems,
  partRequests,
  history,
  printedBy,
  existingRequests,
  returnAttemptStartedAt,
  requestsLoading,
  requestsError,
  onRefreshRequests,
  onClose,
  onCreated,
  prepareWhatsAppDraft = false,
  embedded = false,
  onBusyChange,
}: {
  open: boolean;
  embedded?: boolean;
  prepareWhatsAppDraft?: boolean;
  onBusyChange?: (busy:boolean)=>void;
  order: any;
  templates: PrintTemplate[];
  preferredDocumentType?: string | null;
  usedItems: any[];
  partRequests: any[];
  history: any[];
  printedBy?: string | null;
  // The documents panel supplies its loaded list. The OS details shortcut
  // opens independently, so it must load the list itself when these are absent.
  existingRequests?: DocumentSignatureRequestSummary[];
  returnAttemptStartedAt?: string;
  requestsLoading?: boolean;
  requestsError?: string;
  onRefreshRequests?: () => void | Promise<void>;
  onClose: () => void;
  onCreated: (result: {
    link?: string | null;
    whatsapp_draft?: {phone:string;name:string;message:string};
    email_warning?: string | null;
    whatsapp_warning?: string | null;
    finalization_warning?: string | null;
    reused?: boolean;
    resent?: boolean;
    request?: { id?: string; status?: string } | null;
  }) => void;
}) {
  const {hasPermission}=useAuth();
  const [cancelledRequestId,setCancelledRequestId]=useState<string|null>(null);
  const onlineTemplates = useMemo(
    () => templates.filter(template =>
      template.is_active !== false
      && template.allow_online_signature === true
      && (!preferredDocumentType || template.document_type === preferredDocumentType)
      // Assinatura exigida antes do fechamento: somente a ação específica
      // do modal de descarte/devolução pode preparar antecipadamente o termo.
      && ((preferredDocumentType === template.document_type && isTerminalDocumentType(preferredDocumentType))
        || isOrderTerminalSignatureEligible(template.document_type,order))
      && !(template.require_employee_signature === true && template.employee_signature_source === "manual")
    ),
    [templates,preferredDocumentType,order?.completed_at,order?.closure_outcome],
  );
  const [templateId, setTemplateId] = useState("");
  const [signerType, setSignerType] = useState<"customer" | "contact">("customer");
  const [contactName, setContactName] = useState("");
  const [contactDocument, setContactDocument] = useState("");
  const [contactId, setContactId] = useState("");
  const [contacts,setContacts]=useState<DocumentSignatureContact[]>([]);
  const [contactsLoading,setContactsLoading]=useState(false);
  const [contactsError,setContactsError]=useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(()=>{onBusyChange?.(saving);},[saving,onBusyChange]);
  const [unionEnabled, setUnionEnabled] = useState<boolean | null>(null);
  const unionAvailableRef=useRef<boolean|null>(null);
  useEffect(()=>{unionAvailableRef.current=unionEnabled;},[unionEnabled]);
  const [channelStatusError, setChannelStatusError] = useState("");
  const [directRequests, setDirectRequests] = useState<DocumentSignatureRequestSummary[]>([]);
  const [directRequestsLoading, setDirectRequestsLoading] = useState(true);
  const [directRequestsError, setDirectRequestsError] = useState("");
  const [requestsRefreshNonce, setRequestsRefreshNonce] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<{
    customer?: string;
    contactName?: string;
    contactDocument?: string;
    contactPhone?: string;
  }>({});

  const providedRequests = Array.isArray(existingRequests);
  const currentRequests = providedRequests ? existingRequests : directRequests;
  const checkingRequests = providedRequests ? requestsLoading === true : directRequestsLoading;
  const currentRequestsError = providedRequests ? (requestsError || "") : directRequestsError;
  const refreshRequests = () => {
    if (providedRequests) return onRefreshRequests?.();
    else setRequestsRefreshNonce(value => value + 1);
  };
  const selectedTemplate = onlineTemplates.find(template => template.id === templateId) || onlineTemplates[0] || null;
  const customer = order?.customer || {};
  const activeRequest = currentRequests.find(item =>
    item.id!==cancelledRequestId && item.print_template_id === selectedTemplate?.id
    && isActiveSignatureStatus(item.status)
    && Date.parse(item.expires_at) > Date.now()
  ) || null;
  const previousAttemptRequest=Boolean(activeRequest && returnAttemptStartedAt && Date.parse(activeRequest.created_at)<Date.parse(returnAttemptStartedAt));
  const selectedContact=contacts.find(c=>c.id===contactId);
  const selectedSignerPhone = phoneDigits(signerType === "customer" ? customer.whatsapp || customer.phone : contactPhone);
  // Never auto-resend to a manually entered/contact identity: the full stored
  // CPF is intentionally not returned to the browser, so identity cannot be compared.
  const existingMatchesSigner = Boolean(activeRequest
    && signerType==="customer" && activeRequest.external_signer_type==="customer"
    && activeRequest.external_signer_name===customerName(customer)
    && selectedSignerPhone && phoneDigits(activeRequest.external_signer_phone) === selectedSignerPhone);
  function chooseContact(id:string){
    const picked=contacts.find(c=>c.id===id);
    setContactId(id);setContactName(picked?.name||"");setContactPhone(displayPhone(picked?.whatsapp||picked?.phone||""));setContactDocument("");setFieldErrors({});
  }
  useEffect(()=>{
    if(!open||!order?.organization_id||!order?.id||!customer.id)return;
    let alive=true;setContacts([]);setContactsLoading(true);setContactsError("");
    void listOrderSignatureContacts(order.organization_id,order.id).then(rows=>{if(alive)setContacts(rows);}).catch(()=>{if(alive)setContactsError("Não foi possível consultar os contatos cadastrados. Você pode informar o responsável manualmente.");}).finally(()=>{if(alive)setContactsLoading(false);});
    return()=>{alive=false;};
  },[open,order?.organization_id,order?.id,customer.id]);
  useEffect(()=>{if(open&&onlineTemplates.length)void import("html2pdf.js").catch(()=>{});},[open,onlineTemplates.length]);

  useEffect(() => {
    if (!open || !order?.organization_id) return;
    let alive = true;
    setUnionEnabled(null);
    setChannelStatusError("");
    void getOrderWhatsAppAvailability(order.organization_id)
      .then(connected => { if (alive) setUnionEnabled(connected); })
      .catch(error => { if (alive) setChannelStatusError(systemErrorMessage(error, "Não foi possível consultar o canal WhatsApp da Union.")); });
    return () => { alive = false; };
  }, [open, order?.organization_id]);

  useEffect(() => {
    if (!open || providedRequests || !order?.organization_id || !order?.id) return;
    let active = true;
    setDirectRequests([]);
    setDirectRequestsLoading(true);
    setDirectRequestsError("");
    void listOrderSignatureRequests(order.organization_id, order.id)
      .then(items => { if (active) setDirectRequests(items); })
      .catch(error => {
        if (active) setDirectRequestsError(systemErrorMessage(error, "Não foi possível verificar as assinaturas ativas da OS."));
      })
      .finally(() => { if (active) setDirectRequestsLoading(false); });
    return () => { active = false; };
  }, [open, providedRequests, order?.organization_id, order?.id, requestsRefreshNonce]);

  useEffect(() => {
    if (!open) return;
    setTemplateId(current => current && onlineTemplates.some(template => template.id === current) ? current : onlineTemplates[0]?.id || "");
    setSignerType("customer");
    setContactName("");
    setContactDocument("");
    setContactId("");
    setContactPhone("");
    setFieldErrors({});
  }, [open, order?.id, onlineTemplates]);

  if (!open) return null;

  const reuseExisting = async () => {
    if (!activeRequest || saving || previousAttemptRequest) return;
    // Never send a personal signature link to a new/different recipient.
    const canSendInvite = existingMatchesSigner && Boolean(activeRequest.external_signer_phone)
      && (prepareWhatsAppDraft || (unionEnabled !== null && !channelStatusError));
    const whatsappTab = !prepareWhatsAppDraft && canSendInvite && unionEnabled === false ? window.open("about:blank", "_blank") : null;
    if (whatsappTab) whatsappTab.opener = null;
    setSaving(true);
    try {
      const link = await getSignatureAdminLink(order.organization_id, activeRequest.id);
      let whatsappWarning: string | null = null;
      let whatsappDraft: {phone:string;name:string;message:string}|undefined;
      if (canSendInvite) {
        try {
          const company = await getCompanyPrintContext(order.organization_id);
          const whatsappUrl = buildSignatureWhatsAppUrl(activeRequest.external_signer_phone, link, {
            companyName: company.name,
            documentName: activeRequest.template_name_snapshot,
            signerName: activeRequest.external_signer_name,
            operatorName: printedBy,
          });
          if (!whatsappUrl) throw new Error("Não foi possível preparar o convite de assinatura.");
          if (prepareWhatsAppDraft) {
            whatsappDraft={phone:activeRequest.external_signer_phone||"",name:activeRequest.external_signer_name||"",message:signatureInviteText(whatsappUrl)};
          } else if (unionAvailableRef.current === true) {
            if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
            await sendOrderSignatureViaUnionWhatsApp({
              organizationId: order.organization_id, orderId: order.id,
              phone: activeRequest.external_signer_phone || "",
              signerName: activeRequest.external_signer_name || "",
              message: signatureInviteText(whatsappUrl),
            });
          } else if (whatsappTab && !whatsappTab.closed) {
            whatsappTab.location.replace(whatsappUrl);
          } else whatsappWarning = "Permita novas abas ou copie o link pelo QR Code.";
        } catch (error) {
          if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
          whatsappWarning = systemErrorMessage(error, "Não foi possível reenviar o link pelo WhatsApp.");
        }
      } else if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
      onCreated({
        link,
        request: activeRequest,
        reused: true,
        resent: !prepareWhatsAppDraft && canSendInvite && !whatsappWarning,
        whatsapp_draft:whatsappDraft,
        whatsapp_warning: whatsappWarning,
      });
      onClose();
    } catch (error) {
      if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
      notifyAdmin(systemErrorMessage(error, "Não foi possível recuperar o link existente."), "error");
    } finally {
      setSaving(false);
    }
  };

  const cancelPreviousAttemptRequest=async()=>{
    if(!activeRequest||!previousAttemptRequest||saving||!hasPermission("documents.signatures.cancel"))return;
    setSaving(true);
    try{
      await cancelSignatureRequest(order.organization_id,activeRequest.id);
      setCancelledRequestId(activeRequest.id);
      await refreshRequests();
      notifyAdmin("Solicitação anterior cancelada.","success");
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível cancelar a assinatura anterior."),"error");}
    finally{setSaving(false);}
  };

  const submit = async () => {
    if (!order?.id || !order?.organization_id || !selectedTemplate || saving || activeRequest || checkingRequests || currentRequestsError) return;
    setFieldErrors({});
    const nextErrors: typeof fieldErrors = {};
    if (selectedTemplate.require_external_signature) {
      if (signerType === "customer") {
        if (!customerName(customer)) nextErrors.customer = "O cliente da OS não possui nome para assinatura.";
        else if (![11, 14].includes(normalizeDigits(customerDocument(customer)).length)) nextErrors.customer = "O cliente precisa ter CPF/CNPJ cadastrado para assinatura online.";
      } else {
        if (!contactName.trim()) nextErrors.contactName = "Informe o nome do responsável/contato.";
        if (!isValidCpf(contactDocument)) nextErrors.contactDocument = "Informe um CPF válido do responsável/contato.";
        if (contactPhone.trim() && ![10,11].includes(phoneDigits(contactPhone).length)) nextErrors.contactPhone = "Confira o WhatsApp informado.";
      }
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    // Reservar a aba no clique somente quando não há SAC; gerar PDF e link
    // leva tempo e abrir o WhatsApp após um await seria bloqueado.
    const whatsappTab = !prepareWhatsAppDraft && unionEnabled === false && selectedTemplate.require_external_signature && [10,11].includes(selectedSignerPhone.length)
      ? window.open("about:blank", "_blank")
      : null;
    if (whatsappTab) whatsappTab.opener = null;

    setSaving(true);
    let createdRequestId: string | null = null;
    try {
      // Template and company are independent: load them concurrently instead of
      // waiting for the template before starting the company lookup.
      const [configuredTemplate, company] = await Promise.all([
        loadPrintTemplateEditorValue(selectedTemplate),
        getCompanyPrintContext(order.organization_id),
      ]);
      const needsChecklist = [...configuredTemplate.selectedFields].some(key => key.startsWith("checklists."));
      const checklist = needsChecklist ? await getOrderChecklist(order.id) : null;
      const checklistMedia = (checklist?.stages || [])
        .filter(stage => configuredTemplate.selectedFields.has(`checklists.${stage.stage_type_snapshot}`))
        .flatMap(stage => stage.items.flatMap(item => item.media.flatMap(link => link.media ? [link] : [])));
      const uniqueChecklistMedia=[...new Map(checklistMedia.map(link=>[link.media_id,link])).values()];
      const checklistPhotoUrls = Object.fromEntries(await Promise.all(
        uniqueChecklistMedia.map(async link => [
          link.media_id,
          await resolveMediaStorageUrl(link.media!.bucket_id, link.media!.storage_path),
        ] as const),
      ));
      const printContext = {
        order,
        publicTracking: await loadPublicTrackingPrint(order, configuredTemplate.selectedFields),
        equipmentPhotos: await loadOrderPrintEquipmentPhotos(order, configuredTemplate.selectedFields),
        checklist,
        checklistPhotoUrls,
        usedItems,
        partRequests,
        history,
        employeeCpf: await readSignatureEmployeeCpf(configuredTemplate, order),
        hidePrintedBy: true,
        company,
      };
      const snapshot = buildOrderDocumentSignatureSnapshot(configuredTemplate, printContext);

      // Freeze exactly the same HTML/CSS used by the existing Imprimir flow before
      // creating the online request. No secondary document renderer is involved here.
      const frozenPdf = await freezeOrderPrintPdf(configuredTemplate, printContext);

      const externalSigner = selectedTemplate.require_external_signature
        ? signerType === "customer"
          ? {
              type: "customer" as const,
              name: customerName(customer),
              document: customerDocument(customer),
              email: "",
              skip_email: true,
              phone: String(customer.whatsapp || customer.phone || "") || null,
            }
          : {
              type: "contact" as const,
              name: contactName.trim(),
              document: normalizeDigits(contactDocument),
              email: "",
              skip_email: true,
              ...(contactId?{contact_id:contactId}:{}),
              phone: phoneDigits(contactPhone) || null,
            }
        : null;
      const result = await createSignatureRequest({
        organization_id: order.organization_id,
        service_order_id: order.id,
        print_template_id: selectedTemplate.id,
        snapshot,
        external_signer: externalSigner,
        manual_employee_entity_id: null,
      });
      createdRequestId = result.request.id;

      const frozenResult = await attachFrozenPrintPdf(order.organization_id, result.request.id, frozenPdf, result.base_pdf_upload);
      let whatsappWarning: string | null = null;
      let whatsappDraft: {phone:string;name:string;message:string}|undefined;
      const confirmedPhone=phoneDigits(result.request.external_signer_phone);
      if (result.link && result.request?.id && externalSigner && [10,11].includes(confirmedPhone.length) && confirmedPhone===selectedSignerPhone) {
        try {
          const whatsappUrl = buildSignatureWhatsAppUrl(confirmedPhone, result.link, {
            companyName: company.name,
            documentName: selectedTemplate.name,
            signerName: externalSigner.name,
            operatorName: printedBy,
          });
          if (!whatsappUrl) throw new Error("Não foi possível preparar o convite de assinatura.");
          if (prepareWhatsAppDraft) {
            whatsappDraft={phone:confirmedPhone,name:result.request.external_signer_name||externalSigner.name,message:signatureInviteText(whatsappUrl)};
          } else if (unionAvailableRef.current === true) {
            if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
            await sendOrderSignatureViaUnionWhatsApp({
              organizationId: order.organization_id, orderId: order.id,
              phone: confirmedPhone, signerName: result.request.external_signer_name || externalSigner.name,
              message: signatureInviteText(whatsappUrl),
            });
          } else if (whatsappTab && !whatsappTab.closed) {
            whatsappTab.location.replace(whatsappUrl);
          } else whatsappWarning = channelStatusError || "A assinatura foi criada. Compartilhe o link pelo QR Code.";
        } catch (whatsappError) {
          if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
          whatsappWarning = systemErrorMessage(
            whatsappError,
            "A solicitação foi criada, mas não foi possível enviar o link pelo WhatsApp.",
          );
        }
      } else {
        if(whatsappTab&&!whatsappTab.closed)whatsappTab.close();
        if(externalSigner&&selectedSignerPhone&&confirmedPhone!==selectedSignerPhone)whatsappWarning="O telefone cadastrado mudou durante a preparação. Use o QR Code ou confira o contato antes de enviar.";
      }
      onCreated({
        link: result.link,
        whatsapp_draft:whatsappDraft,
        email_warning: result.email_warning,
        whatsapp_warning: whatsappWarning,
        finalization_warning: frozenResult.final_pdf_hash ? null : result.finalization_warning,
        request: result.request,
      });
      onClose();
    } catch (submitError) {
      if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
      if (createdRequestId) {
        try { await cancelSignatureRequest(order.organization_id, createdRequestId); }
        catch { /* best effort: prevent a partially prepared link from remaining active */ }
        void refreshRequests();
      }
      const message = systemErrorMessage(submitError, "Não foi possível criar a solicitação de assinatura.");
      if (message.includes("Já existe uma solicitação ativa")) refreshRequests();
      notifyAdmin(message, "error");
    } finally {
      setSaving(false);
    }
  };

  const preparing = checkingRequests || saving;

  const formFooter = preparing ? null : <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <BtnSecondary onClick={onClose} disabled={saving}>{embedded ? "Voltar" : "Cancelar"}</BtnSecondary>
      <BtnPrimary
        onClick={() => void (previousAttemptRequest ? cancelPreviousAttemptRequest() : activeRequest ? reuseExisting() : submit())}
        loading={saving}
        loadingText={prepareWhatsAppDraft?"Preparando...":"Enviando..."}
        disabled={onlineTemplates.length === 0 || checkingRequests || Boolean(currentRequestsError) || saving || (previousAttemptRequest&&!hasPermission("documents.signatures.cancel"))}
      >{previousAttemptRequest?"Cancelar assinatura anterior":activeRequest ? (existingMatchesSigner ? (prepareWhatsAppDraft?"Abrir atendimento":"Reenviar link existente") : "Ver link existente") : (prepareWhatsAppDraft?"Criar e continuar":"Criar e enviar")}</BtnPrimary>
    </div>;
  const formContent = <>
    {preparing ? (
      <div className="flex min-h-[240px] items-center justify-center" role="status" aria-live="polite">
        <LoadingState text={saving?"Preparando assinatura...":"Preparando envio para assinatura..."} delayMs={0} />
      </div>
    ) : <div className="space-y-5">
        {channelStatusError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{channelStatusError}</p>}
        {currentRequestsError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{currentRequestsError}</p>}
        {activeRequest && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
          <p className="font-bold">Este modelo já possui uma assinatura {activeRequest.status === "viewed" ? "visualizada" : "pendente"}.</p>
          <p className="mt-1">Assinante: {activeRequest.external_signer_name || "não informado"}. O link é válido até {new Date(activeRequest.expires_at).toLocaleString("pt-BR")}.</p>
          <p className="mt-1">{previousAttemptRequest ? "Esta solicitação pertence a uma tentativa anterior. Cancele-a antes de solicitar o termo da devolução atual." : existingMatchesSigner
            ? "Reenvie o link existente, sem gerar outro documento."
            : "O link pertence ao assinante acima e não será enviado ao contato selecionado. Para gerar outro documento, cancele a solicitação anterior em Documentos → Assinaturas eletrônicas."}</p>
        </div>}
        {onlineTemplates.length === 0 ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">Nenhum modelo ativo está marcado com “Permitir assinatura online”.</div> : <>
          {(!embedded || onlineTemplates.length > 1) && <div>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Modelo</label>
            <AdminSelect value={templateId} onValueChange={value => { setTemplateId(value); setFieldErrors({}); }} ariaLabel="Modelo de documento" options={onlineTemplates.map(template => ({ value: template.id, label: template.name }))} />
          </div>}

          {!embedded && selectedTemplate && <div className="grid gap-3 sm:grid-cols-3">
            <Info label="Assinatura do cliente" value={selectedTemplate.require_external_signature ? "Obrigatória" : "Não exigida"} />
            <Info label="Validade do link" value={`${selectedTemplate.signature_link_ttl_hours || 72} horas`} />
            <Info label="OS" value={String(order.os_number || "—")} />
          </div>}

          {selectedTemplate?.require_external_signature && <section className="space-y-3">
            <AdminFieldLabel label="Assinante"/>
            <AdminSelect value={signerType} onValueChange={value => { setSignerType(value as "customer" | "contact"); setFieldErrors({}); }} ariaLabel="Tipo de assinante" options={signerOptions} />
            {signerType === "customer" ? <div>
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-3">
                <Info label="Nome" value={customerName(customer) || "Não informado"} />
                <Info label="CPF/CNPJ" value={displayDocument(customerDocument(customer))} />
                <Info label="WhatsApp" value={displayPhone(customer.whatsapp || customer.phone) || "Não informado"} extra={<WhatsAppValidatedMark customerRef={customer.id || order?.customer_id} whatsapp={customer.whatsapp} className="mt-0.5" organizationId={order?.organization_id} />} />
              </div>
              {fieldErrors.customer && <p className="mt-2 text-xs font-semibold text-destructive">{fieldErrors.customer}</p>}
            </div> : <div className="space-y-3">
              {contacts.length>0&&<div><AdminFieldLabel label="Contato cadastrado"/><AdminSelect value={contactId} onValueChange={chooseContact} ariaLabel="Contato cadastrado" options={[{value:"",label:"Informar manualmente"},...contacts.map(c=>({value:c.id,label:c.name+(c.whatsapp||c.phone?" · "+displayPhone(c.whatsapp||c.phone):"")}))]}/></div>}
              {contactsLoading&&<p className="text-xs text-muted-foreground">Consultando contatos cadastrados…</p>}
              {contactsError&&<p className="text-xs text-muted-foreground">{contactsError}</p>}
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Nome" required error={fieldErrors.contactName}><input className={INPUT} value={contactName} readOnly={!!selectedContact} onChange={event => { setFieldErrors(current => ({ ...current, contactName: undefined })); setContactName(event.target.value); }} /></Field>
                <Field label="CPF" required error={fieldErrors.contactDocument}><input className={INPUT} value={contactDocument} onChange={event => { setFieldErrors(current => ({ ...current, contactDocument: undefined })); setContactDocument(formatCpf(event.target.value)); }} inputMode="numeric" maxLength={14}/></Field>
                <Field label="WhatsApp" error={fieldErrors.contactPhone}><input className={INPUT} value={contactPhone} readOnly={!!(selectedContact?.whatsapp||selectedContact?.phone)} onChange={event => { setFieldErrors(current => ({ ...current, contactPhone: undefined })); setContactPhone(formatPhoneInput(event.target.value,contactPhone,event.target.selectionStart)); }} inputMode="tel" placeholder="Opcional"/></Field>
              </div>
            </div>}
          </section>}

        </>}

    </div>}
  </>;
  if (embedded) {
    return <div className="space-y-4" data-signature-inline-step="true">
      {formContent}
      {formFooter && <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">{formFooter}</div>}
    </div>;
  }
  return <AdminDialog
    open
    onClose={onClose}
    title="Enviar para assinatura"
    description="Selecione o assinante."
    minimizable={!saving}
    closable={!saving}
    className="max-w-3xl"
    preparing={preparing}
    preparingKey={order?.id}
    preparingText="Preparando assinatura..."
    footer={formFooter}
  >
    {formContent}
  </AdminDialog>;
}

function Field({ label, required=false, error, children }: { label: string; required?:boolean; error?: string; children: React.ReactNode }) {
  return <div className="min-w-0"><AdminFieldLabel label={label} required={required}/>{children}{error && <span className="mt-1 block text-xs font-semibold text-destructive">{error}</span>}</div>;
}

function Info({ label, value, extra }: { label: string; value: string; extra?: React.ReactNode }) {
  return <div className="min-w-0"><div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</div><div className="mt-1 break-words text-xs font-semibold text-foreground">{value}</div>{extra}</div>;
}
