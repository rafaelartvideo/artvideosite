import { printPdfDirect } from "@/features/print-center/application/document-print-direct";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { buildInstallments } from "@/features/finance/domain/finance-integration.mjs";
import { calculateWarrantyPrice, isPaidWarranty, roundWarrantyMoney, percentageAmount } from "../domain/paid-warranty-pricing.mjs";
import { deliveryDiscountChoice, deliveryExtraDiscount, deliveryInstallments } from "../domain/delivery-payment.mjs";
import { isVideoUploadFile, MAX_VIDEO_UPLOAD_BYTES } from "@/shared/application/upload-file-optimizer";
import { completeServiceOrder } from "../infrastructure/orders.repository";
import { assertOrderRulesForStage } from "../infrastructure/order-rules-validation.repository";
import {
  attachOrderSituationDocument,
  getOrderCompletionEvidenceConfig,
  removeOrderSituationDocument,
} from "../infrastructure/order-documents.repository";
import { issueWarrantyCertificate, listWarrantyOptions, createWarrantyCertificatePdfFile, selectWarrantyStart, type WarrantyStartSelection, type WarrantyOption, type WarrantyCertificate } from "./order-warranty";
import {
  completeServiceOrderWithFinance,
  getOrderCompletionFinanceOptions,
  getOrderCompletionChargeCustomer,
  getOrderDeliveryPayment,
  type OrderDeliveryPayment,
  type OrderCompletionFinanceOptions,
} from "../infrastructure/order-finance.repository";
import {
  listOrderCommercialItems,
  type OrderCommercialItem,
} from "../infrastructure/order-commercial-items.repository";

type Toast = { msg: string; type: "success" | "error" };
export type OrderCompletionDiscountMode = "percentage" | "amount";

export type OrderCompletionInstallmentDraft = {
  id: string;
  amount: string;
  cash_tendered?: string;
  due_date: string;
  payment_method_id: string;
  financial_account_id: string;
  received: boolean;
};

function isOrderOverride(value: unknown): value is Record<string, any> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, any>;
  return typeof candidate.id === "string" && (
    "is_solved" in candidate
    || "completed_at" in candidate
    || "os_number" in candidate
  );
}

function todayIsoDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function addMonthsClamped(dateText: string, months: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || ""));
  if (!match) return todayIsoDate();
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const targetYear = first.getUTCFullYear();
  const targetMonth = first.getUTCMonth();
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

let installmentSequence = 0;
function installmentId() {
  installmentSequence += 1;
  return `installment-${Date.now()}-${installmentSequence}`;
}

function emptyInstallment(overrides: Partial<OrderCompletionInstallmentDraft> = {}): OrderCompletionInstallmentDraft {
  return {
    id: installmentId(),
    amount: "",
    due_date: todayIsoDate(),
    payment_method_id: "",
    financial_account_id: "",
    received: false,
    ...overrides,
  };
}

function splitInstallments(
  total: number,
  count: number,
  firstDueDate: string,
  template?: Partial<OrderCompletionInstallmentDraft>,
): OrderCompletionInstallmentDraft[] {
  const normalizedCount = Math.max(1, Math.min(60, Math.trunc(count || 1)));
  if (total <= 0) return [];
  return buildInstallments(total, normalizedCount, firstDueDate).map((item, index) => emptyInstallment({
    amount: Number(item.amount || 0).toFixed(2),
    due_date: item.due_date,
    payment_method_id: template?.payment_method_id || "",
    financial_account_id: template?.financial_account_id || "",
    received: index === 0 ? Boolean(template?.received) : false,
  }));
}

function rebalanceInstallmentAmounts(
  current: OrderCompletionInstallmentDraft[],
  total: number,
): OrderCompletionInstallmentDraft[] {
  if (total <= 0) return [];
  if (!current.length) return current;
  const split = buildInstallments(total, current.length, current[0]?.due_date || todayIsoDate());
  return current.map((item, index) => ({
    ...item,
    amount: Number(split[index]?.amount || 0).toFixed(2),
  }));
}

const emptyFinanceOptions = (): OrderCompletionFinanceOptions => ({
  finance_enabled: false,
  accounts: [],
  payment_methods: [],
});

