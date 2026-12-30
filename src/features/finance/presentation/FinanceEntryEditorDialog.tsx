import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Camera, ChevronDown, LoaderCircle, FileText, ScanLine, Plus, Search, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { buildMonthlyInstallments } from "../domain/finance-entry.mjs";
import type {
  FinancialAllocationDraft,
  FinancialCategory,
  FinancialEntryDetail,
  FinancialEntryDraft,
  FinancialEntryType,
  FinancialRecurringFrequency,
  FinancialInstallmentDraft,
  FinancialPaymentMethod,
} from "../domain/finance.types";
import { searchFinancialCounterparties, type FinancialCounterparty } from "../infrastructure/finance-entries.repository";
import { scanExpenseDocument, expenseAttachmentType, expensePaymentType, expenseDisplayDescription, genericExpenseCategory, findExpenseScanHints, confirmedScanCategory, isCreditScan, suggestExpenseCategory, type ExpenseScan, type ExpenseSource } from "../infrastructure/expense-scan.repository";
import { AdminFieldLabel, FCurrencyInput, FInput, FSelect, FTextarea, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { formatCurrency } from "@/shared/domain/formatters";
import { formatFinancialDocument, maskFinancialDocumentInput } from "./financeDisplay";
import { FinanceQuickSupplierDialog } from "./FinanceQuickSupplierDialog";
import { FinanceModalDropdown } from "./FinanceModalDropdown";
import { useFinanceFoundation } from "../application/useFinanceFoundation";
import { useFinanceRecurring } from "../application/useFinanceRecurring";

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function FinanceEntryEditorDialog({
  open,
  entryType,
  initial,
  counterparties,
  counterpartySearch,
  counterpartyLoading,
  onCounterpartySearchChange,
  categories,
  defaultCategoryId,
  paymentMethods,
  saving,
  onClose,
  onSave,
  embedded = false,
}: {
  open: boolean;
  entryType: FinancialEntryType;
  initial?: FinancialEntryDetail | null;
  counterparties: FinancialCounterparty[];
  counterpartySearch: string;
  counterpartyLoading: boolean;
  onCounterpartySearchChange: (value: string) => void;
  categories: FinancialCategory[];
  defaultCategoryId?: string | null;
  paymentMethods: FinancialPaymentMethod[];
  saving: boolean;
  onClose: () => void;
  onSave: (draft: FinancialEntryDraft, source?: ExpenseSource) => Promise<void>;
  /** Renderiza o editor dentro do extrato, sem abrir outro modal sobre ele. */
  embedded?: boolean;
}) {
  const { hasPermission, hasModule, activeOrganizationId } = useAuth();
  const recurring = useFinanceRecurring(false);
  const foundation=useFinanceFoundation();
  const [accountType, setAccountType] = useState<"single" | "recurring">("single");
  const [frequency, setFrequency] = useState<FinancialRecurringFrequency>("monthly");
  const [interval, setIntervalValue] = useState(1);
  const [recurringEndDate, setRecurringEndDate] = useState("");
  const [description, setDescription] = useState("");
  const [counterpartDropdownOpen, setCounterpartDropdownOpen] = useState(false);
  const [quickSupplierOpen, setQuickSupplierOpen] = useState(false);
  const counterpartyContainerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!counterpartDropdownOpen) return;
    const onOutside = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (!counterpartyContainerRef.current?.contains(target) && !target.closest('[data-finance-combobox-popup="true"]')) setCounterpartDropdownOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [counterpartDropdownOpen]);
  const [issueDate, setIssueDate] = useState(today());
  const [competenceDate, setCompetenceDate] = useState(today());
  const [amount, setAmount] = useState("");
  const [counterpartId, setCounterpartId] = useState("");
  const [selectedCounterpartSnapshot, setSelectedCounterpartSnapshot] = useState<FinancialCounterparty | null>(null);
  const [counterpartName, setCounterpartName] = useState("");
  const [counterpartDocument, setCounterpartDocument] = useState("");
  const [notes, setNotes] = useState("");
  const [installmentCount, setInstallmentCount] = useState(1);
  const [firstDueDate, setFirstDueDate] = useState(today());
  const [categoryId, setCategoryId] = useState("");
  const [paymentPlan, setPaymentPlan] = useState<Array<{payment_method_id:string;amount:string}>>([]);
  const [scanBusy,setScanBusy]=useState(false),[scanMenu,setScanMenu]=useState(false),[scanError,setScanError]=useState(""),[scanResult,setScanResult]=useState<ExpenseScan|null>(null),[scanFile,setScanFile]=useState<File|null>(null),[paidExpense,setPaidExpense]=useState(false);
  const scanCamera=useRef<HTMLInputElement>(null),scanPicker=useRef<HTMLInputElement>(null),scanSeq=useRef(0),scanGate=useRef(false),saveGate=useRef(false);
  const [persisting,setPersisting]=useState(false);
  const [failedScanFile,setFailedScanFile]=useState<File|null>(null);
  const [historyCategoryId,setHistoryCategoryId]=useState("");
  const [categoryMessage,setCategoryMessage]=useState("");
  const [categoryBusy,setCategoryBusy]=useState(false);
  const [createdMethod,setCreatedMethod]=useState<FinancialPaymentMethod|null>(null);
  const allMethods=createdMethod&&!paymentMethods.some(m=>m.id===createdMethod.id)?[...paymentMethods,createdMethod]:paymentMethods;
  const canUseExpenseAi=hasModule("document_ai")&&hasPermission("document_ai.use");
  useEffect(()=>{scanSeq.current++;setScanBusy(false);scanGate.current=false;setScanResult(null);setScanFile(null);setScanError("");setScanMenu(false);setPaidExpense(false);setFailedScanFile(null);setHistoryCategoryId("");setCategoryMessage("");setCategoryBusy(false);setCreatedMethod(null);return()=>{scanSeq.current++;};},[open,activeOrganizationId,initial]);
  const [fieldErrors, setFieldErrors] = useState<{ description?: string; amount?: string; issueDate?: string; competenceDate?: string; installments?: string; allocations?: string; paymentPlan?: string }>({});

  const numericAmount = Number(amount || 0);
  const isRecurring = entryType === "payable" && !initial && accountType === "recurring";
  const creditExpense=Boolean(scanResult&&(isCreditScan(scanResult)||paymentPlan.some(part=>allMethods.some(method=>method.id===part.payment_method_id&&method.method_type==="credit_card"))));
  const needsPurpose=Boolean(scanResult&&!confirmedScanCategory(scanResult));
  const detectedType=scanResult?expensePaymentType(scanResult):"";
  const paymentLabels:Record<string,string>={credit_card:"Cartão de crédito",debit_card:"Cartão de débito",pix:"Pix",cash:"Dinheiro",boleto:"Boleto",transfer:"Transferência",other:"Outros"};
  const detectedPayment=scanResult?[scanResult.payment||paymentLabels[detectedType],scanResult.card_brand].filter(Boolean).join(" · "):"";
  const missingMethod=Boolean(detectedType&&paymentLabels[detectedType]&&!allMethods.some(m=>m.is_active&&m.method_type===detectedType));
  const busy = saving || persisting || scanBusy || categoryBusy || foundation.savePaymentMethod.isPending || recurring.saveMutation.isPending || recurring.generateMutation.isPending;
  const title = entryType === "receivable" ? "Conta a receber" : "Conta a pagar";
  const counterpartLabel = entryType === "receivable" ? "Cliente / pagador" : "Estabelecimento / fornecedor";
  const selectedCounterpart = useMemo(
    () => counterparties.find(item => item.id === counterpartId) || selectedCounterpartSnapshot,
    [counterparties, counterpartId, selectedCounterpartSnapshot],
  );

  useEffect(() => {
    if (!open) return;
    setAccountType("single");
    setFrequency("monthly");
    setIntervalValue(1);
    setRecurringEndDate("");
    if (initial) {
      setDescription(initial.description);
      setIssueDate(initial.issue_date);
      setCompetenceDate(initial.competence_date);
      setAmount(String(initial.original_amount));
      setCounterpartId(initial.counterpart_entity_id || "");
      setSelectedCounterpartSnapshot(initial.counterpart_entity_id ? {
        id: initial.counterpart_entity_id,
        name: initial.counterpart_name_snapshot || "Cadastro",
        document: initial.counterpart_document_snapshot || null,
        roles: [],
      } : null);
      setCounterpartName(initial.counterpart_name_snapshot || "");
      onCounterpartySearchChange(initial.counterpart_name_snapshot || "");
      setCounterpartDocument(initial.counterpart_document_snapshot || "");
      setNotes(initial.notes || "");
      setInstallmentCount(initial.installments.length || 1);
      setFirstDueDate(initial.installments[0]?.due_date || today());
      setCategoryId(initial.allocations[0]?.category_id || "");
      const storedPlan = Array.isArray(initial.source_details?.payment_plan) ? initial.source_details.payment_plan as Array<{payment_method_id:string;amount:number}> : [];
      setPaymentPlan(storedPlan.map(item => ({payment_method_id:item.payment_method_id,amount:String(item.amount)})));
    } else {
      const date = today();
      setDescription("");
      setIssueDate(date);
      setCompetenceDate(date);
      setAmount("");
      setCounterpartId("");
      setSelectedCounterpartSnapshot(null);
      setCounterpartName("");
      onCounterpartySearchChange("");
      setCounterpartDocument("");
      setNotes("");
      setInstallmentCount(1);
      setFirstDueDate(date);
      setCategoryId("");
      setPaymentPlan([]);
    }
    setFieldErrors({});
  }, [open, initial]);

  // Preenche automaticamente somente novas contas. Nunca sobrescreve a categoria
  // editada pelo usuário nem uma alocação de conta existente.
  useEffect(() => {
    if (!open || initial || !defaultCategoryId || scanResult || scanGate.current) return;
    const standard = categories.find(item =>
      item.id === defaultCategoryId && item.is_active &&
      item.nature === (entryType === "receivable" ? "revenue" : "expense"),
    );
    if (standard) setCategoryId(current => current || standard.id);
  }, [open, initial, defaultCategoryId, categories, entryType, scanResult]);

  useEffect(() => {
    if (!counterpartId || !selectedCounterpart) return;
    setSelectedCounterpartSnapshot(selectedCounterpart);
    setCounterpartName(selectedCounterpart.name);
    setCounterpartDocument(selectedCounterpart.document || "");
  }, [counterpartId, selectedCounterpart]);

  const selectCounterpart = (id: string) => {
    setCounterpartId(id);
    if (!id) {
      setSelectedCounterpartSnapshot(null);
      setCounterpartName("");
      setCounterpartDocument("");
      return;
    }
    const match = counterparties.find(item => item.id === id);
    if (match) setSelectedCounterpartSnapshot(match);
  };

  const runScan=async(file:File)=>{
    if(!activeOrganizationId||scanGate.current||busy||initial||entryType!=="payable")return;
    const org=activeOrganizationId,seq=++scanSeq.current;
    scanGate.current=true;setScanBusy(true);setScanMenu(false);setScanError("");setFailedScanFile(null);setCategoryMessage("");
    try{
      const active=categories.filter(c=>c.is_active&&c.nature==="expense");
      const result=await scanExpenseDocument(org,file,active.map(c=>c.name));
      if(seq!==scanSeq.current)return;
      const digits=result.document.replace(/\D/g,"");
      let match:FinancialCounterparty|undefined;
      if(digits.length===11||digits.length===14){try{const found=await searchFinancialCounterparties(org,"payable",digits);const exact=found.filter(c=>c.document?.replace(/\D/g,"")===digits);if(exact.length===1)match=exact[0];}catch{/* fornecedor é opcional */}}
      if(seq!==scanSeq.current)return;
      const hints=await findExpenseScanHints(org,result,match?.id).catch(()=>({possibleDuplicate:false,categoryId:null}));
      if(seq!==scanSeq.current)return;
      if(hints.possibleDuplicate)result.warning=[result.warning,"Possível despesa duplicada: já existe um lançamento com dados semelhantes. Confira antes de salvar."].filter(Boolean).join(" ");
      const credit=isCreditScan(result);
      setScanResult(result);setScanFile(file);setFieldErrors({});setPaidExpense(result.paid===true&&!credit&&hasPermission("finance.settlements.create"));
      setHistoryCategoryId(active.find(c=>c.id===hints.categoryId)?.id||"");
      setDescription(expenseDisplayDescription(result));
      if(result.amount!=null)setAmount(String(result.amount));
      else setAmount("");
      setIssueDate(result.issue_date||"");setCompetenceDate(result.issue_date||"");
      // Compra no crédito não informa o vencimento da fatura no recibo da maquineta.
      if(credit)setFirstDueDate(result.kind==="payment_proof"?"":result.due_date||"");
      else setFirstDueDate(result.due_date||result.issue_date||"");
      const category=active.find(c=>c.name===confirmedScanCategory(result))||genericExpenseCategory(active);
      setCategoryId(category?.id||"");
      setCounterpartId(match?.id||"");setSelectedCounterpartSnapshot(match||null);setCounterpartName(match?.name||result.supplier);setCounterpartDocument(match?.document||digits);onCounterpartySearchChange(match?.name||result.supplier);
      const methodType=expensePaymentType(result);const methods=allMethods.filter(m=>m.is_active&&m.method_type===methodType);
      setPaymentPlan(methods.length===1?[{payment_method_id:methods[0].id,amount:result.amount==null?"":String(result.amount)}]:[]);
      setNotes(current=>[current.trim(),result.reference?"Referência do documento: "+result.reference:"",result.payment?"Pagamento identificado: "+[result.payment,result.card_brand].filter(Boolean).join(" · "):""].filter(Boolean).join("\n"));
      setInstallmentCount(result.installments&&result.installments>=1&&result.installments<=60?result.installments:1);
    }catch(error){if(seq===scanSeq.current){setScanError(systemErrorMessage(error,"Não foi possível ler o documento."));if(file.size<=20*1024*1024)setFailedScanFile(file);}}
    finally{if(seq===scanSeq.current){scanGate.current=false;setScanBusy(false);}}
  };
  const classifyPurpose=async()=>{
    if(busy||scanGate.current||!scanResult||!activeOrganizationId||!canUseExpenseAi)return;
    const purpose=description.trim();
    if(purpose.length<3||purpose===expenseDisplayDescription(scanResult)){
      setCategoryMessage("Informe na origem o que foi comprado e para qual finalidade.");return;
    }
    const seq=++scanSeq.current;
    scanGate.current=true;setCategoryBusy(true);setCategoryMessage("");
    try{
      const active=categories.filter(c=>c.is_active&&c.nature==="expense");
      const name=await suggestExpenseCategory(activeOrganizationId,purpose,active.map(c=>c.name));
      if(seq!==scanSeq.current)return;
      const match=active.find(c=>c.name===name);
      if(match){setCategoryId(match.id);setFieldErrors(current=>({...current,allocations:undefined}));setCategoryMessage("Categoria sugerida pela finalidade informada. Confira antes de salvar.");}
      else setCategoryMessage("Não foi possível definir a categoria com segurança. Selecione manualmente.");
    }catch(error){if(seq===scanSeq.current)setCategoryMessage(systemErrorMessage(error,"Não foi possível sugerir a categoria."));}
    finally{if(seq===scanSeq.current){scanGate.current=false;setCategoryBusy(false);}}
  };
  const createDetectedMethod=async()=>{
    if(busy||!missingMethod||!hasPermission("finance.payment_methods.manage")||!activeOrganizationId)return;
    const org=activeOrganizationId,seq=scanSeq.current;
    try{
      const method=await foundation.savePaymentMethod.mutateAsync({name:paymentLabels[detectedType],method_type:detectedType as FinancialPaymentMethod["method_type"],percentage_fee:0,fixed_fee:0,settlement_days:0,requires_financial_account:true,creates_future_settlement:false,default_financial_account_id:null,is_active:true});
      if(seq!==scanSeq.current||org!==method.organization_id)return;
      setCreatedMethod(method);setPaymentPlan([{payment_method_id:method.id,amount:String(numericAmount||"")}]);
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível cadastrar a forma de pagamento."),"error");}
  };
  const save = async () => {
    if(busy||saveGate.current)return;
    const sameAmount = Boolean(initial && Math.round(Number(initial.original_amount) * 100) === Math.round(numericAmount * 100));
    const preserveInstallments = Boolean(sameAmount && initial && installmentCount === initial.installments.length && firstDueDate === initial.installments[0]?.due_date);
    const installments: FinancialInstallmentDraft[] = preserveInstallments
      ? initial!.installments.map(item => ({ installment_number: item.installment_number, due_date: item.due_date, amount: Number(item.original_amount) }))
      : firstDueDate && numericAmount > 0
        ? buildMonthlyInstallments(numericAmount, installmentCount, firstDueDate).map(item => ({ installment_number: item.installment_number, due_date: item.due_date, amount: item.amount }))
        : [];
    // Histórico antigo continua intacto quando os dados que definem a categoria não mudam.
    const preserveHistoric = Boolean(sameAmount && initial?.allocations.length && categoryId === initial?.allocations[0]?.category_id);
    const allocations: FinancialAllocationDraft[] = preserveHistoric
      ? initial!.allocations.map(item => ({
          category_id: item.category_id, cost_center_id: item.cost_center_id,
          mode: item.allocation_mode, value: item.allocation_mode === "percentage" ? Number(item.percentage || 0) : Number(item.amount),
          amount: Number(item.amount),
        }))
      : [{ category_id: categoryId, cost_center_id: null, mode: "percentage", value: 100, amount: numericAmount }];
    const nextErrors: typeof fieldErrors = {};
    if (!description.trim()&&!scanResult) nextErrors.description = "Informe a descrição.";
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) nextErrors.amount = "Informe um valor maior que zero.";
    if (!issueDate) nextErrors.issueDate = "Informe a data.";
    if (!competenceDate) nextErrors.competenceDate = "Informe a competência.";
    if (!categoryId) nextErrors.allocations = "Selecione uma categoria.";
    if (paymentPlan.length && (paymentPlan.some(item => !item.payment_method_id || !Number.isFinite(Number(item.amount)) || Number(item.amount) <= 0) || Math.round(paymentPlan.reduce((sum,item)=>sum+Number(item.amount),0)*100) !== Math.round(numericAmount*100))) nextErrors.paymentPlan = "Selecione as formas e distribua exatamente o valor total.";
    if (!firstDueDate || (!isRecurring && !installments.length)) nextErrors.installments = creditExpense?"Informe o vencimento da fatura do cartão.":"Informe o vencimento.";
    if (isRecurring && recurringEndDate && recurringEndDate < firstDueDate) nextErrors.installments = "O término deve ser igual ou posterior ao primeiro vencimento.";
    if (isRecurring && (!Number.isInteger(interval) || interval < 1)) nextErrors.installments = "Informe um intervalo válido.";
    else if (!isRecurring && Math.round(numericAmount * 100) < installmentCount) nextErrors.installments = "Reduza a quantidade de parcelas para evitar parcelas de valor zero.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    saveGate.current=true;setPersisting(true);
    try {
      if (isRecurring) {
        const id = await recurring.saveMutation.mutateAsync({
          payload: {
            entry_type: "payable",
            description: description.trim(),
            original_amount: numericAmount,
            counterpart_entity_id: counterpartId || null,
            counterpart_name: (counterpartId ? counterpartName : counterpartySearch).trim() || null,
            counterpart_document: counterpartDocument.replace(/\D/g, "") || null,
            frequency,
            interval_value: frequency === "custom" ? 1 : interval,
            custom_days: frequency === "custom" ? interval : null,
            start_date: firstDueDate,
            next_occurrence_date: firstDueDate,
            end_date: recurringEndDate || null,
            installment_count: 1,
            first_due_offset_days: 0,
            allocations: [{ category_id: categoryId, cost_center_id: null, mode: "percentage", value: 100, amount: numericAmount }],
            notes: notes.trim() || null,
          },
        });
        // Registre a primeira competência mesmo quando ela começa após os 90 dias padrão.
        const horizon = new Date();
        horizon.setDate(horizon.getDate() + 90);
        const horizonDate = `${horizon.getFullYear()}-${String(horizon.getMonth() + 1).padStart(2, "0")}-${String(horizon.getDate()).padStart(2, "0")}`;
        await recurring.generateMutation.mutateAsync({ id, untilDate: firstDueDate > horizonDate ? firstDueDate : undefined });
        notifyAdmin("Conta recorrente cadastrada com sucesso.", "success");
        onClose();
        return;
      }
      await onSave({
        id: initial?.id || null, entry_type: entryType, description: description.trim()||(scanResult?expenseDisplayDescription(scanResult):""),
        issue_date: issueDate, competence_date: competenceDate, original_amount: numericAmount,
        counterpart_entity_id: counterpartId || null,
        counterpart_name: (counterpartId ? counterpartName : counterpartySearch).trim() || null, counterpart_document: counterpartDocument.trim() || null,
        notes: notes.trim() || null, installments, allocations,
        payment_plan: paymentPlan.map(item => ({payment_method_id:item.payment_method_id,amount:Number(item.amount)})),
      }, !initial&&entryType==="payable"&&scanFile&&scanResult?{file:scanFile,attachmentType:expenseAttachmentType(scanResult.kind),openSettlement:paidExpense&&!creditExpense&&hasPermission("finance.settlements.create")}:undefined);
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, `Não foi possível salvar a ${title.toLocaleLowerCase("pt-BR")}.`), "error");
    }finally{saveGate.current=false;setPersisting(false);}
  };

  if (!open) return null;
  const visibleCounterparties = [...counterparties];
  if (
    selectedCounterpartSnapshot
    && !visibleCounterparties.some(item => item.id === selectedCounterpartSnapshot.id)
  ) {
    visibleCounterparties.unshift(selectedCounterpartSnapshot);
  }

  const categoryOptions = [
    { value: "", label: "Selecione uma categoria" },
    ...categories.filter(item => item.nature === (entryType === "receivable" ? "revenue" : "expense") && (item.is_active || item.id === categoryId))
      .map(item => ({ value: item.id, label: item.name })),
  ];

  const editorFields = <div className="space-y-5">
      {entryType==="payable"&&!initial&&accountType==="single"&&<div className="space-y-3 rounded-lg border border-primary/25 bg-primary/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="flex items-center gap-2 text-sm font-bold"><ScanLine size={18} className="text-primary"/> Digitalização inteligente</p><p className="mt-1 text-xs text-muted-foreground">Fotografe um recibo, boleto ou nota fiscal. Preenchemos os dados para você conferir.</p></div><AdminButton variant="primary" loading={scanBusy} loadingText="Identificando..." disabled={busy} onClick={()=>setScanMenu(v=>!v)}><Camera size={16}/> {scanResult?"Trocar documento":"Digitalizar"}</AdminButton></div>
        <input ref={scanCamera} type="file" accept="image/*" capture="environment" className="hidden" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void runScan(f);}}/>
        <input ref={scanPicker} type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.xml" className="hidden" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void runScan(f);}}/>
        {scanMenu&&<div className="flex flex-wrap gap-2"><AdminButton variant="secondary" onClick={()=>scanCamera.current?.click()}><Camera size={16}/> Abrir câmera</AdminButton><AdminButton variant="secondary" onClick={()=>scanPicker.current?.click()}><FileText size={16}/> Selecionar foto, PDF ou XML</AdminButton></div>}
        {!canUseExpenseAi&&<p className="text-xs text-muted-foreground">A leitura de fotos e PDFs requer a leitura de documentos com IA habilitada. XML e códigos bancários válidos podem ser lidos localmente.</p>}
        {scanError&&<p role="alert" className="text-xs text-destructive">{scanError} O preenchimento manual continua disponível.</p>}
        {failedScanFile&&hasPermission("finance.documents.manage")&&<AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>{setScanFile(failedScanFile);setScanResult({description:"",amount:null,issue_date:null,due_date:null,supplier:"",document:"",category:"",kind:"other",paid:null,payment:"",reference:"",warning:"Documento anexado sem leitura automática."});setFailedScanFile(null);setScanError("");setPaidExpense(false);setCategoryId(genericExpenseCategory(categories)?.id||"");setHistoryCategoryId("");setCategoryMessage("");}}>Anexar e preencher manualmente</AdminButton>}
        {scanResult&&<div className="space-y-2 rounded-md border border-border bg-card p-3"><p className="flex items-center gap-2 text-sm font-semibold"><FileText size={16} className="text-primary"/><span className="min-w-0 truncate">{scanFile?.name}</span></p><div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="truncate text-sm font-semibold">{scanResult.supplier||"Despesa"}</p><p className="text-xs text-muted-foreground">{detectedPayment||"Forma de pagamento a definir"}</p></div>{scanResult.amount!=null&&<p className="text-lg font-bold tabular-nums">{formatCurrency(scanResult.amount)}</p>}</div><p className="text-xs text-muted-foreground">{scanResult.amount==null?"Valor não identificado. Informe o valor.":"Confira os dados preenchidos abaixo."} {scanResult.warning}</p>{!hasPermission("finance.documents.manage")&&<p className="text-xs text-amber-600">Seu perfil pode digitalizar, mas não anexar documentos.</p>}{creditExpense?<p className="rounded-md border border-amber-500/25 bg-amber-500/5 p-2 text-xs text-amber-700 dark:text-amber-300">Informe o vencimento da fatura para registrar a conta a pagar. A compra não movimentará o caixa agora.</p>:hasPermission("finance.settlements.create")&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-primary" checked={paidExpense} disabled={busy} onChange={e=>setPaidExpense(e.target.checked)}/> Já paguei — abrir baixa após salvar</label>}<button type="button" className="text-xs font-semibold text-muted-foreground underline" disabled={busy} onClick={()=>{setScanFile(null);setScanResult(null);setPaidExpense(false);setHistoryCategoryId("");setCategoryMessage("");}}>Desvincular documento</button></div>}
      </div>}
      <div className="grid gap-4 sm:grid-cols-2">
        {entryType === "payable" && !initial && !scanResult && hasPermission("finance.recurring.manage") && <div className="sm:col-span-2"><FSelect label="Tipo de conta a pagar" value={accountType} options={[{ value: "single", label: "Conta avulsa" }, { value: "recurring", label: "Recorrente (assinatura, mensalidade ou contrato)" }]} onChange={(event: any) => {if(busy)return;setAccountType(event.target.value);if(event.target.value==="recurring"){setScanFile(null);setScanResult(null);setPaidExpense(false);}}} /></div>}
        <div className="sm:col-span-2"><FInput label={scanResult?"Descrição (opcional)":entryType === "payable" ? "Origem" : "Descrição"} disabled={busy} required={!scanResult} error={fieldErrors.description} value={description} onChange={(event: any) => { setFieldErrors(current => ({ ...current, description: undefined })); setDescription(event.target.value);setCategoryMessage(""); }} placeholder={scanResult?"Ex.: Compra de material (opcional)":entryType === "receivable" ? "Ex.: Serviço de manutenção" : "Ex.: Aluguel, compra de material ou assinatura"} /></div>
        <FCurrencyInput label="Valor" required error={fieldErrors.amount} value={amount} onChange={(event: any) => { setFieldErrors(current => ({ ...current, amount: undefined })); setAmount(event.target.value);if(scanResult&&paymentPlan.length===1)setPaymentPlan(current=>current.map(p=>({...p,amount:event.target.value}))); }} />
        <div className="space-y-2">
          <FSelect label="Categoria" required disabled={busy} value={categoryId} options={categoryOptions} error={fieldErrors.allocations} onChange={(event: any) => { setCategoryId(event.target.value);setCategoryMessage(""); setFieldErrors(current => ({ ...current, allocations: undefined })); }} />
          {needsPurpose&&<p className="text-xs text-muted-foreground">Categoria geral sugerida quando o documento não detalha o produto. Você pode alterar agora ou depois.</p>}
          {needsPurpose&&canUseExpenseAi&&<AdminButton variant="tertiary" size="sm" disabled={busy||description.trim().length<3||description.trim()===(scanResult?expenseDisplayDescription(scanResult):"")} loading={categoryBusy} loadingText="Sugerindo..." onClick={()=>void classifyPurpose()}><ScanLine size={14}/> Sugerir categoria</AdminButton>}
          {needsPurpose&&historyCategoryId&&historyCategoryId!==categoryId&&<button type="button" disabled={busy} className="block text-left text-xs font-semibold text-primary underline" onClick={()=>{setCategoryId(historyCategoryId);setFieldErrors(current=>({...current,allocations:undefined}));setCategoryMessage("Sugestão do histórico selecionada por você.");}}>Usar sugestão do histórico: {categories.find(c=>c.id===historyCategoryId)?.name}</button>}
          {categoryMessage&&<p role="status" className="text-xs text-muted-foreground">{categoryMessage}</p>}
        </div>
        {scanResult&&<FInput label="Data da despesa" required error={fieldErrors.issueDate} type="date" value={issueDate} onChange={(event:any)=>{setIssueDate(event.target.value);setCompetenceDate(event.target.value);if(!creditExpense&&!scanResult.due_date)setFirstDueDate(event.target.value);}}/>}
        <FInput label={creditExpense?"Vencimento da fatura":isRecurring ? "Primeiro vencimento" : "Vencimento"} required error={fieldErrors.installments} type="date" value={firstDueDate} onChange={(event: any) => setFirstDueDate(event.target.value)} />
        {!isRecurring && <FInput label="Número de parcelas" type="number" min="1" max="60" value={installmentCount} onChange={(event: any) => setInstallmentCount(Math.min(60, Math.max(1, Number(event.target.value || 1))))} />}
      </div>
      {isRecurring && <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
        <FSelect label="Periodicidade" value={frequency} options={[
          { value: "weekly", label: "Semanal" }, { value: "monthly", label: "Mensal" },
          { value: "yearly", label: "Anual" }, { value: "custom", label: "Personalizada" },
        ]} onChange={(event: any) => setFrequency(event.target.value as FinancialRecurringFrequency)} />
        <FInput label={frequency === "custom" ? "A cada quantos dias" : "Intervalo entre ocorrências"} type="number" min="1"
          value={interval} onChange={(event: any) => setIntervalValue(Math.min(frequency === "custom" ? 3650 : 120, Math.max(1, Math.floor(Number(event.target.value) || 1))))} />
        <FInput label="Término (opcional)" type="date" value={recurringEndDate} onChange={(event: any) => setRecurringEndDate(event.target.value)} />
        <p className="self-center text-xs text-muted-foreground">Sem data de término, a recorrência continua ativa até ser desativada.</p>
      </div>}
      {!isRecurring && installmentCount > 1 && <p className="text-xs text-muted-foreground">As {installmentCount} parcelas serão distribuídas em vencimentos mensais automaticamente.</p>}

      <div className="border-t border-border pt-4">
        <div className="flex items-end gap-2">
          <div ref={counterpartyContainerRef} className="relative min-w-0 flex-1">
            <AdminFieldLabel label={counterpartLabel + " (opcional)"} />
            <div className="relative">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input className={INPUT + " w-full pl-9 pr-9"} role="combobox" aria-busy={counterpartyLoading || undefined} aria-autocomplete="list"
                aria-expanded={counterpartDropdownOpen} aria-controls="finance-counterparty-options"
                placeholder="Busque pelo nome ou CPF/CNPJ"
                value={counterpartId ? selectedCounterpart?.name || counterpartName : counterpartySearch}
                onFocus={() => setCounterpartDropdownOpen(true)}
                onChange={event => { if (counterpartId) selectCounterpart(""); onCounterpartySearchChange(event.target.value); setCounterpartDropdownOpen(true); }}
                onKeyDown={event => { if (event.key === "Escape") setCounterpartDropdownOpen(false); }} />
              {counterpartyLoading ? <span role="status" aria-label="Consultando" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-primary"><LoaderCircle size={16} className="animate-spin" aria-hidden="true"/></span> : <button type="button" aria-label="Mostrar cadastros" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                onClick={() => setCounterpartDropdownOpen(current => !current)}><ChevronDown size={16} /></button>}
            </div>
            <FinanceModalDropdown open={counterpartDropdownOpen} anchorRef={counterpartyContainerRef} id="finance-counterparty-options">
              <button type="button" role="option" aria-selected={!counterpartId}
                className="flex h-[48px] w-full items-center rounded-md px-3 text-left text-xs hover:bg-muted"
                onClick={() => { selectCounterpart(""); onCounterpartySearchChange(""); setCounterpartDropdownOpen(false); }}>
                Sem vínculo
              </button>
              {!counterpartyLoading && visibleCounterparties.map(item => <button type="button" role="option" aria-selected={counterpartId === item.id} key={item.id}
                className="flex h-[48px] w-full flex-col justify-center overflow-hidden rounded-md px-3 text-left text-sm hover:bg-muted"
                onClick={() => { selectCounterpart(item.id); onCounterpartySearchChange(item.name); setCounterpartDropdownOpen(false); }}>
                <span className="w-full truncate font-semibold">{item.name}</span>
                {item.document && <span className="block text-xs text-muted-foreground">{formatFinancialDocument(item.document)}</span>}
              </button>)}
              {!counterpartyLoading && visibleCounterparties.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Nenhum cadastro encontrado. Você pode informar um nome sem vínculo.</p>}
            </FinanceModalDropdown>
          </div>
          {entryType === "payable" && hasPermission("customers.create") && <AdminButton variant="secondary" onClick={() => { setCounterpartDropdownOpen(false); setQuickSupplierOpen(true); }}>
            <Plus size={16} /> Cadastrar
          </AdminButton>}
        </div>
      </div>
      {entryType==="payable"&&!isRecurring&&<div className="space-y-2 border-t border-border pt-4">
        {detectedPayment&&<p className="text-xs text-muted-foreground">Pagamento identificado: {detectedPayment}</p>}
        {paymentPlan.length<=1?<FSelect label="Forma de pagamento" value={paymentPlan[0]?.payment_method_id||""} options={[{value:"",label:"A definir"},...allMethods.filter(m=>m.is_active||m.id===paymentPlan[0]?.payment_method_id).map(m=>({value:m.id,label:m.name}))]} error={fieldErrors.paymentPlan} disabled={busy} onChange={(e:any)=>{setPaymentPlan(e.target.value?[{payment_method_id:e.target.value,amount:String(numericAmount||"")}]:[]);setFieldErrors(current=>({...current,paymentPlan:undefined}));}}/>:<p className="text-xs text-muted-foreground">Distribuição em múltiplas formas de pagamento.</p>}
        {missingMethod&&hasPermission("finance.payment_methods.manage")&&<AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>void createDetectedMethod()}><Plus size={14}/> Cadastrar {paymentLabels[detectedType]}</AdminButton>}
        {missingMethod&&!hasPermission("finance.payment_methods.manage")&&<p className="text-xs text-muted-foreground">Forma identificada ainda não cadastrada. O texto será preservado nas observações.</p>}
      </div>}
      {(entryType === "receivable" || (entryType==="payable"&&!isRecurring&&paymentPlan.length>1)) && <div className="space-y-3 border-t border-border pt-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-foreground">Formas de Pagamentos</h3>
          <AdminButton variant="tertiary" className="h-[42px] shrink-0" onClick={() => setPaymentPlan(current => [...current,{payment_method_id:"",amount:""}])} disabled={paymentPlan.length >= 10}><Plus size={16} /> Adicionar forma</AdminButton>
        </div>
        {paymentPlan.map((item,index) => <div key={index} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_180px_42px]">
          <FSelect label={`Forma ${index+1}`} options={[{value:"",label:"Selecione"},...allMethods.filter(method => method.is_active || method.id === item.payment_method_id).map(method=>({value:method.id,label:method.name}))]} value={item.payment_method_id} onChange={(event:any)=>setPaymentPlan(current=>current.map((p,i)=>i===index?{...p,payment_method_id:event.target.value}:p))} />
          <FCurrencyInput label="Valor" value={item.amount} onChange={(event:any)=>setPaymentPlan(current=>current.map((p,i)=>i===index?{...p,amount:event.target.value}:p))} />
          <button type="button" aria-label={`Remover forma de pagamento ${index + 1}`} title="Remover forma" className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg border border-red-500/25 text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400" onClick={() => setPaymentPlan(current => current.filter((_, i) => i !== index))}><Trash2 size={17} /></button>
        </div>)}
        {fieldErrors.paymentPlan && <p className="text-xs font-semibold text-red-600">{fieldErrors.paymentPlan}</p>}
      </div>}
      <details className="rounded-lg border border-border px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-foreground">Outras informações (opcional)</summary>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {!scanResult&&<FInput label="Data de emissão" required error={fieldErrors.issueDate} type="date" value={issueDate} onChange={(event: any) => { setIssueDate(event.target.value); if (!initial) setCompetenceDate(event.target.value); }} />}
          <FInput label="Competência" required error={fieldErrors.competenceDate} type="date" value={competenceDate} onChange={(event: any) => setCompetenceDate(event.target.value)} />
          <div className="sm:col-span-2"><FInput label="CPF/CNPJ" inputMode="numeric" value={maskFinancialDocumentInput(counterpartDocument)} disabled={Boolean(counterpartId)} onChange={(event: any) => setCounterpartDocument(maskFinancialDocumentInput(event.target.value))} placeholder="000.000.000-00" /></div>
          <div className="sm:col-span-2"><FTextarea label="Observações" value={notes} onChange={(event: any) => setNotes(event.target.value)} /></div>
        </div>
      </details>
    </div>;
  const editorActions = <div className="flex flex-wrap items-center justify-between gap-3">
    <AdminButton variant="secondary" onClick={onClose} disabled={busy}>
      {embedded ? <><ArrowLeft size={16} /> Voltar</> : "Cancelar"}
    </AdminButton>
    <AdminButton onClick={() => void save()} loading={busy} loadingText="Salvando...">{paidExpense&&!creditExpense&&scanResult&&accountType==="single"?"Salvar e dar baixa":"Salvar"}</AdminButton>
  </div>;
  return <>
    {embedded ? <section aria-label="Editar lançamento" className="min-w-0 space-y-5">
      {editorFields}
      <div className="border-t border-border pt-4">{editorActions}</div>
    </section> : <AdminDialog
      open
      onClose={()=>{if(!busy&&!saveGate.current)onClose();}}
      title={initial ? `Editar ${title.toLocaleLowerCase("pt-BR")}` : `Nova ${title.toLocaleLowerCase("pt-BR")}`}
      description="Preencha os dados principais da conta."
      minimizedDescription={[description.trim(), counterpartName || selectedCounterpart?.name, numericAmount > 0 ? formatCurrency(numericAmount) : null].filter(Boolean).join(" · ") || "Lançamento em preenchimento"}
      minimizable={!busy}
      className="max-w-3xl"
      footer={editorActions}
    >{editorFields}</AdminDialog>}
  {quickSupplierOpen && <FinanceQuickSupplierDialog
    onClose={() => setQuickSupplierOpen(false)}
    onSaved={supplier => {
      setSelectedCounterpartSnapshot(supplier);
      setCounterpartId(supplier.id);
      setCounterpartName(supplier.name);
      setCounterpartDocument(supplier.document || "");
      onCounterpartySearchChange(supplier.name);
      setQuickSupplierOpen(false);
      setCounterpartDropdownOpen(false);
    }}
  />}
  </>;
}
