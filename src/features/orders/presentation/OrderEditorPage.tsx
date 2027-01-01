import { useEffect, useMemo, useRef } from "react";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { createCatalogEntryByName } from "../application/order-equipment-inline-create";
import { shouldOfferInvoiceField } from "../domain/invoice-draft";
import { DEFAULT_INVOICE_WARRANTY_DAYS } from "../domain/invoice-warranty-period.mjs";
import { OrderInvoiceField } from "./OrderInvoiceField";
import { useScopedMobileSessionOwner } from "@/features/device-capture/infrastructure/scoped-mobile-session-owner";
import { closeMobileOrderEditSession, type MobileOrderEditSession } from "../infrastructure/order-mobile-edit.gateway";
import { createDeviceCaptureOwner, disposeDeviceCaptureOwner } from "./DeviceCaptureBridge";
import { ExternalLink, PanelTop, X } from "lucide-react";
import { AdminDialog, AdminPage, AdminIconButton, AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { AdminSegmentedControl } from "@/shared/ui/admin/AdminLayout";
import { useAuth } from "@/lib/auth";
import { useOrganizationOrderRules } from "../application/useOrganizationOrderRules";
import { defaultRules, resolveRules, type RuleSet } from "../domain/order-rules";
import { configuredEquipmentIdentifiers } from "../infrastructure/order-active-warranty.repository";
import { OrderActiveWarrantyNotice } from "./OrderActiveWarrantyNotice";
import { OrderCustomValues } from "./OrderCustomValues";
import { OrderCustomerSection } from "@/features/orders/presentation/OrderCustomerSection";
import { hasPendingEquipment } from "../domain/order-provisional-equipment";
import { OrderEquipmentSection } from "@/features/orders/presentation/OrderEquipmentSection";
import { OrderFormActions } from "@/features/orders/presentation/OrderFormActions";
import { OrderInformationSection, OrderOnsiteScheduleSection } from "@/features/orders/presentation/OrderInformationSection";
import { OrderMobileEditBridge } from "@/features/orders/presentation/OrderMobileEditBridge";
import { NOOP_METRIC_CONTROLLER, type MetricSessionController } from "@/features/operational-metrics/application/useMetricSession";
import { OrderServiceLocationSection } from "@/features/orders/presentation/OrderServiceLocationSection";
import type { useOrderCustomerPersistence } from "@/features/orders/application/useOrderCustomerPersistence";
import type { useOrderCustomerSelection } from "@/features/orders/application/useOrderCustomerSelection";
import type { useOrderEditorWorkflow } from "@/features/orders/application/useOrderEditorWorkflow";
import type { useOrderFormState } from "@/features/orders/application/useOrderFormState";
import type { useOrderImages } from "@/features/orders/application/useOrderImages";
import type { useOrderServiceAddress } from "@/features/orders/application/useOrderServiceAddress";
import type { useOrdersWorkspace } from "@/features/orders/application/useOrdersWorkspace";
import { useUnvalidatedWhatsAppGate } from "@/features/customers/application/useUnvalidatedWhatsAppGate";
import { ORDER_CREATION_PROMPT, UnvalidatedWhatsAppPrompt } from "@/features/customers/presentation/UnvalidatedWhatsAppPrompt";
type PermissionCheck = (permission: string) => boolean;
interface OrderEditorPageProps { inlineReceipt?: boolean; initialIntake?: import("../intake/order-intake.repository").IntakePrefill | null; visible: boolean; saving: boolean; suppressEquipmentNotice?: boolean; workspace: ReturnType<typeof useOrdersWorkspace>; formState: ReturnType<typeof useOrderFormState>; images: ReturnType<typeof useOrderImages>; customers: ReturnType<typeof useOrderCustomerSelection>; address: ReturnType<typeof useOrderServiceAddress>; customerPersistence: ReturnType<typeof useOrderCustomerPersistence>; hasPermission: PermissionCheck; getSituations: (serviceTypeId: string,currentSituationId?: string,currentSituation?: any) => any[]; getSla: (serviceTypeId?: string,situationId?: string,relatedSituation?: any) => { hours: number; isDefault: boolean } | null; onSelectCustomer: ReturnType<typeof useOrderEditorWorkflow>["selectCustomer"]; onSave: () => Promise<unknown>; onClose?: () => void; embeddedDialog?: boolean; preparingEmbedded?: boolean; detached?: boolean; onDetach?: () => void; onReintegrate?: () => void; onDraftInteraction?: () => void; openingMetrics?: MetricSessionController; }
export function OrderEditorPage({ inlineReceipt = false, initialIntake, visible,saving,suppressEquipmentNotice = false,workspace,formState,images,customers,address,customerPersistence,hasPermission,getSituations,getSla,onSelectCustomer,onSave,onClose,embeddedDialog = false,preparingEmbedded = false,detached = false,onDetach,onReintegrate,onDraftInteraction,openingMetrics = NOOP_METRIC_CONTROLLER }: OrderEditorPageProps) {
  const { activeOrganizationId } = useAuth();
  const orderRulesQuery = useOrganizationOrderRules(activeOrganizationId);
  const rules:RuleSet=formState.editingOS?((formState.editingOS.order_rules_snapshot as RuleSet|null)||defaultRules):resolveRules(orderRulesQuery.data||[],formState.form.service_type_id,formState.form.equipment_type_id);
  const captureOwner = useMemo(createDeviceCaptureOwner, [activeOrganizationId, formState.formOpen, formState.editingOS?.id, inlineReceipt]);
  useEffect(() => {
    captureOwner.disposed = false;
    return () => disposeDeviceCaptureOwner(captureOwner);
  }, [captureOwner]);
  const editSessionOwner = useScopedMobileSessionOwner<MobileOrderEditSession>(`${activeOrganizationId||""}:${formState.formOpen}:${formState.editingOS?.id||""}`,closeMobileOrderEditSession);
  // Medição de abertura: consultas e salvamento são "processamento do sistema", não inatividade do usuário.
  // Somente o estado de carregamento é lido; nada do que o usuário digita.
  const metricsBusyKey = [saving && "save", customers.customerSearchLoading && "customer_search", customers.selectingCustomer && "customer_select", address.ibgeStatesLoading && "ibge_states", address.ibgeCitiesLoading && "ibge_cities", address.serviceZipLoading && "zip", workspace.loading && "workspace", orderRulesQuery.isPending && "rules"].filter(Boolean).join("|");
  useEffect(() => { openingMetrics.setBusy(metricsBusyKey ? metricsBusyKey.split("|") : []); }, [openingMetrics, metricsBusyKey]);
  const metricsAuxStep = formState.quickCustomer ? "customer" : formState.quickEquipment ? "equipment" : null;
  useEffect(() => { openingMetrics.setAuxStep(metricsAuxStep); }, [openingMetrics, metricsAuxStep]);
  // Nota fiscal em garantia: o campo só existe com a configuração da empresa ativa e tipo de atendimento classificado como garantia.
  const invoiceCompanySettings = useCompanySettingsQuery(activeOrganizationId);
  const invoiceRequirement: "optional" | "required" = invoiceCompanySettings.data?.warranty_invoice_requirement === "required" ? "required" : "optional";
  const offerInvoice = !inlineReceipt && !formState.editingOS && hasPermission("orders.create") && shouldOfferInvoiceField({
    settings: { enabled: invoiceCompanySettings.data?.warranty_invoice_lookup_enabled === true },
    serviceTypes: workspace.serviceTypes, serviceTypeId: formState.form.service_type_id, editing: Boolean(formState.editingOS),
    provisional: (formState.form.equipment_provisional_fields?.length ?? 0) > 0,
  });
  const { invoiceDraft, setInvoiceDraft } = formState;
  const orderCustomerRef: string | null = customers.selectedCustomer?.id || null;
  const orderWhatsapp = String((customers.editingCustomer ? customers.customerDraft.whatsapp : customers.selectedCustomer?.whatsapp) ?? "");
  const whatsAppGate = useUnvalidatedWhatsAppGate({ organizationId: activeOrganizationId, customerRef: orderCustomerRef, phone: orderWhatsapp, scope: "order" });
  const savingOrderRef = useRef(false);
  // Cliente ou número alterados encerram a dispensa dada neste fluxo de criação.
  useEffect(() => { formState.whatsAppDismissal?.observe(orderCustomerRef, orderWhatsapp); }, [formState.whatsAppDismissal, orderCustomerRef, orderWhatsapp]);
  const saveOrder = async () => {
    if (savingOrderRef.current) return;
    savingOrderRef.current = true;
    try {
      const dismissal = formState.whatsAppDismissal;
      if (!formState.editingOS && !dismissal?.matches(orderCustomerRef, orderWhatsapp)) {
        const choice = await whatsAppGate.confirm();
        if (choice === "cancel") return;
        if (choice === "dismissed") dismissal?.set(orderCustomerRef, orderWhatsapp);
      }
      await onSave();
    } finally {
      savingOrderRef.current = false;
    }
  };
  // Ao sair de um tipo de garantia a nota consultada é preservada em memória (não é anexada nem perdida em silêncio) e volta se o tipo voltar.
  if (!visible) return null;
  const { equipmentTypes,equipmentBrands,equipmentModels,serviceTypes,serviceTypeSituations,employees,situations } = workspace;
  const { editingOS,selectedTechnicianIds,setSelectedTechnicianIds,selectedSellerIds,setSelectedSellerIds,setQuickEquipment,setQuickCustomer,form,setForm,needsScheduling,setNeedsScheduling,hasAccessories,setHasAccessories,updateField,closeOrderForm } = formState;
  const { orderImages,addOrderImages,removeOrderImage,setViewImage } = images;
  const equipmentLocked = Boolean(editingOS && !inlineReceipt && hasPendingEquipment(editingOS));
  const isDisposal = serviceTypes.some((type: any) => type.id === form.service_type_id && type.is_disposal === true);
  const technicalFieldsForType = (typeId: string | null) => (typeId ? workspace.technicalFieldLinks.filter((link: any) => link.equipment_type_id === typeId) : [])
    .map((link: any) => link.technical_field || workspace.technicalFields.find((field: any) => field.id === link.technical_field_id))
    .filter((field: any) => field && field.is_active !== false)
    .map((field: any) => ({ id: String(field.id), label: String(field.label || ""), field_key: String(field.field_key || ""), is_active: field.is_active }));
  // Cadastro direto pelo campo do equipamento (nota fiscal): reaproveita o dropdown, sem abrir outro formulário.
  const createCatalogEntry = async (kind: "type" | "brand" | "model", name: string) => {
    try {
      const { record, created } = await createCatalogEntryByName({ kind, name, typeId: form.equipment_type_id, brandId: form.equipment_brand_id });
      if (kind === "type") {
        workspace.setEquipmentTypes(current => current.some((item: any) => item.id === record.id) ? current : [...current, record]);
        setForm(current => ({ ...current, equipment_type_id: record.id, equipment_type_search: "", equipment_brand_id: "", equipment_model_id: "", equipment_brand_search: "", equipment_model_search: "", technicalValues: {} }));
      } else if (kind === "brand") {
        workspace.setEquipmentBrands(current => current.some((item: any) => item.id === record.id) ? current : [...current, record]);
        setForm(current => ({ ...current, equipment_brand_id: record.id, equipment_brand_search: "", equipment_model_id: "", equipment_model_search: "" }));
      } else {
        workspace.setEquipmentModels(current => current.some((item: any) => item.id === record.id) ? current : [...current, record]);
        setForm(current => ({ ...current, equipment_model_id: record.id, equipment_model_search: "" }));
      }
      notifyAdmin(created ? "Cadastro criado e selecionado." : "Este cadastro já existia e foi selecionado.", "success");
    } catch (error) {
      notifyAdmin(error instanceof Error ? error.message : "Não foi possível cadastrar agora.", "error");
    }
  };
  const applyInvoiceEquipment = (patch: Record<string, unknown>, technicalValues: Record<string, string>) => setForm(current => ({
    ...current, ...patch,
    technicalValues: { ...((patch.technicalValues as Record<string, string> | undefined) ?? current.technicalValues), ...technicalValues },
  }));
  const closePage = () => { if (saving) return; (onClose || closeOrderForm)(); };
  const technicalFields = workspace.technicalFieldLinks.filter((link:any)=>link.equipment_type_id===form.equipment_type_id).map((link:any)=>({...link,technical_field:link.technical_field||workspace.technicalFields.find((field:any)=>field.id===link.technical_field_id)})).filter((link:any)=>Boolean(editingOS)||link.technical_field?.is_active!==false);
  const { customerSearch,customerResults,customerSearchLoading,customerSearchError,selectingCustomer,customerSelectionError,cancelSearchSelection,selectSearchCustomer,retryCustomerSearch,selectedCustomer,editingCustomer,setEditingCustomer,customerDraft,setCustomerDraft,customerAddressDraft,setCustomerAddressDraft,addressExpanded,setAddressExpanded,searchCustomers,clearCustomer } = customers;
  const { serviceUseCustomerAddress,setServiceUseCustomerAddress,setServiceCustomerAddressOverride,serviceAddressMessage,setServiceAddressMessage,ibgeStates,ibgeStatesLoading,ibgeCities,ibgeCitiesLoading,serviceZipLoading,customerAddresses,selectedServiceAddress,serviceAddressPreview,clearServiceAddress,copyCustomerAddressToForm,selectServiceAddress,loadIbgeCities } = address;
  const canAddEquipmentImages=editingOS?hasPermission("orders.edit"):hasPermission("orders.create"); const canRemoveEquipmentImage=(image:(typeof orderImages)[number])=>canAddEquipmentImages&&(!editingOS||!image.mediaId);
  const serviceLocationSection=<OrderServiceLocationSection editing={Boolean(editingOS)} form={form} setForm={setForm} serviceUseCustomerAddress={serviceUseCustomerAddress} setServiceUseCustomerAddress={setServiceUseCustomerAddress} setServiceCustomerAddressOverride={setServiceCustomerAddressOverride} selectedServiceAddress={selectedServiceAddress} serviceAddressPreview={serviceAddressPreview} serviceAddressMessage={serviceAddressMessage} setServiceAddressMessage={setServiceAddressMessage} ibgeStates={ibgeStates} ibgeCities={ibgeCities} ibgeStatesLoading={ibgeStatesLoading} ibgeCitiesLoading={ibgeCitiesLoading} serviceZipLoading={serviceZipLoading} onFieldChange={updateField} clearServiceAddress={clearServiceAddress} copyCustomerAddressToForm={copyCustomerAddressToForm} loadIbgeCities={loadIbgeCities}>
    <OrderOnsiteScheduleSection form={form} editingOrder={editingOS} employees={employees} employeesLoading={workspace.loading} selectedTechnicianIds={selectedTechnicianIds} canAssign={hasPermission("orders.assign")} needsScheduling={needsScheduling} setNeedsScheduling={setNeedsScheduling} onFieldChange={updateField} onTechniciansChange={setSelectedTechnicianIds}/>
  </OrderServiceLocationSection>;
  const invoiceField = offerInvoice ? <OrderInvoiceField
    key={activeOrganizationId || ""} organizationId={activeOrganizationId || ""} requirement={invoiceRequirement} warrantyMaxAgeDays={invoiceCompanySettings.data?.warranty_invoice_max_age_days ?? DEFAULT_INVOICE_WARRANTY_DAYS} draft={invoiceDraft} onDraftChange={setInvoiceDraft}
    form={form} catalog={{ types: equipmentTypes, brands: equipmentBrands, models: equipmentModels }} technicalFieldsForType={technicalFieldsForType}
    onApplyEquipment={applyInvoiceEquipment} selectedCustomer={selectedCustomer}
    onUseCustomer={id => selectSearchCustomer(id, onSelectCustomer)} disabled={saving}
  /> : invoiceDraft && !formState.editingOS ? <p className="text-xs leading-5 text-muted-foreground" data-testid="order-invoice-suspended">Nota fiscal {invoiceDraft.invoiceNumber ? `nº ${invoiceDraft.invoiceNumber} ` : ""}consultada e mantida, mas não será anexada: o tipo de atendimento selecionado não é garantia. Volte ao tipo de garantia para usá-la.</p> : null;
  const equipmentSection = <OrderEquipmentSection inlineReceipt={inlineReceipt} metricStepProps={openingMetrics.stepProps} saving={saving} captureOwner={captureOwner} intakeMode={Boolean(initialIntake)} disposalMode={isDisposal} form={form} rules={rules} equipmentTypes={equipmentTypes} equipmentBrands={equipmentBrands} equipmentModels={equipmentModels} technicalFields={technicalFields} technicalValues={form.technicalValues} technicalHistory={form.technicalHistory} onTechnicalValueChange={(fieldId,value)=>setForm(current=>({...current,technicalValues:{...current.technicalValues,[fieldId]:value}}))} orderId={editingOS?.id} unlockCanManage={hasPermission("orders.unlock.manage")} unlockCanView={hasPermission("orders.unlock.view")} onUnlockUpdate={patch=>setForm(current=>({...current,...patch}))} editing={Boolean(editingOS)} canCorrectSerial={Boolean(editingOS && !editingOS.return_root_id && !editingOS.completed_at && !editingOS.cancelled_at && !editingOS.is_solved && hasPermission("orders.edit") && hasPermission("settings.update"))} canCreate={hasPermission("equipment.create")} onCreateCatalogEntry={createCatalogEntry} onFieldChange={updateField} onCreateEquipment={()=>setQuickEquipment(true)} images={orderImages} onAddImages={addOrderImages} onRemoveImage={removeOrderImage} onViewImage={setViewImage} showImages={!isDisposal && (hasPermission("orders.section.images") || (!editingOS && hasPermission("orders.create")))} canAddImages={canAddEquipmentImages} canRemoveImages={canRemoveEquipmentImage}/>;
  if (inlineReceipt) return <div className="space-y-3">
    {equipmentSection}
    <Section title="Acessórios">
      <div className="grid items-end gap-3 sm:grid-cols-2"><AdminSegmentedControl value={!form.accessories && form.equipment_provisional_fields.includes("accessories") && !hasAccessories ? "pending" : hasAccessories ? "yes" : "no"} onChange={value => {setHasAccessories(value==="yes");if(value==="no")updateField("accessories","Sem acessórios");else if(form.accessories==="Sem acessórios")updateField("accessories","");}} options={[{value:"yes",label:"Sim"},{value:"no",label:"Não"}]} className="w-fit grid-cols-2"/>
      {hasAccessories && <div><FInput label="Acessórios recebidos" value={form.accessories} onChange={(event:any)=>updateField("accessories",event.target.value)}/></div>}</div>
    </Section>
    <div className="flex flex-wrap items-center justify-end gap-2"><AdminButton variant="secondary" onClick={closePage} disabled={saving}>Cancelar</AdminButton><AdminButton onClick={()=>void onSave()} loading={saving} disabled={!hasPermission("orders.edit")}>Confirmar recebimento</AdminButton></div>
  </div>;
  const editorBody = preparingEmbedded ? null : <>
    <div className="p-5 space-y-5" onChangeCapture={onDraftInteraction} onClickCapture={event=>{const target=event.target as Element; if(target.closest?.("button, [role=option], [role=combobox], [role=checkbox]"))onDraftInteraction?.();}}>
      {initialIntake&&<div className="space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-3 text-sm"><p className="font-semibold text-primary">Pré-OS recebida pelo WhatsApp</p><p className="text-xs text-muted-foreground">Confira os dados preenchidos pelo cliente e complete as informações internas antes de criar a OS.</p>{initialIntake.customerNotice&&<p className="text-xs text-amber-700 dark:text-amber-400">{initialIntake.customerNotice}</p>}{!selectedCustomer&&initialIntake.customerDraft&&<div className="space-y-1"><p className="font-medium">{initialIntake.customerDraft.values.full_name} · {initialIntake.customerDraft.values.phone}</p><p className="text-xs text-muted-foreground">Use Cadastrar cliente para conferir e salvar os dados recebidos.</p></div>}{(!form.equipment_brand_id||!form.equipment_model_id)&&<p className="text-xs text-amber-700 dark:text-amber-400">Equipamento informado: {initialIntake.payload.type_name} · {initialIntake.payload.brand_name||initialIntake.payload.brand_text} · {initialIntake.payload.model}. Selecione ou cadastre a marca/modelo no catálogo.</p>}</div>}
      <div {...openingMetrics.stepProps("customer")} ref={whatsAppGate.scopeRef}><OrderCustomerSection orderId={editingOS?.id || null} hideAddress={isDisposal} selectedCustomer={selectedCustomer} editingCustomer={editingCustomer} customerDraft={customerDraft} customerAddressDraft={customerAddressDraft} customerFieldErrors={customerPersistence.customerFieldErrors} clearCustomerFieldError={customerPersistence.clearCustomerFieldError} saving={saving} editingOrder={Boolean(editingOS)} addressExpanded={addressExpanded} customerSearch={customerSearch} customerResults={customerResults} customerSearchLoading={customerSearchLoading} customerSearchError={customerSearchError} selectingCustomer={selectingCustomer} customerSelectionError={customerSelectionError} cancelSearchSelection={cancelSearchSelection} retryCustomerSearch={retryCustomerSearch} hasPermission={hasPermission} serviceCustomerAddresses={customerAddresses} selectedServiceAddress={selectedServiceAddress} setCustomerDraft={setCustomerDraft} setCustomerAddressDraft={setCustomerAddressDraft} setEditingCustomer={setEditingCustomer} setAddressExpanded={setAddressExpanded} saveCustomer={customerPersistence.saveCustomer} searchCustomers={query=>{void searchCustomers(query);}} selectCustomer={customer=>{void selectSearchCustomer(customer.id,onSelectCustomer);}} selectServiceAddress={selectServiceAddress} onClearCustomer={()=>{formState.whatsAppDismissal?.clear();clearCustomer();updateField("customer_id","");clearServiceAddress();}} onCreateCustomer={()=>setQuickCustomer(true)}/></div>
      <div {...openingMetrics.stepProps("problem")}><OrderInformationSection equipmentLocked={equipmentLocked} intakeMode={Boolean(initialIntake)} isDisposal={isDisposal} form={form} rules={rules} editingOrder={editingOS} serviceTypes={serviceTypes} serviceTypeSituations={serviceTypeSituations} employees={employees} employeesLoading={workspace.loading} selectedTechnicianIds={selectedTechnicianIds} selectedSellerIds={selectedSellerIds} canAssign={hasPermission("orders.assign")} situations={situations} needsScheduling={needsScheduling && form.order_type==="external" && (form.order_intake_mode || (editingOS?"onsite":""))==="onsite"} hasAccessories={hasAccessories} setHasAccessories={setHasAccessories} onFieldChange={updateField} onTechniciansChange={setSelectedTechnicianIds} onSellersChange={setSelectedSellerIds} getSituations={getSituations} getSla={getSla} invoiceField={invoiceField}/></div>
      {!isDisposal&&<div {...openingMetrics.stepProps("logistics")}>{serviceLocationSection}</div>}
      <div {...openingMetrics.stepProps("equipment")}>{equipmentLocked ? <Section title="Equipamento"><p className="text-sm text-muted-foreground">Equipamento pendente. Use Preencher equipamento nos detalhes da OS para registrar os dados e o recebimento físico.</p></Section> : equipmentSection}</div>
      {!editingOS&&!isDisposal&&!saving&&!suppressEquipmentNotice&&!formState.pendingCreatedOrderId&&hasPermission("orders.create")&&<OrderActiveWarrantyNotice organizationId={activeOrganizationId||""} customerId={form.customer_id||""} serialNumber={form.serial_number||""} identifiers={configuredEquipmentIdentifiers(technicalFields,form.technicalValues)} onStarted={closePage}/>}
      {!isDisposal && <div {...openingMetrics.stepProps("custom_fields")}><OrderCustomValues fields={rules.custom_fields} values={form.custom_field_values||{}} editing={Boolean(editingOS)} orderId={editingOS?.id} organizationId={activeOrganizationId} canUpload={Boolean(editingOS && hasPermission("orders.edit") && hasPermission("orders.section.images"))} onChange={value=>updateField("custom_field_values",value)}/></div>}
    </div>
    <UnvalidatedWhatsAppPrompt gate={whatsAppGate} {...ORDER_CREATION_PROMPT}/>
  </>;
  const editorActionsInner = <OrderFormActions saving={saving} canSave={editingOS?hasPermission("orders.edit"):hasPermission("orders.create")} editing={Boolean(editingOS)} onCancel={closePage} onSave={saveOrder} inDialog={embeddedDialog} rightActions={editingOS && hasPermission("orders.edit") && !equipmentLocked ? <OrderMobileEditBridge sessionOwner={editSessionOwner} orderId={editingOS.id} osNumber={editingOS.os_number} disabled={saving}/> : undefined}/>;
  const editorActions = <div {...openingMetrics.stepProps("submit")}>{editorActionsInner}</div>;
  // Reutiliza exatamente as mesmas sections/campos/regras do editor de OS.
  // A janela secundária não desenha backdrop porque o WhatsApp já o possui.
  if (embeddedDialog && detached) return <section data-order-editor-detached="true" className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-5 py-4">
      <div><h2 className="text-base font-bold">Nova OS</h2><p className="text-xs text-muted-foreground">Cadastre os dados do atendimento</p></div>
      <div className="flex items-center gap-1">
        <AdminIconButton ariaLabel="Reintegrar janela" title="Voltar ao CRM" onClick={onReintegrate} disabled={saving}><PanelTop size={16}/></AdminIconButton>
        <AdminIconButton ariaLabel="Fechar Nova OS" title="Fechar" onClick={closePage} disabled={saving}><X size={16}/></AdminIconButton>
      </div>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{preparingEmbedded ? <p role="status" className="p-5 text-sm text-muted-foreground">Carregando Nova OS...</p> : editorBody}</div>
    {!preparingEmbedded && <div className="shrink-0 border-t border-border bg-card px-5 py-3">{editorActions}</div>}
  </section>;
  if (embeddedDialog) return <AdminDialog
    open onClose={closePage} title="Nova OS" description="Cadastre os dados do atendimento"
    draggable floating modal showOverlay={false} minimizable={!saving} minimizedTitle="Nova OS" minimizedDescription={selectedCustomer?.full_name || selectedCustomer?.trade_name || "Cadastro em andamento"} nestedScrollAssist
    headerActions={onDetach && <AdminButton variant="secondary" size="sm" aria-label="Destacar janela" title="Destacar janela" className="admin-desktop-window-control hidden md:inline-flex" onClick={onDetach} disabled={saving || preparingEmbedded}><ExternalLink size={15}/> Destacar janela</AdminButton>}
    preparing={preparingEmbedded} preparingText="Carregando Nova OS..."
    className="!h-[min(78dvh,760px)] !w-[calc(100vw-1rem)] !max-w-[930px] sm:!w-[calc(100vw-2rem)] max-md:!h-[calc(100dvh-var(--admin-shell-header-height,4rem)-0.5rem)]"
    bodyClassName="!min-h-0 !min-w-0 !flex-1 !overflow-y-auto !overscroll-contain !p-0 [scrollbar-gutter:stable] [touch-action:pan-y]"
    footerClassName="!border-t !border-border !bg-card !px-5 !py-3" footer={editorActions}
  >{editorBody}</AdminDialog>;
  return <AdminPage open onClose={closePage} breadcrumb={editingOS?`Ordens de Serviço > OS #${editingOS.os_number||editingOS.id.slice(0,8)}`:"Ordens de Serviço"} title={editingOS?"Editar OS":"Nova OS"} subtitle={editingOS?"Atualize os dados do atendimento":"Cadastre os dados do atendimento"} maxW="max-w-2xl" fullPage={Boolean(editingOS)} smoothMotion={false}>
    {editorBody}
    {editorActions}
  </AdminPage>;
}