export function useOrderCompletion({
  detail,
  usedItems,
  setDetail,
  syncConfirmedOrderPatch,
  setOrders,
  reloadOrders,
  hasPermission,
  showToast,
  formatError,
  setSaving,
}: {
  detail: any;
  usedItems: any[];
  setDetail: Dispatch<SetStateAction<any>>;
  syncConfirmedOrderPatch:(id:string,patch:Record<string,unknown>)=>Promise<void>;
  setOrders: Dispatch<SetStateAction<any[]>>;
  reloadOrders: () => Promise<void>;
  hasPermission: (permission: string) => boolean;
  showToast: (toast: Toast) => void;
  formatError: (error: unknown) => string;
  setSaving: Dispatch<SetStateAction<boolean>>;
}) {
  const [open, setOpen] = useState(false);
  const [billingPreparing,setBillingPreparing] = useState(false);
  const [billingError,setBillingError] = useState("");
  const [completionChargeCustomer, setCompletionChargeCustomer] = useState<{orderId:string;value:boolean}|null>(null);
  const completionBillingRequestRef = useRef(0);
  const queryClient = useQueryClient();
  const paymentProofRequestRef = useRef(0);
  const paymentProofRequirementRequestRef = useRef(0);
  const [paymentProofEnabled, setPaymentProofEnabled] = useState(true);
  const [paymentProofRequired, setPaymentProofRequired] = useState(false);
  const [deliveryEvidenceEnabled, setDeliveryEvidenceEnabled] = useState(false);
  const [deliveryFromLogistics, setDeliveryFromLogistics] = useState(false);
  const [deliveryEvidenceRequired, setDeliveryEvidenceRequired] = useState(false);
  const [removingEvidenceId,setRemovingEvidenceId]=useState<string|null>(null);
  const removingEvidenceRef=useRef(false);
  const [deliveryEvidenceFiles, setDeliveryEvidenceFiles] = useState<File[]>([]);
  const [deliveryEvidenceAttachmentTypeId, setDeliveryEvidenceAttachmentTypeId] = useState("");
  const [deliveryEvidenceAlreadyOnOrder, setDeliveryEvidenceAlreadyOnOrder] = useState(false);
  const [deliveryEvidenceAttached, setDeliveryEvidenceAttached] = useState(false);
  const [paymentProofRequirementLoading, setPaymentProofRequirementLoading] = useState(false);
  const [paymentProofRequirementError, setPaymentProofRequirementError] = useState("");
  const [paymentProofAlreadyOnOrder, setPaymentProofAlreadyOnOrder] = useState(false);
  const [paymentProofFiles, setPaymentProofFiles] = useState<File[]>([]);
  const paymentProofFile = paymentProofFiles[0] || null;
  const [paymentProofAttachmentTypeId, setPaymentProofAttachmentTypeId] = useState("");
  const [paymentProofTypeLoading, setPaymentProofTypeLoading] = useState(false);
  const [paymentProofTypeError, setPaymentProofTypeError] = useState("");
  const [paymentProofAttached, setPaymentProofAttached] = useState(false);
  const [discount, setDiscount] = useState("0");
  const [discountMode, setDiscountModeState] = useState<OrderCompletionDiscountMode>("percentage");
  const [servicePriceInput, setServicePriceInput] = useState("");
  const [installments, setInstallments] = useState<OrderCompletionInstallmentDraft[]>([]);
  // Recebimento informado pelo motorista: preenche a conclusão até o operador mexer no pagamento.
  const [deliveryPayment, setDeliveryPayment] = useState<OrderDeliveryPayment | null>(null);
  const [deliveryPaymentError, setDeliveryPaymentError] = useState("");
  const deliveryTouchedRef = useRef(false);
  const deliveryBaseDiscountRef = useRef(0);
  const [completionAttempted, setCompletionAttempted] = useState(false);
  const [financeOptions, setFinanceOptions] = useState<OrderCompletionFinanceOptions>(emptyFinanceOptions);
  const [financeOptionsLoading, setFinanceOptionsLoading] = useState(false);
  const [financeOptionsError, setFinanceOptionsError] = useState("");
  const [commercialItems, setCommercialItems] = useState<OrderCommercialItem[]>([]);
  const [commercialItemsLoading, setCommercialItemsLoading] = useState(false);
  const [commercialItemsError, setCommercialItemsError] = useState("");
  const [warrantyOptions, setWarrantyOptions] = useState<WarrantyOption[]>([]);
  const [warrantyOptionId, setWarrantyOptionIdState] = useState("");
  const [warrantyStart,setWarrantyStart]=useState<WarrantyStartSelection|null>(null);
  const [warrantyStartEditing,setWarrantyStartEditing]=useState(false);
  const [warrantyStartError,setWarrantyStartError]=useState("");
  const setWarrantyStartDate=(date:string)=>setWarrantyStart(current=>current?{...current,starts_on:date}:null);

  const [warrantyPriceOverride, setWarrantyPriceInput] = useState<string | null>(null);
  const warrantyRequestRef = useRef(0);
  const [warrantyLoading, setWarrantyLoading] = useState(false);
  const [warrantyError, setWarrantyError] = useState("");
  const [completedSuccessfully, setCompletedSuccessfully] = useState(false);
  const [issuedCertificate, setIssuedCertificate] = useState<WarrantyCertificate | null>(null);
  const [certificateError, setCertificateError] = useState("");
  const [certificateBusy, setCertificateBusy] = useState(false);

  const generatesWarranty = Boolean(detail?.service_type?.quote_workflow_enabled === true
    && detail?.service_type?.generates_warranty === true);
  const financeEnabled = financeOptions.finance_enabled;
  // Garantia de fabricante: consumidor não paga, mas existe um título a receber do parceiro.
  // Na primeira renderização, detail e completionChargeCustomer são nulos.
  // Comparar seus IDs opcionais retornava undefined === undefined e tentava
  // acessar completionChargeCustomer.value antes de qualquer OS carregar.
  const hasChargeOverride = Boolean(detail?.id && completionChargeCustomer
    && completionChargeCustomer.orderId === detail.id);
  const noCustomerCharge = hasChargeOverride
    ? completionChargeCustomer?.value === false
    : detail?.service_type?.charge_customer === false;
  const commercialPricing = Boolean(detail?.commercial_pricing_enabled);
  const priceAtCompletion = !commercialPricing && Boolean(detail?.general_service?.price_at_completion);
  const configuredServicePrice = commercialPricing
    ? Number(detail?.service_price || 0)
    : Number(detail?.general_service?.price || 0);
  const parsedServicePriceInput = Number(servicePriceInput);
  const servicePrice = priceAtCompletion
    ? (Number.isFinite(parsedServicePriceInput) ? Math.max(0, parsedServicePriceInput) : 0)
    : configuredServicePrice;
  const servicePriceValidationMessage = priceAtCompletion && !noCustomerCharge
    ? servicePriceInput.trim() === ""
      ? "Informe o valor do serviço."
      : !Number.isFinite(parsedServicePriceInput) || parsedServicePriceInput < 0
        ? "Informe um valor de serviço válido."
        : ""
    : "";

  const coverageFree = Boolean(detail?.return_root_id
    && (detail?.return_classification === "covered" || detail?.return_classification === "courtesy"));
  const returnAwaitingClassification = Boolean(detail?.return_root_id
    && (!detail?.return_classification || detail.return_classification === "analysis"));

  const paidWarrantyAllowed = generatesWarranty && financeEnabled && !coverageFree && !noCustomerCharge;
  const selectableWarrantyOptions = warrantyOptions.filter(option => !isPaidWarranty(option) || paidWarrantyAllowed);
  const selectedWarranty = selectableWarrantyOptions.find(option => option.id === warrantyOptionId);
  const canEditWarrantyPrice = hasPermission("orders.warranty.price.edit");
  const selectedPaidWarranty = paidWarrantyAllowed && isPaidWarranty(selectedWarranty);
  const setWarrantyOptionId = (id:string) => {
    const option=selectableWarrantyOptions.find(item=>item.id===id);
    if(id&&!option)return;
    setWarrantyOptionIdState(id);
    setWarrantyPriceInput(null);
  };
  const legacyPartsTotal = useMemo(() => usedItems.reduce((total, item) =>
    total + Number(item.total_sale_price ?? Number(item.quantity || 0) * Number(item.unit_sale_price || item.inventory_item?.sale_price || 0)), 0), [usedItems]);
  const partsTotal = commercialPricing ? Number(detail?.parts_total || 0) : legacyPartsTotal;
  const subtotal = commercialPricing
    ? (detail?.subtotal == null ? servicePrice + partsTotal : Number(detail.subtotal || 0))
    : servicePrice + partsTotal;
  const discountBase = commercialPricing ? subtotal : servicePrice;
  const maxDiscountPercentage = commercialPricing ? 100 : Number(detail?.general_service?.max_discount_percentage || 0);
  const maxDiscountAmount = commercialPricing ? subtotal : Number(detail?.general_service?.max_discount_amount || 0);
  const discountValue = Math.max(0, roundWarrantyMoney(Number(discount) || 0));
  const discountAmount = coverageFree || noCustomerCharge ? subtotal : discountMode === "amount"
    ? discountValue
    : percentageAmount(Math.round(discountBase * 100), discountValue);
  const discountPercentage = coverageFree || noCustomerCharge ? (subtotal > 0 ? 100 : 0) : discountMode === "percentage"
    ? discountValue
    : discountBase > 0 ? discountAmount * 100 / discountBase : 0;
  const maxDiscount = discountMode === "percentage" ? maxDiscountPercentage : maxDiscountAmount;
  const discountExceedsMax = !coverageFree && !noCustomerCharge && discountValue > maxDiscount;
  const discountExceedsServicePrice = !coverageFree && !noCustomerCharge && discountAmount > discountBase + 0.009;
  const automaticWarrantyPrice = calculateWarrantyPrice(selectedWarranty, subtotal, discountAmount);
  const warrantyPriceInput = canEditWarrantyPrice && warrantyPriceOverride !== null ? warrantyPriceOverride : automaticWarrantyPrice.toFixed(2);
  const parsedWarrantyPrice = Number(warrantyPriceInput);
  const warrantyPriceError = selectedPaidWarranty && (!Number.isFinite(parsedWarrantyPrice) || parsedWarrantyPrice <= 0 || parsedWarrantyPrice > 999999999999.99 || !warrantyPriceInput.trim())
    ? "Informe um valor positivo para a garantia." : "";
  const warrantyAmount = selectedPaidWarranty && !warrantyPriceError ? Math.round(parsedWarrantyPrice * 100) / 100 : 0;
  const finalTotal = Math.max(0, Math.round((subtotal - Math.round(discountAmount * 100) / 100 + warrantyAmount) * 100) / 100);

  const installmentTotal = useMemo(
    () => Math.round(installments.reduce((total, item) => total + Math.max(0, Number(item.amount) || 0), 0) * 100) / 100,
    [installments],
  );
  const installmentDifference = Math.round((finalTotal - installmentTotal) * 100) / 100;
  const totalPaidNow = useMemo(
    () => Math.round(installments.reduce((total, item) => item.received ? total + Math.max(0, Number(item.amount) || 0) : total, 0) * 100) / 100,
    [installments],
  );
  const openAmount = Math.max(0, Math.round((finalTotal - totalPaidNow) * 100) / 100);

  // Ajustar o parcelamento antes da pintura, evitando uma divergência transitória ao editar o desconto.
  useLayoutEffect(() => {
    if (!open || !financeEnabled) return;
    setInstallments(current => {
      if (finalTotal <= 0) return current.length ? [] : current;
      if (!current.length) return splitInstallments(finalTotal, 1, todayIsoDate());
      const currentTotal = Math.round(current.reduce(
        (total, item) => total + Math.max(0, Number(item.amount) || 0),
        0,
      ) * 100) / 100;
      if (Math.abs(currentTotal - finalTotal) <= 0.009) return current;
      return rebalanceInstallmentAmounts(current, finalTotal);
    });
  }, [finalTotal, financeEnabled, open]);

  useLayoutEffect(() => {
    if (!open || !financeEnabled || !deliveryPayment || deliveryTouchedRef.current || coverageFree || noCustomerCharge) return;
    const extra = deliveryExtraDiscount(deliveryPayment);
    const applied = extra > 0 ? deliveryBaseDiscountRef.current + extra : discountAmount;
    if (extra > 0) {
      const choice = deliveryDiscountChoice(applied, { commercial: commercialPricing, maxAmount: maxDiscountAmount, servicePrice: discountBase });
      setDiscountModeState(choice.mode as OrderCompletionDiscountMode);
      setDiscount(choice.mode === "amount" ? applied.toFixed(2) : String(choice.value));
    }
    const appliedWarranty = selectedPaidWarranty && (!canEditWarrantyPrice || warrantyPriceOverride === null)
      ? calculateWarrantyPrice(selectedWarranty, subtotal, applied) : warrantyAmount;
    const total = Math.max(0, Math.round((subtotal - Math.round(applied * 100) / 100 + appliedWarranty) * 100) / 100);
    setInstallments(deliveryInstallments(deliveryPayment, total, todayIsoDate()).map(row => {
      const method = financeOptions.payment_methods.find(option => option.id === row.payment_method_id);
      return emptyInstallment({
        amount: Number(row.amount).toFixed(2),
        due_date: row.due_date,
        payment_method_id: method?.id || "",
        financial_account_id: method ? method.default_financial_account_id || financeOptions.accounts[0]?.id || "" : "",
        received: row.received && Boolean(method),
      });
    }));
  }, [open, financeEnabled, deliveryPayment, coverageFree, noCustomerCharge, subtotal, warrantyAmount, discountAmount, financeOptions, selectedPaidWarranty, selectedWarranty, canEditWarrantyPrice, warrantyPriceOverride]);

  const financeValidationMessage = useMemo(() => {
    if (!financeEnabled || finalTotal <= 0) return "";
    if (financeOptionsError) return `Não foi possível carregar as opções financeiras: ${financeOptionsError}`;
    if (installments.length === 0) return "Adicione ao menos uma parcela.";
    if (installments.some(item => !Number.isFinite(Number(item.amount)) || Number(item.amount) <= 0)) return "Todas as parcelas devem ter valor maior que zero.";
    if (Math.abs(installmentDifference) > 0.009) return "A soma das parcelas precisa ser igual ao valor final da OS.";
    const missingMethodIndex = installments.findIndex(item => !financeOptions.payment_methods.some(method => method.id === item.payment_method_id));
    if (missingMethodIndex >= 0) return installments.length === 1 ? "Selecione a forma de pagamento." : `Selecione a forma de pagamento da parcela ${missingMethodIndex + 1}.`;
    if (installments.some(item => item.received && financeOptions.payment_methods.some(method=>method.id===item.payment_method_id && method.method_type==="cash") && item.cash_tendered?.trim() && Number(item.cash_tendered) + 0.009 < Number(item.amount))) return "O dinheiro entregue não pode ser inferior ao valor da parcela recebida.";
    return "";
  }, [financeOptionsError, financeEnabled, finalTotal, installments, installmentDifference, financeOptions.payment_methods]);

  const loadCommercialItems = async (serviceOrderId: string) => {
    setCommercialItemsLoading(true);
    setCommercialItemsError("");
    try {
      setCommercialItems(await listOrderCommercialItems(serviceOrderId));
    } catch (error) {
      setCommercialItems([]);
      setCommercialItemsError(formatError(error));
    } finally {
      setCommercialItemsLoading(false);
    }
  };

  const loadWarrantyOptions = async (organizationId: string, equipmentTypeId?: string) => {
    const request=++warrantyRequestRef.current;
    setWarrantyLoading(true);
    setWarrantyError("");
    setWarrantyOptions([]);
    setWarrantyOptionIdState("");
    setWarrantyPriceInput(null);
    try {
      const all = await listWarrantyOptions(organizationId);
      if(request!==warrantyRequestRef.current)return;
      const matching = all.filter(option => option.equipment_type_id === equipmentTypeId);
      setWarrantyOptions(matching);
      const defaultOption=matching.find(option=>option.is_default && !isPaidWarranty(option))||matching.find(option=>!isPaidWarranty(option));
      setWarrantyOptionIdState(defaultOption?.id||"");
    } catch (error) { if(request===warrantyRequestRef.current)setWarrantyError(formatError(error)); }
    finally { if(request===warrantyRequestRef.current)setWarrantyLoading(false); }
  };

  const loadFinanceOptions = async (organizationId: string, serviceOrderId?: string) => {
    setFinanceOptionsLoading(true);
    setFinanceOptionsError("");
    setFinanceOptions(emptyFinanceOptions());
    try {
      // O recebimento da entrega entra junto, para o modal não ser concluído antes de ele aparecer.
      const [options, delivery] = await Promise.all([
        getOrderCompletionFinanceOptions(organizationId),
        serviceOrderId
          ? getOrderDeliveryPayment(organizationId, serviceOrderId).catch(error => {
              setDeliveryPaymentError(formatError(error));
              return null;
            })
          : Promise.resolve(null),
      ]);
      setFinanceOptions(options);
      setDeliveryPayment(delivery);
    } catch (error) {
      setFinanceOptions(emptyFinanceOptions());
      setFinanceOptionsError(formatError(error));
    } finally {
      setFinanceOptionsLoading(false);
    }
  };

  // Reserva para um arquivo selecionado antes da verificação inicial.
  // O RPC autorizado retorna o tipo desta OS sem consultar o catálogo geral.
  const loadPaymentProofType = async (organizationId: string, requestId: number) => {
    if (!detail?.id) return;
    setPaymentProofTypeLoading(true);
    setPaymentProofTypeError("");
    try {
      const config = await getOrderCompletionEvidenceConfig(organizationId, String(detail.id));
      if (paymentProofRequestRef.current !== requestId) return;
      if (!config.payment_attachment_type_id) {
        setPaymentProofTypeError("O comprovante não está configurado para este atendimento.");
        return;
      }
      setPaymentProofAttachmentTypeId(config.payment_attachment_type_id);
    } catch (error) {
      if (paymentProofRequestRef.current === requestId) setPaymentProofTypeError(formatError(error));
    } finally {
      if (paymentProofRequestRef.current === requestId) setPaymentProofTypeLoading(false);
    }
  };

  const loadPaymentProofRequirement = async (
    organizationId: string, serviceOrderId: string, requestId: number, freeCoverage: boolean,
  ) => {
    setPaymentProofRequirementLoading(true);
    setPaymentProofRequirementError("");
    try {
      const config = await getOrderCompletionEvidenceConfig(organizationId, serviceOrderId);
      if (paymentProofRequirementRequestRef.current !== requestId) return;
      setDeliveryFromLogistics(config.delivery_from_logistics === true);
      setPaymentProofEnabled(config.payment_enabled && !freeCoverage);
      setPaymentProofRequired(config.payment_required && !freeCoverage);
      setDeliveryEvidenceEnabled(config.delivery_enabled);
      setDeliveryEvidenceRequired(config.delivery_required);
      if (config.payment_enabled && !freeCoverage && !config.payment_attachment_type_id) {
        throw new Error("O comprovante de pagamento não está configurado para esta empresa.");
      }
      if (config.delivery_enabled && !config.delivery_attachment_type_id) {
        throw new Error("A evidência de entrega não está configurada para esta empresa.");
      }
      setPaymentProofAttachmentTypeId(config.payment_attachment_type_id || "");
      setDeliveryEvidenceAttachmentTypeId(config.delivery_attachment_type_id || "");
      setPaymentProofAlreadyOnOrder(config.payment_attached);
      setDeliveryEvidenceAlreadyOnOrder(config.delivery_attached);
      if (config.logistics_block_reason) throw new Error(config.logistics_block_reason);
    } catch (error) {
      if (paymentProofRequirementRequestRef.current === requestId) setPaymentProofRequirementError(formatError(error));
    } finally {
      if (paymentProofRequirementRequestRef.current === requestId) setPaymentProofRequirementLoading(false);
    }
  };

  // Uma conexão pelo celular recebe tanto o comprovante quanto a evidência de entrega.
  const refreshPaymentProofFromMobile = useCallback(async () => {
    if (!open || !detail?.organization_id || !detail?.id) return;
    const requestId = paymentProofRequirementRequestRef.current;
    const organizationId = String(detail.organization_id);
    let config: Awaited<ReturnType<typeof getOrderCompletionEvidenceConfig>>;
    try { config = await getOrderCompletionEvidenceConfig(organizationId, String(detail.id)); }
    catch(error){if(requestId===paymentProofRequirementRequestRef.current)setPaymentProofRequirementError(formatError(error));throw error;}
    if (requestId !== paymentProofRequirementRequestRef.current) return;
    setPaymentProofRequirementError(config.logistics_block_reason || "");
    setDeliveryFromLogistics(config.delivery_from_logistics === true);
    setPaymentProofAttachmentTypeId(config.payment_attachment_type_id || "");
    setDeliveryEvidenceAttachmentTypeId(config.delivery_attachment_type_id || "");
    // Preserve unsaved local selections, but clear saved flags when the last evidence is removed.
    setPaymentProofAlreadyOnOrder(config.payment_attached);
    setDeliveryEvidenceAlreadyOnOrder(config.delivery_attached);
    if(!config.payment_attached)setPaymentProofAttached(false);
    if(!config.delivery_attached)setDeliveryEvidenceAttached(false);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["orders", organizationId, String(detail.id), "situation-documents"] }),
      queryClient.invalidateQueries({ queryKey: ["orders", organizationId, String(detail.id), "situation-documents-count"] }),
    ]);
  }, [open, detail?.id, detail?.organization_id, queryClient]);

  const removeSavedEvidence=async(linkId:string)=>{
    if(!open||!detail?.id||!detail?.organization_id||removingEvidenceRef.current||!hasPermission("orders.documents.remove"))return;
    removingEvidenceRef.current=true;setRemovingEvidenceId(linkId);
    try{await removeOrderSituationDocument(linkId);const key=["orders",String(detail.organization_id),String(detail.id),"situation-documents"];queryClient.setQueryData<Array<{id:string}>>(key,current=>current?.filter(item=>item.id!==linkId));await refreshPaymentProofFromMobile();showToast({msg:"Evidência removida da OS.",type:"success"});}
    catch(error){showToast({msg:formatError(error),type:"error"});}
    finally{removingEvidenceRef.current=false;setRemovingEvidenceId(null);}
  };

  const choosePaymentProof = (file: File, replace?: File) => {
    const supportedImage = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
    const supportedPdf = file.type === "application/pdf" || (file.type === "" && /\.pdf$/i.test(file.name));
    if (!supportedImage && !supportedPdf) {
      showToast({ msg: "Selecione um comprovante em JPG, PNG, WebP ou PDF.", type: "error" });
      return;
    }
    if (file.size <= 0 || file.size > (supportedPdf ? 20 : 25) * 1024 * 1024) {
      showToast({ msg: supportedPdf ? "O PDF deve ter até 20 MB." : "A foto deve ter até 25 MB antes da otimização.", type: "error" });
      return;
    }
    if (!hasPermission("orders.section.images")) {
      showToast({ msg: "Seu perfil não possui permissão para anexar documentos à OS.", type: "error" });
      return;
    }
    setPaymentProofFiles(current => replace ? current.map(item => item === replace ? file : item) : [...current, file]);
    if (!paymentProofAttachmentTypeId && !paymentProofTypeLoading && detail?.organization_id) {
      const requestId = ++paymentProofRequestRef.current;
      void loadPaymentProofType(String(detail.organization_id), requestId);
    }
  };

  const removePaymentProof = (file: File) => setPaymentProofFiles(current => current.filter(item => item !== file));

  const chooseDeliveryEvidence = (file: File, replace?: File) => {
    const supportedImage = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
    const supportedPdf = file.type === "application/pdf" || (file.type === "" && /\.pdf$/i.test(file.name));
    const supportedVideo = isVideoUploadFile(file);
    if (!supportedImage && !supportedPdf && !supportedVideo) {
      showToast({ msg: "Selecione a evidência de entrega em JPG, PNG, WebP, PDF ou vídeo (MP4, WebM, MOV).", type: "error" });
      return;
    }
    if (supportedVideo && file.size > MAX_VIDEO_UPLOAD_BYTES) {
      showToast({ msg: "O vídeo deve ter até 50 MB.", type: "error" });
      return;
    }
    if (file.size <= 0 || (!supportedVideo && file.size > (supportedPdf ? 20 : 25) * 1024 * 1024)) {
      showToast({ msg: supportedPdf ? "O PDF deve ter até 20 MB." : "A foto deve ter até 25 MB.", type: "error" });
      return;
    }
    if (!hasPermission("orders.section.images")) {
      showToast({ msg: "Seu perfil não possui permissão para anexar documentos à OS.", type: "error" });
      return;
    }
    setDeliveryEvidenceFiles(current => replace ? current.map(item => item === replace ? file : item) : [...current, file]);
  };

  const removeDeliveryEvidence = (file: File) => setDeliveryEvidenceFiles(current => current.filter(item => item !== file));

  const resetPaymentState = (targetTotal: number) => {
    setCompletionAttempted(false);
    setInstallments(targetTotal > 0 ? splitInstallments(targetTotal, 1, todayIsoDate()) : []);
    setFinanceOptionsError("");
  };

  const closeCompletion = () => {
    // Invalidar a leitura da cobrança antes de fechar: uma resposta atrasada
    // nunca deve reabrir um modal que o operador já cancelou.
    completionBillingRequestRef.current += 1;
    warrantyRequestRef.current += 1;
    setBillingPreparing(false);
    setBillingError("");
    setOpen(false);
  };
  const openCompletion = async (orderOverride?: unknown):Promise<boolean> => {
    const target = isOrderOverride(orderOverride) ? orderOverride : detail;
    if (!hasPermission("orders.complete")) {
      showToast({ msg: "Você não possui permissão para concluir a OS.", type: "error" });
      return false;
    }
    if (!target?.is_solved) {
      showToast({ msg: "Resolva a OS antes de concluir.", type: "error" });
      return false;
    }
    if (target?.completed_at) {
      showToast({ msg: "Esta OS já foi concluída.", type: "error" });
      return false;
    }
    if (target?.return_root_id && (!target?.return_classification || target.return_classification === "analysis")) {
      showToast({ msg: "Classifique a garantia do retorno antes de abrir a conclusão.", type: "error" });
      return false;
    }
    // A configuração pode ter sido alterada depois que a OS entrou no cache do CRM.
    // Consultar sempre o banco evita exibir Pagamento quando o check está desativado.
    if(!target?.id || !target?.organization_id){
      showToast({msg:"Não foi possível identificar a OS para consultar o tipo de cobrança.",type:"error"});
      return false;
    }
    const requestId=++completionBillingRequestRef.current;
    setBillingError("");
    setBillingPreparing(true);
    setOpen(true);
    let chargeCustomer:boolean;
    try{
      chargeCustomer=await getOrderCompletionChargeCustomer(String(target.organization_id),String(target.id));
    }catch(error){
      if(requestId===completionBillingRequestRef.current){
        const message="Não foi possível verificar a cobrança deste atendimento: "+formatError(error);
        setBillingError(message);
        setBillingPreparing(false);
        showToast({msg:message,type:"error"});
      }
      // O diálogo continua aberto e exibe a falha, oferecendo nova tentativa.
      return true;
    }
    if(requestId!==completionBillingRequestRef.current)return false;
    setCompletionChargeCustomer({orderId:String(target.id),value:chargeCustomer});
    setDetail((current:any)=>current?.id===target.id
      ? {...current,service_type:{...(current.service_type||{}),charge_customer:chargeCustomer}}
      : current);
    const targetCoverageFree = Boolean(target?.return_root_id
      && (target.return_classification === "covered" || target.return_classification === "courtesy"));
    const targetNoCustomerCharge = !chargeCustomer;
    paymentProofRequestRef.current += 1;
    const requirementRequestId = ++paymentProofRequirementRequestRef.current;
    setPaymentProofEnabled(true);
    setPaymentProofRequired(false);
    setDeliveryEvidenceEnabled(false);
    setDeliveryEvidenceRequired(false);
    setDeliveryEvidenceAlreadyOnOrder(false);
    setDeliveryEvidenceAttached(false);
    setDeliveryEvidenceFiles([]);
    setDeliveryEvidenceAttachmentTypeId("");
    setPaymentProofRequirementLoading(true);
    setPaymentProofRequirementError("");
    setPaymentProofAlreadyOnOrder(false);
    setPaymentProofFiles([]);
    setPaymentProofAttachmentTypeId("");
    setPaymentProofTypeError("");
    setPaymentProofTypeLoading(false);
    setPaymentProofAttached(false);
    warrantyRequestRef.current += 1;
    setWarrantyOptions([]);
    setWarrantyOptionIdState("");
    setWarrantyPriceInput(null);
    setWarrantyError("");
    setWarrantyLoading(false);
    setWarrantyStart(null);setWarrantyStartEditing(false);setWarrantyStartError("");
    setCompletedSuccessfully(false);
    setIssuedCertificate(null);
    setCertificateError("");
    const targetService = target?.general_service || detail?.general_service;
    const targetCommercialPricing = Boolean(target?.commercial_pricing_enabled ?? detail?.commercial_pricing_enabled);
    const targetDiscountMode: OrderCompletionDiscountMode = targetCommercialPricing && (target?.discount_type || detail?.discount_type) === "amount" ? "amount" : "percentage";
    const targetDiscountValue = targetCommercialPricing
      ? targetDiscountMode === "amount"
        ? Number(target?.discount_amount ?? detail?.discount_amount ?? 0)
        : Number(target?.discount_percentage ?? detail?.discount_percentage ?? 0)
      : 0;
    const targetServicePrice = targetCommercialPricing
      ? Number(target?.service_price ?? detail?.service_price ?? 0)
      : Number(targetService?.price || 0);
    const targetPartsTotal = targetCommercialPricing
      ? Number(target?.parts_total ?? detail?.parts_total ?? 0)
      : legacyPartsTotal;
    const targetSubtotal = targetCommercialPricing
      ? Number(target?.subtotal ?? detail?.subtotal ?? (targetServicePrice + targetPartsTotal))
      : targetServicePrice + targetPartsTotal;
    const targetDiscountBase = targetCommercialPricing ? targetSubtotal : targetServicePrice;
    const targetDiscountAmount = targetDiscountMode === "amount"
      ? targetDiscountValue
      : targetDiscountBase * targetDiscountValue / 100;
    const targetFinalTotal = targetCoverageFree || targetNoCustomerCharge ? 0 : Math.max(0, Math.round((targetSubtotal - targetDiscountAmount) * 100) / 100);

    setDiscount(String(targetDiscountValue));
    setDiscountModeState(targetDiscountMode);
    setServicePriceInput(targetCommercialPricing ? String(targetServicePrice) : (targetService?.price_at_completion ? "" : (targetService?.price == null ? "" : String(targetService.price))));
    resetPaymentState(targetFinalTotal);
    setDeliveryPayment(null);
    setDeliveryPaymentError("");
    deliveryTouchedRef.current = false;
    deliveryBaseDiscountRef.current = targetCommercialPricing ? targetDiscountAmount : 0;
    setFinanceOptions(emptyFinanceOptions());
    setCommercialItems([]);
    setCommercialItemsError("");
    const targetOrderId = target?.id || detail?.id;
    if (targetOrderId) void loadCommercialItems(String(targetOrderId));
    const organizationId = target?.organization_id || detail?.organization_id;
    if (organizationId) {
      void loadFinanceOptions(String(organizationId), targetOrderId ? String(targetOrderId) : undefined);
      if (generatesWarranty) void loadWarrantyOptions(String(organizationId), String(target?.equipment_type_id || detail?.equipment_type_id || ""));
      if (generatesWarranty && targetOrderId) {
        void selectWarrantyStart(String(organizationId),String(targetOrderId))
          .then(value=>{if(requestId===completionBillingRequestRef.current)setWarrantyStart(value);})
          .catch(error=>{if(requestId===completionBillingRequestRef.current)setWarrantyStartError(formatError(error));});
      }

      if (targetOrderId) {
        void loadPaymentProofRequirement(String(organizationId), String(targetOrderId), requirementRequestId, targetCoverageFree || targetNoCustomerCharge);
      } else {
        setPaymentProofRequirementError("Não foi possível identificar a OS.");
        setPaymentProofRequirementLoading(false);
      }
    } else {
      setPaymentProofRequirementError("Não foi possível identificar a empresa.");
      setPaymentProofRequirementLoading(false);
    }
    setBillingPreparing(false);
    return true;
  };

  const setDiscountMode = (mode: OrderCompletionDiscountMode) => {
    deliveryTouchedRef.current = true;
    setDiscountModeState(mode);
    setDiscount("0");
  };

  const applyInstallmentCount = (count: number) => {
    deliveryTouchedRef.current = true;
    if (finalTotal <= 0) {
      setInstallments([]);
      return;
    }
    const template = installments[0];
    const firstDueDate = template?.due_date || todayIsoDate();
    const method=financeOptions.payment_methods.find(option=>option.id===template?.payment_method_id);
    const card=method?.method_type==="credit_card" || method?.method_type==="debit_card";
    const split=splitInstallments(finalTotal, count, firstDueDate, template);
    setInstallments(card ? split.map(item=>({...item,due_date:todayIsoDate(),received:Boolean(template?.received)})) : split);
  };

  const reviewDeliveryPayment = () => {
    deliveryTouchedRef.current = true;
    const method = financeOptions.payment_methods.find(option => option.id === deliveryPayment?.method_id);
    setInstallments(finalTotal > 0 ? [emptyInstallment({
      amount: finalTotal.toFixed(2),
      payment_method_id: method?.id || "",
      financial_account_id: method?.default_financial_account_id || financeOptions.accounts[0]?.id || "",
      received: false,
    })] : []);
  };

  const addInstallment = () => {
    deliveryTouchedRef.current = true;
    const last = installments[installments.length - 1];
    const dueDate = last?.due_date ? addMonthsClamped(last.due_date, 1) : todayIsoDate();
    setInstallments(current => [...current, emptyInstallment({
      due_date: dueDate,
      payment_method_id: last?.payment_method_id || "",
      financial_account_id: last?.financial_account_id || "",
    })]);
  };

  const removeInstallment = (id: string) => {
    deliveryTouchedRef.current = true;
    setInstallments(current => {
      if (current.length <= 1) return current;
      const remaining = current.filter(item => item.id !== id);
      return rebalanceInstallmentAmounts(remaining, finalTotal);
    });
  };

  const updateInstallment = (id: string, patch: Partial<OrderCompletionInstallmentDraft>) => {
    deliveryTouchedRef.current = true;
    setInstallments(current => current.map(item => {
      if (item.id !== id) return item;
      const next = { ...item, ...patch };

      if (patch.payment_method_id !== undefined) {
        const method = financeOptions.payment_methods.find(option => option.id === patch.payment_method_id);
        if(method?.method_type!=="cash")next.cash_tendered=undefined;
        next.financial_account_id = method?.default_financial_account_id
          || next.financial_account_id
          || financeOptions.accounts[0]?.id
          || "";
      }

      if (patch.received === false) next.cash_tendered=undefined;
      return next;
    }));
  };

  const buildFinancePayload = () => {
    if (noCustomerCharge) return { installments: [], payments: [] as [], reported_receipts: [], payment_plan: [], payment_preferences: [] };
    if (!financeEnabled || finalTotal <= 0) return { installments: [], payments: [] as [], reported_receipts: [], payment_plan: [], payment_preferences: [] };

    const installmentPayload = installments.map((item, index) => ({
      installment_number: index + 1,
      due_date: item.received ? todayIsoDate() : financeOptions.payment_methods.some(method=>method.id===item.payment_method_id && ["credit_card","debit_card"].includes(method.method_type)) ? todayIsoDate() : (item.due_date || todayIsoDate()),
      amount: Math.round(Number(item.amount || 0) * 100) / 100,
    }));

    const reported_receipts = installments.flatMap((item, index) => {
      if (!item.received) return [];
      return [{
        installment_number: index + 1,
        principal_amount: Math.round(Number(item.amount || 0) * 100) / 100,
        payment_method_id: item.payment_method_id,
        financial_account_id: item.financial_account_id,
        occurred_at: null, // O banco usa o mesmo timestamp de completed_at.
      }];
    });
    const payment_plan = installments.filter(item => item.payment_method_id).map(item => ({
      payment_method_id: item.payment_method_id,
      amount: Math.round(Number(item.amount || 0) * 100) / 100,
    }));
    const payment_preferences = installments.map((item, index) => ({
      installment_number: index + 1,
      payment_method_id: item.payment_method_id,
      financial_account_id: item.financial_account_id,
    }));

    return { installments: installmentPayload, payments: [] as [], reported_receipts, payment_plan, payment_preferences };
  };

  const submit = async () => {
    setCompletionAttempted(true);
    if (returnAwaitingClassification) {
      showToast({ msg: "Classifique a garantia do retorno antes de concluir.", type: "error" });
      return;
    }
    if (!detail?.id || completedSuccessfully || discountExceedsMax || discountExceedsServicePrice
      || (!coverageFree && Boolean(servicePriceValidationMessage)) || financeOptionsLoading || commercialItemsLoading) return;
    if (commercialPricing && commercialItemsError) {
      showToast({ msg: "Não foi possível validar Produtos e Serviços da OS: " + commercialItemsError, type: "error" });
      return;
    }
    if (financeValidationMessage || warrantyPriceError) return;
    if (generatesWarranty && (!warrantyStart || warrantyStartError || !warrantyStart.starts_on || warrantyStart.starts_on<warrantyStart.min_date || warrantyStart.starts_on>warrantyStart.max_date)) {
      showToast({msg:warrantyStartError||"Confira a data de início da garantia.",type:"error"});return;
    }
    if (generatesWarranty && (warrantyLoading || warrantyError || (warrantyOptionId && !selectedWarranty))) {
      showToast({ msg: warrantyError || "Carregando opções de garantia.", type: "error" });
      return;
    }
    if (removingEvidenceRef.current) return;
    if (paymentProofRequirementLoading || paymentProofRequirementError) {
      showToast({ msg: paymentProofRequirementError || "Verificando os requisitos de conclusão.", type: "error" });
      return;
    }
    if (!coverageFree && paymentProofEnabled && paymentProofRequired && !paymentProofFile && !paymentProofAttached && !paymentProofAlreadyOnOrder) {
      showToast({ msg: "Anexe o comprovante de pagamento antes de concluir a OS.", type: "error" });
      return;
    }
    if (paymentProofFile && (paymentProofTypeLoading || paymentProofTypeError || !paymentProofAttachmentTypeId)) {
      showToast({ msg: paymentProofTypeError || "Preparando o tipo de anexo do comprovante.", type: "error" });
      return;
    }
    if (deliveryEvidenceEnabled && deliveryEvidenceRequired && deliveryEvidenceFiles.length === 0 && !deliveryEvidenceAttached && !deliveryEvidenceAlreadyOnOrder) {
      showToast({ msg: "Anexe a evidência de entrega antes de concluir a OS.", type: "error" });
      return;
    }
    if (deliveryEvidenceFiles.length && !deliveryEvidenceAttachmentTypeId) {
      showToast({ msg: "Preparando o tipo de anexo Evidência de entrega.", type: "error" });
      return;
    }
    setSaving(true);
    let attachingPaymentProof = paymentProofFiles.length > 0;
    let attachingDeliveryEvidence = deliveryEvidenceFiles.length > 0;
    try {
      await assertOrderRulesForStage(String(detail.organization_id),String(detail.id),"finish");
      if (attachingPaymentProof) {
        if (!hasPermission("orders.section.images")) throw new Error("Você não tem permissão para anexar documentos.");
        for (const file of paymentProofFiles) {
          await attachOrderSituationDocument({
          organizationId: String(detail.organization_id),
          serviceOrderId: String(detail.id),
          attachmentTypeId: paymentProofAttachmentTypeId,
          file,
          optimizePhoto: true,
        });
        // O anexo permanece vinculado mesmo se a operação financeira precisar ser repetida.
        // Limpar o arquivo evita enviar a mesma foto duas vezes em uma nova tentativa.
        setPaymentProofFiles(current => current.filter(item => item !== file));
        setPaymentProofAttached(true);
        setPaymentProofAlreadyOnOrder(true);
        const key = ["orders", String(detail.organization_id), String(detail.id)];
        void queryClient.invalidateQueries({ queryKey: [...key, "situation-documents"] });
        void queryClient.invalidateQueries({ queryKey: [...key, "situation-documents-count"] });
        }
        attachingPaymentProof = false;
        const documentsKey = ["orders", String(detail.organization_id), String(detail.id)];
        void queryClient.invalidateQueries({ queryKey: [...documentsKey, "situation-documents"] });
        void queryClient.invalidateQueries({ queryKey: [...documentsKey, "situation-documents-count"] });
      }

      if (attachingDeliveryEvidence) {
        if (!hasPermission("orders.section.images")) throw new Error("Você não tem permissão para anexar documentos.");
        for (const file of deliveryEvidenceFiles) {
          await attachOrderSituationDocument({
            organizationId: String(detail.organization_id),
            serviceOrderId: String(detail.id),
            attachmentTypeId: deliveryEvidenceAttachmentTypeId,
            file,
            optimizePhoto: true,
          });
          // Keep successful uploads out of the retry queue.
          setDeliveryEvidenceFiles(current => current.filter(item => item !== file));
          setDeliveryEvidenceAttached(true);
          setDeliveryEvidenceAlreadyOnOrder(true);
          const key = ["orders", String(detail.organization_id), String(detail.id)];
          void queryClient.invalidateQueries({ queryKey: [...key, "situation-documents"] });
          void queryClient.invalidateQueries({ queryKey: [...key, "situation-documents-count"] });
        }
        attachingDeliveryEvidence = false;
        const documentsKey = ["orders", String(detail.organization_id), String(detail.id)];
        void queryClient.invalidateQueries({ queryKey: [...documentsKey, "situation-documents"] });
        void queryClient.invalidateQueries({ queryKey: [...documentsKey, "situation-documents-count"] });
      }

      if(generatesWarranty && warrantyStart && !warrantyStart.locked)
        await selectWarrantyStart(String(detail.organization_id),String(detail.id),warrantyStart.starts_on);
      const priceOverride = commercialPricing ? null : priceAtCompletion ? (coverageFree ? 0 : servicePrice) : null;
      const response = (financeEnabled || noCustomerCharge)
        ? await completeServiceOrderWithFinance(detail.id, priceOverride, discountMode, discountValue, { ...buildFinancePayload(), ...(selectedPaidWarranty ? {warranty:{option_id:warrantyOptionId,amount:warrantyAmount}} : {}) })
        : await completeServiceOrder(detail.id, priceOverride, discountMode, discountValue);
      const { data, error } = response;
      if (error) throw error;
      const financial = (data || {}) as any;
      void syncConfirmedOrderPatch(detail.id,financial);
      setOrders(current => current.map(order => order.id === detail.id ? { ...order, ...financial } : order));
      setCompletedSuccessfully(true);
      if (generatesWarranty) {
        setCertificateBusy(true);
        setCertificateError("");
        try {
          const certificate = await issueWarrantyCertificate(
            String(detail.organization_id), String(detail.id), warrantyOptionId || null,
          );
          setIssuedCertificate(certificate);
        } catch {
          // A emissão é idempotente (um certificado por OS): uma única nova tentativa
          // recupera falha passageira sem emitir em duplicidade.
          try {
            setIssuedCertificate(await issueWarrantyCertificate(
              String(detail.organization_id), String(detail.id), warrantyOptionId || null,
            ));
          } catch (retryFailure) {
            setCertificateError(formatError(retryFailure));
          }
        } finally { setCertificateBusy(false); }
      }
      void reloadOrders().catch(error => {
        console.warn("[OS] Falha ao atualizar a lista após conclusão:", error);
      });
    } catch (error) {
      showToast({
        msg: (attachingPaymentProof ? "Não foi possível anexar o comprovante: " : attachingDeliveryEvidence ? "Não foi possível anexar a evidência de entrega: " : "Não foi possível concluir a OS: ") + formatError(error),
        type: "error",
      });
    } finally { setSaving(false); }
  };

  const retryCertificate = async () => {
    if (!generatesWarranty || !completedSuccessfully || certificateBusy || !detail?.id) return;
    setCertificateBusy(true);
    setCertificateError("");
    try {
      const certificate = await issueWarrantyCertificate(
        String(detail.organization_id), String(detail.id), warrantyOptionId || null,
      );
      setIssuedCertificate(certificate);
    } catch (error) { setCertificateError(formatError(error)); }
    finally { setCertificateBusy(false); }
  };

  const printCertificate = async () => {
    if (!completedSuccessfully || !issuedCertificate || certificateBusy) return;
    setCertificateBusy(true);
    setCertificateError("");
    try {
      const file=await createWarrantyCertificatePdfFile(issuedCertificate,String(issuedCertificate.snapshot.os_number||"OS"));
      await printPdfDirect({org:issuedCertificate.organization_id,name:file.name,blob:file,kind:"a4"});
      showToast({msg:"Certificado enviado à fila de impressão.",type:"success"});
    }
    catch (error) { setCertificateError(formatError(error)); }
    finally { setCertificateBusy(false); }
  };

  return {
    open, setOpen, discount, setDiscount: (value: string) => { deliveryTouchedRef.current = true; setDiscount(value); }, deliveryPayment, deliveryPaymentError, reviewDeliveryPayment, discountMode, setDiscountMode, discountValue, usedItems, commercialPricing,
    generatesWarranty,
    coverageFree, noCustomerCharge, returnAwaitingClassification,
    priceAtCompletion, servicePriceInput, setServicePriceInput, servicePrice, servicePriceValidationMessage,
    partsTotal, subtotal: subtotal + warrantyAmount, maxDiscount, maxDiscountPercentage, maxDiscountAmount,
    discountPercentage, discountAmount, discountExceedsMax, discountExceedsServicePrice, finalTotal,
    financeEnabled, installments, applyInstallmentCount, addInstallment, removeInstallment, updateInstallment,
    paymentProofFile, paymentProofFiles, choosePaymentProof, removePaymentProof, paymentProofTypeLoading, paymentProofTypeError, paymentProofAttached,
    paymentProofEnabled, paymentProofRequired, paymentProofRequirementLoading, paymentProofRequirementError, paymentProofAlreadyOnOrder,
    deliveryEvidenceEnabled, deliveryEvidenceRequired, deliveryFromLogistics, deliveryEvidenceFiles, chooseDeliveryEvidence, removeDeliveryEvidence,
    deliveryEvidenceAlreadyOnOrder, deliveryEvidenceAttached,
    paymentProofAttachmentTypeId, deliveryEvidenceAttachmentTypeId,
    paymentProofOrganizationId: detail?.organization_id ? String(detail.organization_id) : null,
    paymentProofOrderId: detail?.id ? String(detail.id) : null,
    paymentProofOsNumber: detail?.os_number ? String(detail.os_number) : null,
    refreshPaymentProofFromMobile,
    canAttachPaymentProof: hasPermission("orders.section.images"),
    canRemoveEvidence: hasPermission("orders.documents.remove"), removingEvidenceId, removeSavedEvidence,
    installmentTotal, installmentDifference, totalPaidNow, openAmount,
    financeOptions, financeOptionsLoading, financeOptionsError, financeValidationMessage, completionAttempted,
    commercialItems, commercialItemsLoading, commercialItemsError,
    warrantyOptions:selectableWarrantyOptions, warrantyOptionId, setWarrantyOptionId, warrantyLoading, warrantyError,
    warrantyStart,warrantyStartEditing,setWarrantyStartEditing,setWarrantyStartDate,warrantyStartError,
    selectedPaidWarranty, paidWarrantyAllowed, warrantyPriceInput, setWarrantyPriceInput, automaticWarrantyPrice, warrantyPercentage: selectedWarranty?.percentage, warrantyPriceOverridden: warrantyPriceOverride !== null, resetWarrantyPrice: () => setWarrantyPriceInput(null), warrantyAmount, canEditWarrantyPrice, warrantyPriceError,
    completedSuccessfully, issuedCertificate, certificateError, certificateBusy, retryCertificate, printCertificate,
    reloadCommercialItems: () => detail?.id ? loadCommercialItems(String(detail.id)) : Promise.resolve(),
    openCompletion, closeCompletion, billingPreparing, billingError, submit,
  };
}
