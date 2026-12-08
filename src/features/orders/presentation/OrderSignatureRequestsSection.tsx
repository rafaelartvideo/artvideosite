import { supabase } from "@/lib/supabase";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { generatedFileName } from "@/shared/domain/generated-file-name";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Ban,
  Clipboard,
  Download,
  ExternalLink,
  FileSignature,
  History,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  DOCUMENT_SIGNATURE_STATUS_LABELS,
  type DocumentSignatureAuditEvent,
  type DocumentSignatureRequestSummary,
} from "@/features/documents/domain/document-signature";
import { buildSignatureWhatsAppUrl, isActiveSignatureStatus } from "@/features/documents/domain/document-signature-ui.mjs";
import type { PrintTemplate } from "@/features/documents/domain/print-template";
import { isLegacyRejectedQuoteReturn, isOrderTerminalSignatureEligible } from "../domain/order-terminal-document-visibility";
import {
  cancelSignatureRequest,
  getSignatureAdminLink,
  getSignatureAudit,
  getSignedSignatureDocument,
  listOrderSignatureRequests,
  resendSignatureEmail,
} from "@/features/documents/infrastructure/document-signatures.repository";
import { getCompanyPrintContext } from "@/features/settings/infrastructure/company-settings.repository";
import { getOrderWhatsAppAvailability, sendOrderSignatureViaUnionWhatsApp, signatureInviteText } from "../application/order-signature-whatsapp";
import { formatDateTime } from "@/shared/domain/formatters";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { AdminCard, AdminDialog, AdminIconButton, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { PdfPreviewDialog } from "@/shared/ui/admin/PdfPreviewDialog";
import { OrderSignatureRequestDialog } from "./OrderSignatureRequestDialog";
import { signatureRequestCreationFeedback } from "@/features/documents/domain/document-signature-feedback.mjs";
import { SignatureQrDialog } from "./SignatureQrDialog";
import { useWhatsAppConversationModal } from "@/features/whatsapp-channels/presentation/WhatsAppConversationModal";

type PermissionCheck = (permission: string) => boolean;

type Props = {
  order: any;
  templates: PrintTemplate[];
  usedItems: any[];
  partRequests: any[];
  history: any[];
  printedBy?: string | null;
  hasPermission: PermissionCheck;
  sendRequestNonce?: number;
  onSendRequestHandled?: () => void;
  onSignatureDraft?:(draft:{phone:string;name:string;message:string},link:string)=>void;
};

const statusClasses: Record<string, string> = {
  pending: STATUS_TONE_CLASSES.pending.badge,
  viewed: STATUS_TONE_CLASSES.info.badge,
  signed: STATUS_TONE_CLASSES.success.badge,
  expired: STATUS_TONE_CLASSES.danger.badge,
  cancelled: STATUS_TONE_CLASSES.danger.badge,
};

const eventLabels: Record<string, string> = {
  created: "Solicitação criada",
  email_sent: "Convite enviado por e-mail",
  email_failed: "Falha no envio do convite",
  email_resent: "Convite reenviado por e-mail",
  link_viewed: "Link visualizado",
  identity_verified: "Identidade confirmada",
  identity_failed: "Falha na confirmação da identidade",
  otp_sent: "Código enviado",
  otp_failed: "Código informado incorretamente",
  otp_verified: "Código validado",
  consent_accepted: "Aceite eletrônico confirmado",
  signature_captured: "Assinatura do cliente capturada",
  pdf_generated: "PDF final imutável gerado",
  signed: "Documento assinado",
  final_copy_emailed: "Cópia final enviada por e-mail",
  final_copy_email_failed: "Falha ao enviar a cópia final",
  cancelled: "Solicitação cancelada",
  expired: "Solicitação expirada",
};

function statusBadge(status: string) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase ${statusClasses[status] || STATUS_TONE_CLASSES.neutral.badge}`}>{DOCUMENT_SIGNATURE_STATUS_LABELS[status as keyof typeof DOCUMENT_SIGNATURE_STATUS_LABELS] || status}</span>;
}

export function OrderSignatureRequestsSection({
  order,
  templates,
  usedItems,
  partRequests,
  history,
  printedBy,
  hasPermission,
  sendRequestNonce = 0,
  onSendRequestHandled,
  onSignatureDraft,
}: Props) {
  const [requests, setRequests] = useState<DocumentSignatureRequestSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [requestsError, setRequestsError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createdQrLink, setCreatedQrLink] = useState<string | null>(null);
  const {openWhatsAppConversation,whatsAppModal}=useWhatsAppConversationModal();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [auditRequest, setAuditRequest] = useState<DocumentSignatureRequestSummary | null>(null);
  const [auditEvents, setAuditEvents] = useState<DocumentSignatureAuditEvent[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<{ source: string; title: string; fileName: string } | null>(null);

  const [unionConnected,setUnionConnected]=useState<boolean|null>(null);
  useEffect(()=>{
    let active=true;
    void getOrderWhatsAppAvailability(order.organization_id)
      .then(connected=>{if(active)setUnionConnected(connected);})
      .catch(()=>{if(active)setUnionConnected(null);});
    return()=>{active=false;};
  },[order.organization_id]);


  const canView = hasPermission("documents.signatures.view");
  const canSend = hasPermission("documents.signatures.send");
  const canResend = hasPermission("documents.signatures.resend");
  const canCancel = hasPermission("documents.signatures.cancel");
  const canAudit = hasPermission("documents.signatures.audit");
  const onlineTemplates = useMemo(() => templates.filter(template =>
    template.is_active !== false && template.allow_online_signature === true
      && isOrderTerminalSignatureEligible(template.document_type,order)
  ), [templates,order?.completed_at,order?.closure_outcome]);
  // O histórico de solicitações é independente da disponibilidade do modelo
  // para novas assinaturas ou impressão; inclui termos antes do fechamento.
  const visibleRequests = requests;

  const load = useCallback(async () => {
    if (!canView || !order?.organization_id || !order?.id) return;
    setLoading(true);
    setRequestsError("");
    try {
      setRequests(await listOrderSignatureRequests(order.organization_id, order.id));
    } catch (error) {
      const message = systemErrorMessage(error, "Não foi possível consultar assinaturas anteriores.");
      setRequestsError(message);
      setMessage({ text: message, type: "error" });
    } finally {
      setLoading(false);
    }
  }, [canView, order?.organization_id, order?.id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(()=>{
    if(!canView||!order?.id)return;
    const channel=supabase.channel("os-document-signatures:"+order.id)
      .on("postgres_changes",{event:"*",schema:"public",table:"document_signature_requests",filter:"service_order_id=eq."+order.id},()=>{void load();}).subscribe();
    return()=>{void supabase.removeChannel(channel);};
  },[canView,order?.id,load]);

  useEffect(() => {
    if (!sendRequestNonce || !canSend || onlineTemplates.length === 0) return;
    setCreateOpen(true);
    onSendRequestHandled?.();
  }, [sendRequestNonce, canSend, onlineTemplates.length, onSendRequestHandled]);

  if (!canView) return <div className="rounded-xl border border-dashed border-[#0d1b2e]/10 px-4 py-10 text-center text-xs text-[#5a6a82]">Você não possui permissão para visualizar assinaturas eletrônicas.</div>;

  const withBusy = async (requestId: string, action: () => Promise<void>) => {
    if (busyId) return;
    setBusyId(requestId);
    setMessage(null);
    try { await action(); }
    catch (error) { setMessage({ text: systemErrorMessage(error), type: "error" }); }
    finally { setBusyId(null); }
  };

  const getLink = async (request: DocumentSignatureRequestSummary) => getSignatureAdminLink(order.organization_id, request.id);

  const openLink = (request: DocumentSignatureRequestSummary) => withBusy(request.id, async () => {
    const link = await getLink(request);
    window.open(link, "_blank", "noopener,noreferrer");
  });

  const copyLink = (request: DocumentSignatureRequestSummary) => withBusy(request.id, async () => {
    const link = await getLink(request);
    await navigator.clipboard.writeText(link);
    setMessage({ text: "Link de assinatura copiado.", type: "success" });
  });

  const openWhatsApp = (request: DocumentSignatureRequestSummary) => {
    if (busyId) return;
    // Reservar a aba só enquanto o canal não estiver confirmado como ativo.
    const tab = unionConnected === false || unionConnected === null
      ? window.open("about:blank", "_blank") : null;
    if (tab) tab.opener = null;
    void withBusy(request.id, async () => {
      try {
        if (!request.external_signer_phone)
          throw new Error("O assinante não possui WhatsApp/telefone nesta solicitação.");
        const [connected,link,company] = await Promise.all([
          getOrderWhatsAppAvailability(order.organization_id),
          getLink(request),
          getCompanyPrintContext(order.organization_id),
        ]);
        const whatsappUrl = buildSignatureWhatsAppUrl(request.external_signer_phone, link, {
          companyName: company.name, documentName: request.template_name_snapshot,
          signerName: request.external_signer_name, operatorName: printedBy,
        });
        if (!whatsappUrl) throw new Error("Não foi possível preparar o convite.");
        if (connected) {
          if (tab && !tab.closed) tab.close();
          await sendOrderSignatureViaUnionWhatsApp({
            organizationId:order.organization_id,orderId:order.id,
            phone:request.external_signer_phone,
            signerName:request.external_signer_name || "",
            message:signatureInviteText(whatsappUrl),
          });
          setMessage({text:"Convite enviado pelo WhatsApp da Union.",type:"success"});
        } else if (tab && !tab.closed) {
          tab.location.replace(whatsappUrl);
        } else throw new Error("O canal está desconectado. Abra novamente para usar o WhatsApp Web.");
        setUnionConnected(connected);
      } catch (error) {
        if (tab && !tab.closed) tab.close();
        throw error;
      }
    });
  };

  const resend = (request: DocumentSignatureRequestSummary) => withBusy(request.id, async () => {
    const result = await resendSignatureEmail(order.organization_id, request.id);
    setMessage({ text: `Convite reenviado para ${result.recipient}.`, type: "success" });
    await load();
  });

  const openSignedPdf = (request: DocumentSignatureRequestSummary) => withBusy(request.id, async () => {
    const result = await getSignedSignatureDocument(order.organization_id, request.id);

    setPdfPreview({
      source: result.download_url,
      title: `PDF assinado · ${request.template_name_snapshot || "Documento"}`,
      fileName: generatedFileName(request.template_name_snapshot || "Documento assinado", request.order_number_snapshot || "OS"),
    });
  });

  const downloadSignedPdf = (request: DocumentSignatureRequestSummary) => withBusy(request.id, async () => {
    const result = await getSignedSignatureDocument(order.organization_id, request.id);
    const anchor = document.createElement("a");
    anchor.href = result.download_url;
    anchor.download = generatedFileName(request.template_name_snapshot || "Documento assinado", request.order_number_snapshot || "OS");
    anchor.rel = "noreferrer";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  });

  const verifySignedDocument = (request: DocumentSignatureRequestSummary) => withBusy(request.id, async () => {
    const result = await getSignedSignatureDocument(order.organization_id, request.id);
    window.open(result.verification_url, "_blank", "noopener,noreferrer");
  });

  const cancel = (request: DocumentSignatureRequestSummary) => {
    if (!window.confirm("Cancelar esta solicitação de assinatura? O link deixará de aceitar assinatura.")) return;
    void withBusy(request.id, async () => {
      await cancelSignatureRequest(order.organization_id, request.id);
      setMessage({ text: "Solicitação cancelada.", type: "success" });
      await load();
    });
  };

  const openAudit = (request: DocumentSignatureRequestSummary) => {
    setAuditRequest(request);
    setAuditEvents([]);
    setAuditLoading(true);
    void getSignatureAudit(order.organization_id, request.id)
      .then(setAuditEvents)
      .catch(error => setMessage({ text: systemErrorMessage(error), type: "error" }))
      .finally(() => setAuditLoading(false));
  };

  return <>
    <PdfPreviewDialog
      open={Boolean(pdfPreview)}
      source={pdfPreview?.source ?? null}
      title={pdfPreview?.title}
      fileName={pdfPreview?.fileName}
      onClose={() => setPdfPreview(null)}
    />

    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-sm font-bold text-foreground">Assinaturas eletrônicas</h2><p className="mt-1 text-xs text-muted-foreground">Termos assinados, solicitações e histórico de emissão.</p></div>
        <AdminIconButton ariaLabel="Atualizar assinaturas" title="Atualizar" onClick={() => void load()} disabled={loading}><RefreshCw size={15} /></AdminIconButton>
      </div>

      {isLegacyRejectedQuoteReturn(order) && <div className="rounded-lg border border-border bg-muted/30 px-3 py-3 text-xs text-foreground">
        <strong className="block font-semibold">Termo complementar de devolução</strong>
        <p className="mt-1 text-muted-foreground">Esta OS foi encerrada em {formatDateTime(order.completed_at,"—")}. A assinatura feita agora registra uma formalização posterior; não altera a data de encerramento, a evidência original nem o Financeiro.</p>
      </div>}
      {message && <div className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs ${message.type === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"}`}><span className="min-w-0 break-words">{message.text}</span><button type="button" onClick={() => setMessage(null)}><X size={13} /></button></div>}

      {canSend && onlineTemplates.length === 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">Nenhum modelo ativo está marcado com “Permitir assinatura online”. Configure em Operação → Documentos.</div>}

      {loading ? <LoadingState text="Carregando assinaturas..." /> : visibleRequests.length === 0 ? <div className="rounded-xl border border-dashed border-[#0d1b2e]/10 px-4 py-10 text-center"><FileSignature size={24} className="mx-auto text-[#8a98aa]" /><p className="mt-2 text-sm font-bold text-[#0d1b2e]">Nenhuma solicitação</p><p className="mt-1 text-xs text-[#5a6a82]">Os documentos enviados para assinatura aparecerão aqui.</p></div> : <div className="space-y-3">{visibleRequests.map(request => {
        const active = isActiveSignatureStatus(request.status);
        const signed = request.status === "signed";
        const busy = busyId === request.id;
        const finalPdfHash = String((request as any).final_pdf_hash || "");
        return <AdminCard key={request.id} className="p-4 shadow-none">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2"><h3 className="min-w-0 truncate text-sm font-black text-[#0d1b2e]">{request.template_name_snapshot}</h3>{statusBadge(request.status)}</div>
              <div className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                <Meta label="Assinante" value={request.external_signer_name || (request.require_external_signature ? "—" : "Somente funcionário")} />
                <Meta label="Funcionário" value={request.employee_name || (request.require_employee_signature ? "—" : "Não exigido")} />
                <Meta label="Criada em" value={formatDateTime(request.created_at, "—")} />
                {signed ? <Meta label="Assinado em" value={formatDateTime(request.signed_at, "—")} /> : <Meta label="Validade" value={formatDateTime(request.expires_at, "—")} />}
                <Meta label="Primeira visualização" value={request.first_viewed_at ? formatDateTime(request.first_viewed_at, "—") : "Ainda não visualizado"} />
                <Meta label="Código" value={request.verification_code} mono />
                {signed && finalPdfHash && <div className="sm:col-span-2 lg:col-span-3"><Meta label="Hash do PDF final (SHA-256)" value={finalPdfHash} mono /></div>}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1 border-t border-[#0d1b2e]/8 pt-3 md:max-w-[240px] md:justify-end md:border-l md:border-t-0 md:pl-3 md:pt-0">
              {signed && <>
                <AdminIconButton ariaLabel="Visualizar documento assinado" title="Ver PDF assinado" disabled={busy} onClick={() => void openSignedPdf(request)}><ExternalLink size={15} /></AdminIconButton>
                <AdminIconButton ariaLabel="Baixar documento assinado" title="Baixar PDF" disabled={busy} onClick={() => void downloadSignedPdf(request)}><Download size={15} /></AdminIconButton>
                <AdminIconButton ariaLabel="Verificar autenticidade do documento" title="Verificar autenticidade" disabled={busy} onClick={() => void verifySignedDocument(request)}><ShieldCheck size={15} /></AdminIconButton>
              </>}
              {active && request.require_external_signature && <>
                <AdminIconButton ariaLabel="Abrir link de assinatura" title="Abrir link" disabled={busy} onClick={() => void openLink(request)}><ExternalLink size={15} /></AdminIconButton>
                <AdminIconButton ariaLabel="Copiar link de assinatura" title="Copiar link" disabled={busy} onClick={() => void copyLink(request)}><Clipboard size={15} /></AdminIconButton>
                <AdminIconButton ariaLabel="Enviar ou abrir convite de assinatura no WhatsApp" title="WhatsApp" disabled={busy || !request.external_signer_phone} onClick={() => void openWhatsApp(request)}><WhatsAppBrandIcon size={15} /></AdminIconButton>
                {canResend && request.external_signer_email && <AdminIconButton ariaLabel="Reenviar convite por e-mail" title="Reenviar e-mail" disabled={busy} onClick={() => void resend(request)}><Mail size={15} /></AdminIconButton>}
              </>}
              {canAudit && <AdminIconButton ariaLabel="Ver auditoria da assinatura" title="Auditoria" disabled={busy} onClick={() => openAudit(request)}><History size={15} /></AdminIconButton>}
              {active && canCancel && <AdminIconButton ariaLabel="Cancelar solicitação de assinatura" title="Cancelar solicitação" disabled={busy} className="border-red-300 text-red-600 hover:bg-red-50" onClick={() => cancel(request)}><Ban size={15} /></AdminIconButton>}
            </div>
          </div>
        </AdminCard>;
      })}</div>}
    </div>

    {whatsAppModal}
    <SignatureQrDialog link={createdQrLink} onClose={() => setCreatedQrLink(null)} />
    {createOpen && <OrderSignatureRequestDialog
      open={createOpen}
      prepareWhatsAppDraft
      order={order}
      templates={onlineTemplates}
      usedItems={usedItems}
      partRequests={partRequests}
      history={history}
      printedBy={printedBy}
      existingRequests={requests}
      requestsLoading={loading}
      requestsError={requestsError}
      onRefreshRequests={() => void load()}
      onClose={() => setCreateOpen(false)}
      onCreated={result => {
        if(result.link&&result.whatsapp_draft&&onSignatureDraft){onSignatureDraft(result.whatsapp_draft,result.link);}
        else if(result.link&&result.whatsapp_draft&&hasPermission("whatsapp.inbox.view")&&hasPermission("whatsapp.inbox.send")){
          const draft=result.whatsapp_draft;
          openWhatsAppConversation({organizationId:order.organization_id,source:{kind:"order",orderId:order.id,customerId:order.customer_id||undefined,phone:draft.phone,customerName:draft.name,initialMessage:draft.message,signatureLink:result.link,signatureRecipientPhone:draft.phone}});
        }else if (result.link) setCreatedQrLink(result.link);
        const feedback = signatureRequestCreationFeedback(result);
        setMessage({ text: feedback.message, type: feedback.type });
        void load();
      }}
    />}

    {auditRequest && <AdminDialog
      open
      onClose={() => setAuditRequest(null)}
      title="Auditoria da assinatura"
      description={`${auditRequest.template_name_snapshot} · ${auditRequest.verification_code}`}
      className="max-w-xl"
      footer={<BtnSecondary onClick={() => setAuditRequest(null)}>Fechar</BtnSecondary>}
    >
      <div className="space-y-3">{auditLoading ? <LoadingState text="Carregando auditoria..." /> : auditEvents.length === 0 ? <p className="py-8 text-center text-sm text-[#5a6a82]">Nenhum evento registrado.</p> : auditEvents.map(event => <div key={event.id} className="rounded-xl border border-[#0d1b2e]/10 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-black text-[#0d1b2e]">{eventLabels[event.event_type] || event.event_type}</span><span className="text-[10px] font-semibold text-[#5a6a82]">{formatDateTime(event.created_at, "—")}</span></div><div className="mt-2 grid gap-2 text-[10px] text-[#5a6a82] sm:grid-cols-2"><span>Origem: {event.actor_type}</span><span>IP: {event.ip_address || "—"}</span>{event.user_agent && <span className="break-words sm:col-span-2">Navegador: {event.user_agent}</span>}</div></div>)}</div>
    </AdminDialog>}
  </>;
}

function Meta({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div className="min-w-0"><div className="text-[9px] font-black uppercase tracking-[0.1em] text-[#8a98aa]">{label}</div><div className={`mt-1 min-w-0 break-words text-xs font-semibold text-[#0d1b2e] ${mono ? "font-mono" : ""}`}>{value}</div></div>;
}
