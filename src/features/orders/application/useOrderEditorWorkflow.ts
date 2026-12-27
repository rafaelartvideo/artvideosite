import { flowEnabled } from "@/features/service-types/domain/situation-flow.mjs";
import { completeServiceAddress, orderNeedsServiceAddress, pickupPeriod } from "../domain/order-automatic-flow.mjs";
import { useRef, type Dispatch, type SetStateAction } from "react";
import { collectProvisionalFields, hasPendingEquipment, receiptHistoryNote } from "../domain/order-provisional-equipment";
import { confirmOrderEquipmentReceipt, createServiceOrderHistoryNote } from "../infrastructure/orders.repository";
import { buildOrderPayload, buildEquipmentReceiptPayload, buildPendingGeneralOrderPayload, buildTechnicalValuesPayload, prepareOrderForm } from "./order-form";
import { getOrderEditState, getOrderSubmissionStatus } from "./order-management";
import { findActiveEquipmentOrder,findActiveEquipmentWarranty,identifiableSerial,configuredEquipmentIdentifiers,findConfiguredEquipmentMatches } from "../infrastructure/order-active-warranty.repository";
import { persistServiceOrder } from "./order-submission";
import { finalizeOrderInvoice } from "./order-invoice-attachment";
import { invoiceRequirementError, shouldOfferInvoiceField } from "../domain/invoice-draft";
import { uploadOrderImage } from "../infrastructure/order-images.repository";
import { listServiceOrderTechnicalValues, saveServiceOrderTechnicalValues } from "../infrastructure/orders.repository";
import { getOrderDeviceUnlockMeta, saveOrderDeviceUnlock } from "../infrastructure/order-device-unlock.repository";
import { clearNewOrderEntryChecklistDraft, persistNewOrderEntryChecklist, validateNewOrderEntryChecklist } from "@/features/checklists/application/new-order-entry-checklist";
import type { useOrderCustomerPersistence } from "./useOrderCustomerPersistence";
import type { useOrderCustomerSelection } from "./useOrderCustomerSelection";
import type { useOrderFormState } from "./useOrderFormState";
import type { useOrderImages } from "./useOrderImages";
import type { useOrdersWorkspace } from "./useOrdersWorkspace";
import type { useOrderServiceAddress } from "./useOrderServiceAddress";
import { useAuth } from "@/lib/auth";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { useOrganizationOrderRules } from "./useOrganizationOrderRules";
import { defaultRules, resolveRules, validateRules } from "../domain/order-rules";
import { assertEmployeeScheduleAvailable } from "@/features/appointments/infrastructure/employee-agenda.repository";
type PermissionCheck=(permission:string)=>boolean; type Toast={msg:string;type:"success"|"error"};
type Options={userId?:string;workspace:ReturnType<typeof useOrdersWorkspace>;formState:ReturnType<typeof useOrderFormState>;images:ReturnType<typeof useOrderImages>;customers:ReturnType<typeof useOrderCustomerSelection>;address:ReturnType<typeof useOrderServiceAddress>;customerPersistence:ReturnType<typeof useOrderCustomerPersistence>;hasPermission:PermissionCheck;showToast:Dispatch<SetStateAction<Toast|null>>;setSaving:Dispatch<SetStateAction<boolean>>;formatError:(error:unknown)=>string;organizationIdOverride?:string|null;};
export function useOrderEditorWorkflow({userId,workspace,formState,images,customers,address,customerPersistence,hasPermission,showToast,setSaving,formatError,organizationIdOverride}:Options){
 const {activeOrganizationId}=useAuth(); const organizationId=organizationIdOverride||activeOrganizationId; const rulesQuery=useOrganizationOrderRules(organizationId); const flowSettings=useCompanySettingsQuery(organizationId); const saveInFlightRef=useRef(false); const creationRequestIdRef=useRef<string|null>(null); const requireAtomicRef=useRef(false); const receiptOrderIdRef=useRef<string|null>(null); const initialTechnicalValuesRef=useRef<Array<Record<string,unknown>>>([]);
 const selectCustomer=(customer:any)=>{
  const fallback=customers.selectCustomer(customer);
  formState.updateField("customer_id",customer.id);
  const addresses=Array.isArray(customer?.addresses)?customer.addresses:[];
  const customerAddress=addresses.find((item:any)=>item.is_default&&completeServiceAddress(item))||addresses.find(completeServiceAddress)||fallback;
  const needsAddress=orderNeedsServiceAddress(formState.form) && Boolean(formState.form.order_intake_mode);
  address.setServiceAddressMessage("");
  if(needsAddress && completeServiceAddress(customerAddress)){
    address.setServiceUseCustomerAddress(true);address.setServiceCustomerAddressOverride(true);address.copyCustomerAddressToForm(customerAddress);
  }else{
    address.setServiceUseCustomerAddress(false);address.setServiceCustomerAddressOverride(false);address.clearServiceAddress();
    if(needsAddress && customerAddress)address.copyCustomerAddressToForm(customerAddress);
  }
 };

 const openNew=(queueContext?:{reservationId?:string|null;ticketNumber?:string|null;overrideReason?:string|null;creationRequestId?:string|null})=>{receiptOrderIdRef.current=null;initialTechnicalValuesRef.current=[];if(!organizationId){showToast({msg:"Selecione uma empresa antes de criar uma OS.",type:"error"});return;}clearNewOrderEntryChecklistDraft();requireAtomicRef.current=Boolean(queueContext?.creationRequestId);creationRequestIdRef.current=queueContext?.creationRequestId||crypto.randomUUID();formState.openNewForm();if(queueContext){formState.setForm(current=>({...current,queue_reservation_id:queueContext.reservationId||"",queue_ticket_number:queueContext.ticketNumber||"",queue_override_reason:queueContext.overrideReason||""}));}address.resetServiceAddressState();images.clearOrderImages();images.setViewImage(null);customers.clearCustomer();};
 const openEdit=async(order:any, mode:"general"|"receipt"="general")=>{receiptOrderIdRef.current=null;requireAtomicRef.current=false;creationRequestIdRef.current=null;clearNewOrderEntryChecklistDraft();if(order?.return_root_id){showToast({msg:"OS de retorno não possui edição geral. Use o diagnóstico e as etapas do atendimento.",type:"error"});return false;}if(!organizationId||order.organization_id!==organizationId){showToast({msg:"Esta OS não pertence à empresa selecionada.",type:"error"});return false;}try{const{data:currentOrder,error}=await getOrderEditState(order.id);if(error){showToast({msg:`Não foi possível verificar o estado da OS: ${formatError(error)}`,type:"error"});return false;}if(!currentOrder || currentOrder.organization_id!==organizationId){showToast({msg:"OS não encontrada nesta empresa.",type:"error"});return false;}if(currentOrder?.return_root_id){showToast({msg:"OS de retorno não pode ser editada pela tela geral.",type:"error"});return false;}if(currentOrder?.completed_at||currentOrder?.cancelled_at||currentOrder?.is_solved||order.is_solved){showToast({msg:"Esta OS está solucionada e é somente leitura.",type:"error"});return false;}const pending=hasPendingEquipment(currentOrder);
 if(mode==="receipt"&&(!pending||!hasPermission("orders.edit"))){showToast({msg:"Esta OS não está disponível para preenchimento de equipamento.",type:"error"});return false;}
 const[,technicalResponse,unlockMeta]=await Promise.all([images.loadOrderImages(order.id),listServiceOrderTechnicalValues(order.id),(hasPermission("orders.unlock.view")||hasPermission("orders.unlock.manage"))?getOrderDeviceUnlockMeta(order.id).catch(()=>null):Promise.resolve(null)]);const{data:technicalValues,error:technicalValuesError}=technicalResponse;if(technicalValuesError){showToast({msg:`Não foi possível carregar os campos técnicos: ${formatError(technicalValuesError)}`,type:"error"});return false;}initialTechnicalValuesRef.current=(technicalValues||[]) as Array<Record<string,unknown>>;formState.hydrateOrderForm({...order,order_rules_snapshot:currentOrder?.order_rules_snapshot??null,custom_field_values:currentOrder?.custom_field_values??{},equipment_provisional_fields:currentOrder?.equipment_provisional_fields??[],equipment_received_at:currentOrder?.equipment_received_at??null,serial_number:currentOrder?.serial_number??""},technicalValues||[]);if(unlockMeta){formState.setForm(current=>({...current,unlock_type:unlockMeta.type||"none",unlock_has_existing:unlockMeta.has_value}));}address.hydrateServiceAddress({useCustomerAddress:order.order_type==="external"&&order.service_address_source==="customer",state:order.order_type==="external"?order.service_state:undefined,city:order.order_type==="external"?order.service_city:undefined});customers.hydrateCustomer(order.customer||null);receiptOrderIdRef.current=mode==="receipt"?order.id:null;return true;}catch(error){showToast({msg:`Não foi possível abrir a edição da OS: ${formatError(error)}`,type:"error"});return false;}};
 const save=async()=>{if(saveInFlightRef.current)return false;saveInFlightRef.current=true;try{
  if(!organizationId){showToast({msg:"Selecione uma empresa antes de salvar a OS.",type:"error"});return false;}const editingOrder=formState.editingOS;if(editingOrder?.return_root_id){showToast({msg:"OS de retorno não aceita edição geral.",type:"error"});return false;}if(editingOrder?.organization_id&&editingOrder.organization_id!==organizationId){showToast({msg:"A empresa da OS não pode ser alterada.",type:"error"});return false;}if(editingOrder?!hasPermission("orders.edit"):!hasPermission("orders.create")){showToast({msg:"Você não possui permissão para esta ação na OS.",type:"error"});return false;}
  const provisionalEdit=Boolean(editingOrder && receiptOrderIdRef.current===editingOrder.id);
   let pendingGeneral=false;
  if(editingOrder){
    const {data:currentOrder,error}=await getOrderEditState(editingOrder.id);
    if(error||!currentOrder||currentOrder.organization_id!==organizationId){showToast({msg:"Não foi possível confirmar o estado atual da OS. Reabra a ordem e tente novamente.",type:"error"});return false;}
    if(currentOrder.completed_at||currentOrder.cancelled_at||currentOrder.is_solved||currentOrder.return_root_id){showToast({msg:"Esta OS não está disponível para edição.",type:"error"});return false;}
    const pending=hasPendingEquipment(currentOrder);
    if(!provisionalEdit && pending!==hasPendingEquipment(editingOrder)){showToast({msg:"O estado do recebimento mudou. Reabra a OS antes de editar.",type:"error"});return false;}
    pendingGeneral=pending&&!provisionalEdit;
    if(provisionalEdit&&!pending){showToast({msg:"O recebimento já foi registrado. Reabra os detalhes da OS.",type:"error"});return false;}
    if(provisionalEdit&&!formState.form.confirm_equipment_receipt){showToast({msg:"Confirme o recebimento físico no cabeçalho antes de salvar.",type:"error"});return false;}
  }
  const isDisposal = workspace.serviceTypes.some((type: any) => type.id === formState.form.service_type_id && type.is_disposal === true);
  if(pendingGeneral && isDisposal){showToast({msg:"Preencha o equipamento antes de transformar a OS em descarte.",type:"error"});return false;}
   if(!editingOrder && isDisposal && formState.form.equipment_provisional_fields.length){showToast({msg:"O descarte exige o fluxo normal de identificação do equipamento.",type:"error"});return false;}
   if(isDisposal && !formState.form.equipment_type_id){showToast({msg:"Selecione o equipamento para descarte.",type:"error"});return false;}
   if(!pendingGeneral && !isDisposal && formState.hasAccessories&&!String(formState.form.accessories||"").trim() && !(!editingOrder && ["pickup","dropoff"].includes(formState.form.order_intake_mode)) && !(formState.form.equipment_provisional_fields.includes("accessories") && !formState.form.confirm_equipment_receipt && !formState.form.equipment_received_at)){showToast({msg:"Descreva os acessórios da OS ou selecione Não.",type:"error"});return false;}
  const unlock=formState.form;
  const technicalFields=(isDisposal ? [] : workspace.technicalFieldLinks).filter((link:any)=>link.equipment_type_id===formState.form.equipment_type_id).map((link:any)=>({...link,technical_field:link.technical_field||workspace.technicalFields.find((field:any)=>field.id===link.technical_field_id)}));
  const effectiveRules=editingOrder?(editingOrder.order_rules_snapshot||defaultRules):resolveRules(rulesQuery.data||[],formState.form.service_type_id,formState.form.equipment_type_id);
  if (!editingOrder && !isDisposal && (flowSettings.isPending || flowSettings.isError)) { showToast({msg:"Não foi possível carregar as configurações da OS. Tente novamente.",type:"error"});return false; }
  const automaticInitial = !editingOrder && !isDisposal && flowEnabled(workspace.serviceTypes.find((type:any)=>type.id===formState.form.service_type_id),flowSettings.data?.automatic_order_situations);
  const waitingIntake = !editingOrder && !isDisposal && ["pickup","dropoff"].includes(formState.form.order_intake_mode);
  if(!editingOrder && !isDisposal && formState.form.order_type==="external" && !["pickup","dropoff","onsite"].includes(formState.form.order_intake_mode)){showToast({msg:"Selecione a forma de atendimento.",type:"error"});return false;}
  const normalizedOrderForm = isDisposal ? { ...formState.form, order_type: "internal" as const, order_intake_mode: "" as const, equipment_provisional_fields: [] } : editingOrder ? formState.form : {...formState.form,order_intake_mode:formState.form.order_type==="internal"?"store":formState.form.order_intake_mode==="pickup"||formState.form.order_intake_mode==="dropoff"?formState.form.order_intake_mode:"onsite",automatic_initial_situation:automaticInitial,equipment_provisional_fields:(waitingIntake || formState.form.equipment_provisional_fields.includes("receipt")) ? collectProvisionalFields(formState.form,effectiveRules,images.orderImages,technicalFields,technicalFields.some((relation:any)=>relation.technical_field?.field_key==="numero_serie"&&relation.technical_field?.is_active!==false&&(relation.required||effectiveRules.fields.serial_number?.mode!=="hidden"))) : []};
  const onsiteSchedulingAllowed = !isDisposal && normalizedOrderForm.order_type === "external" && (normalizedOrderForm.order_intake_mode || (editingOrder ? "onsite" : "")) === "onsite";
  const needsOnsiteScheduling = !provisionalEdit && onsiteSchedulingAllowed && formState.needsScheduling;
  const provisionalCreate = !editingOrder && normalizedOrderForm.equipment_provisional_fields.length > 0;
  if (waitingIntake && !provisionalCreate) { showToast({msg:"Selecione o tipo de equipamento antes de registrar a entrada pendente.",type:"error"});return false; }
  const {requested:pickupRequested,start:pickupStart,end:pickupEnd} = pickupPeriod(formState.form);
  const createPickup = !editingOrder && !isDisposal && formState.form.order_intake_mode === "pickup";
  if(createPickup && !hasPermission("field_tracking.manage") && !(hasPermission("field_tracking.jobs.view") && hasPermission("field_tracking.jobs.request_pickup"))){showToast({msg:"Sem permissão para solicitar coleta.",type:"error"});return false;}
  if(createPickup && pickupRequested && (!pickupStart || !pickupEnd || !Number.isFinite(new Date(pickupStart+"-03:00").getTime()) || !Number.isFinite(new Date(pickupEnd+"-03:00").getTime()) || pickupEnd<=pickupStart || new Date(pickupEnd+"-03:00").getTime()<=Date.now() || !hasPermission("field_tracking.manage"))){showToast({msg:"Confira o período futuro da coleta e a permissão de logística.",type:"error"});return false;}
  if(!editingOrder && !formState.pendingCreatedOrderId && identifiableSerial(normalizedOrderForm.serial_number) && normalizedOrderForm.customer_id){
    try{
      const active=await findActiveEquipmentOrder(organizationId,normalizedOrderForm.customer_id,normalizedOrderForm.serial_number);
      if(active){showToast({msg:"Equipamento já possui atendimento aberto: OS "+active.os_number+". Acesse a OS existente.",type:"error"});return false;}
    }catch(error){showToast({msg:"Não foi possível verificar o equipamento: "+formatError(error),type:"error"});return false;}
  }
  if(!editingOrder && !isDisposal && !formState.pendingCreatedOrderId && identifiableSerial(normalizedOrderForm.serial_number) && normalizedOrderForm.customer_id){
    try {
      const warranty=await findActiveEquipmentWarranty(organizationId,normalizedOrderForm.customer_id,normalizedOrderForm.serial_number);
      if(warranty){showToast({msg:"Equipamento dentro da garantia da OS "+warranty.os_number+". Utilize Iniciar retorno na seção do equipamento.",type:"error"});return false;}
    } catch(error){showToast({msg:"Não foi possível verificar a garantia do equipamento: "+formatError(error),type:"error"});return false;}
  }
  const configuredIdentifiers=configuredEquipmentIdentifiers(technicalFields,formState.form.technicalValues);
  if(!editingOrder && !formState.pendingCreatedOrderId && normalizedOrderForm.customer_id && configuredIdentifiers.length){
    try {
      const match=await findConfiguredEquipmentMatches(organizationId,normalizedOrderForm.customer_id,configuredIdentifiers,!isDisposal);
      if(match.active){showToast({msg:"Equipamento já possui atendimento aberto: OS "+match.active.os_number+". Acesse a OS existente.",type:"error"});return false;}
      if(match.warranty){showToast({msg:"Equipamento dentro da garantia da OS "+match.warranty.os_number+". Utilize Iniciar retorno.",type:"error"});return false;}
    }catch(error){showToast({msg:"Não foi possível verificar o identificador: "+formatError(error),type:"error"});return false;}
  }
  if(!pendingGeneral && !isDisposal && unlock.unlock_dirty){
    if(!hasPermission("orders.unlock.manage")){showToast({msg:"Você não possui permissão para registrar o desbloqueio.",type:"error"});return false;}
    if(unlock.unlock_type!=="none"){
      const value=String(unlock.unlock_value||"");
      const valid=unlock.unlock_type==="pin"?/^[0-9]{4,12}$/.test(value):unlock.unlock_type==="pattern"?/^[1-9]{4,9}$/.test(value)&&new Set(value).size===value.length:unlock.unlock_type==="password"?value.length>=1&&value.length<=64:false;
      if(!valid){showToast({msg:"Informe um código válido: PIN (4 a 12 dígitos), senha ou desenho com pelo menos 4 pontos.",type:"error"});return false;}
    }
  }
  if(!editingOrder && !isDisposal){if(rulesQuery.isPending){showToast({msg:"Carregando regras da empresa. Tente salvar novamente.",type:"error"});return false;}if(rulesQuery.error){showToast({msg:"Não foi possível carregar as regras da OS.",type:"error"});return false;}const ruleError=validateRules(effectiveRules,normalizedOrderForm,images.orderImages,"create");if(ruleError){showToast({msg:ruleError,type:"error"});return false;}const checklistError=provisionalCreate ? "" : validateNewOrderEntryChecklist();if(checklistError){showToast({msg:checklistError,type:"error"});return false;}}
  // Nota fiscal em garantia: quando a empresa a exige, a OS não é criada sem ela.
  const invoiceOffered=!editingOrder && hasPermission("orders.create") && shouldOfferInvoiceField({settings:{enabled:flowSettings.data?.warranty_invoice_lookup_enabled===true},serviceTypes:workspace.serviceTypes,serviceTypeId:formState.form.service_type_id,editing:false,provisional:provisionalCreate});
  const invoiceError=invoiceRequirementError({offered:invoiceOffered,requirement:flowSettings.data?.warranty_invoice_requirement==="required"?"required":"optional",draft:formState.invoiceDraft});
  if(invoiceError){showToast({msg:invoiceError,type:"error"});return false;}
  const preparation=prepareOrderForm({form:normalizedOrderForm,editingOrder,receiptOnly:provisionalEdit,userId,selectedCustomerId:customers.selectedCustomer?.id,serviceUseCustomerAddress:address.serviceUseCustomerAddress,serviceCustomerAddressOverride:address.serviceCustomerAddressOverride,selectedServiceAddress:address.selectedServiceAddress,needsScheduling:needsOnsiteScheduling,equipmentBrands:workspace.equipmentBrands,equipmentModels:workspace.equipmentModels,technicalFields,technicalValues:formState.form.technicalValues});if("error" in preparation){showToast({msg:preparation.error,type:"error"});return false;}
  if (needsOnsiteScheduling) {
    const technicianIds = Array.from(new Set(formState.selectedTechnicianIds));
    if (!technicianIds.length) { showToast({ msg: "Selecione o técnico para consultar a agenda.", type: "error" }); return false; }
    try {
      await Promise.all(technicianIds.map(technicianId =>
        assertEmployeeScheduleAvailable(organizationId, technicianId, formState.form.scheduled_at, formState.form.scheduled_end_at, editingOrder?.id),
      ));
    } catch (scheduleError) {
      showToast({ msg: `Não foi possível confirmar o agendamento: ${formatError(scheduleError)}`, type: "error" });
      return false;
    }
  }
  setSaving(true);const{status,error:statusError}=provisionalEdit?{status:{id:editingOrder.status_id},error:null}:await getOrderSubmissionStatus({organizationId,editingOrder,statusId:formState.form.status_id,availableStatuses:workspace.statuses});if(statusError||!status?.id){showToast({msg:"Não foi possível identificar um status válido para a OS.",type:"error"});return false;}if(!provisionalEdit&&customers.editingCustomer&&customers.selectedCustomer?.id&&!(await customerPersistence.saveCustomerBeforeOrder()))return false;
  const canCorrectSerial=Boolean(editingOrder && !editingOrder.return_root_id && !editingOrder.completed_at && !editingOrder.cancelled_at && !editingOrder.is_solved && hasPermission("orders.edit") && hasPermission("settings.update"));
  if(!pendingGeneral && canCorrectSerial && editingOrder.serial_number && !String(normalizedOrderForm.serial_number || "").trim()){showToast({msg:"Informe o número de série corrigido.",type:"error"});return false;}
  const payload=buildOrderPayload({form:normalizedOrderForm,editingOrder,canCorrectSerial,userId,statusId:status.id,prepared:preparation.prepared,selectedTechnicianIds:isDisposal ? [] : formState.selectedTechnicianIds,selectedSellerIds:isDisposal ? [] : formState.selectedSellerIds,needsScheduling:needsOnsiteScheduling,serviceUseCustomerAddress:address.serviceUseCustomerAddress});if(isDisposal){Object.assign(payload, {seller_id:null,technician_id:null,priority:"normal",scheduled_at:null,scheduled_end_at:null,service_id:null,general_service_id:null,estimated_price:null,accessories:null,equipment_condition:null,external_os_number:null,customer_notes:null,internal_notes:null,custom_field_values:{},order_type:"internal",service_zip_code:null,service_state:null,service_city:null,service_street:null,service_neighborhood:null,service_number:null,service_complement:null,service_address_source:null,service_customer_address_id:null});}else{payload.disposal_partner_id=null;if(editingOrder&&!onsiteSchedulingAllowed){payload.scheduled_at=editingOrder.scheduled_at??null;payload.scheduled_end_at=editingOrder.scheduled_end_at??null;}}if(!editingOrder)payload.order_rules_snapshot=effectiveRules;if(createPickup)Object.assign(payload,{pickup_window_start:pickupRequested?new Date(pickupStart+"-03:00").toISOString():null,pickup_window_end:pickupRequested?new Date(pickupEnd+"-03:00").toISOString():null});if(!editingOrder&&!creationRequestIdRef.current)creationRequestIdRef.current=crypto.randomUUID();const technicalValues=buildTechnicalValuesPayload({serviceOrderId:editingOrder?.id||creationRequestIdRef.current||"00000000-0000-0000-0000-000000000000",technicalFields,technicalValues:{...formState.form.technicalValues,...Object.fromEntries(technicalFields.filter((relation:any)=>relation.technical_field?.field_key==="numero_serie").map((relation:any)=>[relation.technical_field_id,String(normalizedOrderForm.serial_number||"")]))}});
  const submission=await persistServiceOrder({organizationId,editingOrder,pendingOrderId:formState.pendingCreatedOrderId,creationRequestId:creationRequestIdRef.current,requireAtomic:requireAtomicRef.current || provisionalCreate || createPickup || configuredIdentifiers.length>0,receiptOnly:provisionalEdit,payload:provisionalEdit?buildEquipmentReceiptPayload(payload):pendingGeneral?buildPendingGeneralOrderPayload(payload):payload,selectedTechnicianIds:isDisposal ? [] : formState.selectedTechnicianIds,selectedSellerIds:isDisposal ? [] : formState.selectedSellerIds,technicalValues:pendingGeneral?[]:technicalValues,originalTechnicalValues:editingOrder?initialTechnicalValuesRef.current:undefined,orderImages:isDisposal || pendingGeneral ? [] : images.orderImages,uploadImage:(file,kind)=>uploadOrderImage(file,organizationId,kind==="label"?"label":"equipment",editingOrder?.id),onImageUploaded:images.markOrderImageUploaded,saveTechnicalValues:async (orderId,changedValues)=>saveServiceOrderTechnicalValues(orderId,changedValues.map(({service_order_id:_ignored,...value})=>value))});
  if(!submission.success){if(!editingOrder&&submission.orderId)formState.setPendingCreatedOrderId(submission.orderId);const message=submission.stage==="record"?`Erro ao salvar OS: ${formatError(submission.error)}`:submission.stage==="technical"?`A OS não foi finalizada por erro nos campos técnicos: ${formatError(submission.error)}`:submission.stage==="relations"?`A OS não foi finalizada por erro nos técnicos/vendedores: ${formatError(submission.error)}`:`A OS não foi finalizada por erro nas imagens: ${formatError(submission.error)}`;showToast({msg:message,type:"error"});return false;}
  if(!pendingGeneral && !isDisposal && unlock.unlock_dirty&&(unlock.unlock_type!=="none"||unlock.unlock_has_existing)){
    try{await saveOrderDeviceUnlock(submission.orderId,unlock.unlock_type,unlock.unlock_value);formState.setForm(current=>({...current,unlock_dirty:false,unlock_value:"",unlock_has_existing:unlock.unlock_type!=="none"}));}
    catch(error){if(!editingOrder)formState.setPendingCreatedOrderId(submission.orderId);showToast({msg:"A OS foi salva, mas o desbloqueio não foi registrado: "+formatError(error),type:"error"});return false;}
  }
  if(provisionalEdit){
    const received=await confirmOrderEquipmentReceipt(organizationId,submission.orderId);
    if(received.error){showToast({msg:"Dados salvos. Recebimento ainda pendente: "+formatError(received.error),type:"error"});void workspace.reloadWorkspace().catch(()=>{});return false;}
    // Responsável e data/hora vêm de equipment_received_by/at (histórico da OS); a nota lista o que foi preenchido.
    if(userId)void createServiceOrderHistoryNote({serviceOrderId:submission.orderId,authorId:userId,content:receiptHistoryNote(editingOrder?.equipment_provisional_fields)}).then(({error})=>{if(error)console.warn("[ORDERS] receipt history note failed:",error);});
  }
  if(!editingOrder && !isDisposal && !provisionalCreate){try{await persistNewOrderEntryChecklist(submission.orderId,organizationId);}catch(error){formState.setPendingCreatedOrderId(submission.orderId);showToast({msg:`A OS foi criada, mas o checklist de entrada precisa ser finalizado: ${formatError(error)}`,type:"error"});return false;}}
  if(invoiceOffered&&formState.invoiceDraft){const invoiceDraft=formState.invoiceDraft;try{const finalized=await finalizeOrderInvoice({organizationId,orderId:submission.orderId,userId,draft:invoiceDraft});if(finalized.warnings.length)showToast({msg:"OS criada. Nota fiscal: "+finalized.warnings.join("; ")+". Anexe manualmente nos documentos da OS.",type:"error"});}catch(error){console.warn("[OS] Falha ao finalizar a nota fiscal:",error);showToast({msg:"OS criada, mas a nota fiscal não foi vinculada: "+formatError(error),type:"error"});}formState.setInvoiceDraft(null);}
  creationRequestIdRef.current=null;formState.setPendingCreatedOrderId(null);if(editingOrder)showToast({msg:provisionalEdit?"Recebimento físico registrado com sucesso!":"OS atualizada com sucesso!",type:"success"});void workspace.reloadWorkspace().catch(error=>{console.warn("[OS] Falha ao atualizar cache após salvar:",error);});return submission.orderId;
 }finally{setSaving(false);saveInFlightRef.current=false;}};
 return{organizationId,selectCustomer,openNew,openEdit,save};
}
