import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarClock, CheckCircle2, Circle, Plus, Search, Trash2, Users, LoaderCircle, UserPlus } from "lucide-react";
import { cn, formatCnpj, formatCpf, formatPhone } from "@/shared/domain/formatters";
import { useAuth } from "@/lib/auth";
import { QuickCustomerModal } from "@/features/orders/presentation/QuickCustomerModal";
import { WorkItemDateTimeField } from "./WorkItemDateTimeField";
import { WorkItemReadonlyDetails } from "./WorkItemReadonlyDetails";
import { AdminButton, AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { INPUT } from "@/shared/ui/admin/AdminFormControls";
import { Popover, PopoverAnchor, PopoverContent } from "@/shared/ui/primitives/popover";
import { InlineLoading, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import {
  addWorkChecklistItem, addWorkChecklistItems, findCustomerWorkOrders, findWorkCustomers, findWorkOrders, loadWorkDetails,
  removeWorkChecklistItem, saveWorkItem, updateWorkChecklistItem, updateWorkStatus,
  type WorkEmployee, type WorkItem, type WorkItemDraft, type WorkOrderOption, type WorkOutcome, type WorkPriority,
  type WorkStatus,
} from "../infrastructure/work-items.repository";

const STATUS: { value: WorkStatus; label: string }[] = [
  { value: "pending", label: "Pendente" }, { value: "in_progress", label: "Em andamento" },
  { value: "waiting", label: "Aguardando" }, { value: "completed", label: "Concluído" },
  { value: "cancelled", label: "Cancelado" },
];
const PRIORITY: { value: WorkPriority; label: string }[] = [
  { value: "low", label: "Baixa" }, { value: "normal", label: "Normal" },
  { value: "high", label: "Alta" }, { value: "urgent", label: "Urgente" },
];
const OUTCOME: { value: WorkOutcome; label: string }[] = [
  { value: "fulfilled", label: "Cumprido" }, { value: "not_fulfilled", label: "Não cumprido" },
  { value: "no_show", label: "Não compareceu" }, { value: "cancelled", label: "Cancelado" },
];
const REMINDERS = [
  { value: 0, label: "No vencimento" }, { value: 30, label: "30 minutos antes" },
  { value: 60, label: "1 hora antes" }, { value: 1440, label: "1 dia antes" },
  { value: 10080, label: "7 dias antes" },
];
const emptyDraft = (): WorkItemDraft => ({
  kind: "task", title: "", description: "", status: "pending", outcome: null,
  priority: "normal", category: "", starts_at: null, due_at: null,
  reminder_minutes: [1440, 60], assigned_employee_ids: [], customer_id: null, service_order_id: null,
});
const toDraft = (item: WorkItem) => ({
  kind: item.kind, title: item.title, description: item.description || "", status: item.status,
  outcome: item.outcome, priority: item.priority, category: item.category || "",
  starts_at: item.starts_at, due_at: item.due_at,
  reminder_minutes: item.reminder_minutes || [],
  assigned_employee_ids: item.assigned_employee_ids || [], customer_id: item.customer_id,
  service_order_id: item.service_order_id,
});
const HISTORY_FIELD_LABELS: Record<string, string> = {
  kind: "Tipo", title: "Título", description: "Descrição", status: "Andamento",
  outcome: "Resultado", priority: "Prioridade", category: "Categoria",
  starts_at: "Início", due_at: "Prazo", reminder_minutes: "Lembretes",
  assigned_employee_ids: "Responsáveis", customer_id: "Cliente vinculado",
  service_order_id: "OS vinculada",
};
function historyValue(field: string, value: string | null): string {
  if (value == null || value === "" || value === "Não informado") return "Não informado";
  if (field === "kind") return value === "task" ? "Tarefa" : value === "commitment" ? "Compromisso" : value;
  if (field === "status") return STATUS.find(status => status.value === value)?.label || value;
  if (field === "priority") return PRIORITY.find(priority => priority.value === value)?.label || value;
  if (field === "outcome") return OUTCOME.find(outcome => outcome.value === value)?.label || value;
  if (field === "starts_at" || field === "due_at") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", {
      day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
    });
  }
  return value;
}
function activityTitle(action: string): string {
  if (action === "created") return "Atividade criada";
  if (action === "checklist_added") return "Etapa adicionada";
  if (action === "checklist_removed") return "Etapa removida";
  if (action === "checklist_done") return "Etapa concluída";
  if (action === "checklist_reopened") return "Etapa reaberta";
  return "Atividade atualizada";
}
function legacyActivityDetail(action: string): string | null {
  if (action === "rescheduled") return "Prazo alterado (os valores anteriores não foram registrados).";
  if (action === "assigned") return "Responsáveis alterados (os valores anteriores não foram registrados).";
  if (action.startsWith("status:")) {
    const next = STATUS.find(status => status.value === action.slice(7))?.label || action.slice(7);
    return "Andamento alterado para " + next + ".";
  }
  return null;
}
const fieldLabel = "mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-muted-foreground";
const selectClass = cn(INPUT, "h-10 w-full text-sm");
type WorkCustomer = { id: string; full_name: string; trade_name: string | null; document: string | null; cnpj: string | null; phone: string | null; whatsapp: string | null };

function CustomerSummary({ customer }: { customer: WorkCustomer }) {
  const document = customer.cnpj ? `CNPJ ${formatCnpj(customer.cnpj)}` : customer.document ? `CPF ${formatCpf(customer.document)}` : "";
  const phone = customer.whatsapp || customer.phone;
  return <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
    <span className="min-w-0 font-semibold text-foreground">{customer.trade_name || customer.full_name}</span>
    {document && <span className="text-xs text-muted-foreground">{document}</span>}
    {phone && <span className="text-xs text-muted-foreground">{formatPhone(phone)}</span>}
  </span>;
}

export function WorkItemDialog({
  open, item, initialKind = "task", linkedOrder, organizationId, employees, canEdit, canPerform, onClose, onSaved,
}: {
  open: boolean; item: WorkItem | null; initialKind?: "task" | "commitment";
  linkedOrder?: Pick<WorkOrderOption, "id" | "os_number" | "customer_id">;
  organizationId: string; employees: WorkEmployee[];
  canEdit: boolean; canPerform: boolean; onClose: () => void; onSaved: (item: WorkItem) => void;
}) {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const canCreateCustomer = hasPermission("customers.create");
  const isFinalized = item?.status === "completed" || item?.status === "cancelled";
  const [draft, setDraft] = useState<WorkItemDraft>(emptyDraft);
  const [section, setSection] = useState<"details" | "checklist" | "history">("details");
  const [saving, setSaving] = useState(false);
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerResults, setCustomerResults] = useState<WorkCustomer[]>([]);
  const [customerInfo, setCustomerInfo] = useState<WorkCustomer | null>(null);
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);
  const [searchingCustomer, setSearchingCustomer] = useState(false);
  const [customerSearchResolved, setCustomerSearchResolved] = useState("");
  const [orderOptions, setOrderOptions] = useState<{ id: string; os_number: number | string }[]>([]);
  const [linkMode, setLinkMode] = useState<"customer" | "order">("customer");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderResults, setOrderResults] = useState<WorkOrderOption[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<WorkOrderOption | null>(null);
  const [searchingOrders, setSearchingOrders] = useState(false);
  const [stagedChecklist, setStagedChecklist] = useState<string[]>([]);
  const [checklistTitle, setChecklistTitle] = useState("");
  const [detailBusy, setDetailBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(item ? toDraft(item) : {
      ...emptyDraft(), kind: initialKind,
      customer_id: linkedOrder?.customer_id || null,
      service_order_id: linkedOrder?.id || null,
    });
    setSection("details");
    setCustomerSearch("");
    setCustomerResults([]);
    setCustomerInfo(item?.customer || null);
    setQuickCustomerOpen(false);
    setSearchingCustomer(false);
    setCustomerSearchResolved("");
    setOrderOptions([]);
    setLinkMode(linkedOrder || item?.service_order_id ? "order" : "customer");
    setOrderSearch("");
    setOrderResults([]);
    setSelectedOrder(null);
    setSearchingOrders(false);
    setStagedChecklist([]);
    setChecklistTitle("");
  }, [open, item?.id, initialKind, linkedOrder?.id, linkedOrder?.customer_id]);

  useEffect(() => {
    if (!open || isFinalized || !organizationId || !customerSearch.trim() || customerSearch.trim().length < 2 || draft.customer_id) {
      setSearchingCustomer(false);
      return;
    }
    let alive = true;
    setSearchingCustomer(true);
    const timer = window.setTimeout(() => {
      void findWorkCustomers(organizationId, customerSearch)
        .then(results => { if (alive) { setCustomerResults(results as WorkCustomer[]); setCustomerSearchResolved(customerSearch); } })
        .catch(error => { if (alive) notifyAdmin(error.message || "Não foi possível buscar clientes.", "error"); })
        .finally(() => { if (alive) setSearchingCustomer(false); });
    }, 300);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [open, organizationId, customerSearch, draft.customer_id, isFinalized]);

  useEffect(() => {
    if (!open || !draft.customer_id || linkMode !== "customer") { setOrderOptions([]); return; }
    let alive = true;
    void findCustomerWorkOrders(organizationId, draft.customer_id)
      .then(results => { if (alive) setOrderOptions(results); })
      .catch(() => { if (alive) setOrderOptions([]); });
    return () => { alive = false; };
  }, [organizationId, draft.customer_id, open, linkMode]);

  useEffect(() => {
    if (!open || isFinalized || linkMode !== "order" || draft.service_order_id || !orderSearch.replace(/\D/g, "")) {
      setSearchingOrders(false);
      return;
    }
    let active = true;
    setSearchingOrders(true);
    const timer = window.setTimeout(() => {
      void findWorkOrders(organizationId, orderSearch)
        .then(rows => { if (active) setOrderResults(rows); })
        .catch(error => { if (active) notifyAdmin(error.message || "Não foi possível buscar OS.", "error"); })
        .finally(() => { if (active) setSearchingOrders(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, organizationId, orderSearch, draft.service_order_id, isFinalized, linkMode]);

  const details = useQuery({
    queryKey: ["work-item-details", organizationId, item?.id],
    enabled: open && Boolean(item?.id),
    queryFn: () => loadWorkDetails(organizationId, item!.id),
  });

  const set = <K extends keyof WorkItemDraft>(key: K, value: WorkItemDraft[K]) => {
    setDraft(current => ({ ...current, [key]: value }));
  };
  const save = async () => {
    if ((!canEdit && !canPerform) || isFinalized || saving || !organizationId) return;
    if (linkedOrder && !linkedOrder.customer_id) {
      notifyAdmin("Não foi possível identificar o cliente vinculado à OS.", "error");
      return;
    }
    if (draft.title.trim().length < 3) { notifyAdmin("Informe um título com pelo menos 3 caracteres.", "error"); return; }
    if (draft.starts_at && draft.due_at && draft.starts_at > draft.due_at) {
      notifyAdmin("O prazo não pode ser anterior ao início.", "error"); return;
    }
    if (draft.status === "completed" && draft.kind === "commitment" && !draft.outcome) {
      notifyAdmin("Informe o resultado antes de concluir o compromisso.", "error"); return;
    }
    setSaving(true);
    try {
      const saved = item && !canEdit && canPerform
        ? await updateWorkStatus(organizationId, item, draft.status, draft.outcome)
        : await saveWorkItem(organizationId, linkedOrder ? {
          ...draft, customer_id: linkedOrder.customer_id, service_order_id: linkedOrder.id,
        } : draft, item?.id);
      if (!item && stagedChecklist.length) {
        try {
          await addWorkChecklistItems(organizationId, saved.id, stagedChecklist);
        } catch (checklistError) {
          notifyAdmin("Atividade salva, mas não foi possível adicionar todas as etapas. Abra o checklist para tentar novamente.", "error");
          onSaved(saved);
          return;
        }
      }
      notifyAdmin(item ? "Atividade atualizada." : "Atividade registrada.", "success");
      onSaved(saved);
    } catch (error) {
      notifyAdmin(error instanceof Error ? error.message : "Erro ao salvar atividade.", "error");
    } finally { setSaving(false); }
  };

  const mutateChecklist = async (action: () => Promise<void>) => {
    if (!item || (!canEdit && !canPerform) || isFinalized || detailBusy) return;
    setDetailBusy(true);
    try {
      await action();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["work-item-details", organizationId, item.id] }),
        queryClient.invalidateQueries({ queryKey: ["work-items", organizationId] }),
      ]);
    } catch (error) {
      notifyAdmin(error instanceof Error ? error.message : "Falha ao atualizar checklist.", "error");
    } finally { setDetailBusy(false); }
  };
  const addChecklist = () => {
    if (!item || !checklistTitle.trim()) return;
    void mutateChecklist(async () => {
      await addWorkChecklistItem(organizationId, item.id, checklistTitle, (details.data?.checklist.length || 0) + 1);
      setChecklistTitle("");
    });
  };
  const counts = details.data?.checklist || [];
  const addStagedChecklist = () => {
    const label = checklistTitle.trim();
    if (!label || stagedChecklist.length >= 50) return;
    setStagedChecklist(current => [...current, label]);
    setChecklistTitle("");
  };
  const chooseLinkMode = (mode: "customer" | "order") => {
    if (mode === linkMode) return;
    setLinkMode(mode);
    setDraft(current => ({ ...current, customer_id: null, service_order_id: null }));
    setCustomerSearch(""); setCustomerInfo(null); setCustomerResults([]);
    setOrderSearch(""); setOrderResults([]); setSelectedOrder(null); setOrderOptions([]);
  };
  const done = counts.filter(check => check.done).length;
  const isEditable = canEdit && !isFinalized;
  const isPerformable = canPerform && !isFinalized;
  const customerDocumentDigits = customerSearch.replace(/\D/g, "");

  return <><AdminDialog
    open={open} onClose={() => { if (!saving) onClose(); }}
    title={item ? (isFinalized ? "Detalhes da atividade" : "Editar atividade") : "Nova atividade"}
    description={item ? (item.kind === "commitment" ? "Compromisso registrado" : "Tarefa da equipe") : "Registre tarefas e compromissos em um só lugar"}
    minimizedDescription={draft.title || "Compromissos e Tarefas"}
    className="max-w-3xl h-[min(780px,calc(100dvh-1.5rem))]"
    footer={<div className="flex justify-end gap-2">
      <BtnSecondary disabled={saving} onClick={onClose}>Fechar</BtnSecondary>
      {(isEditable || (item && isPerformable)) && <BtnPrimary onClick={() => { void save(); }} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>}
    </div>}
  >
    <div className="space-y-4 text-foreground">
      {!isFinalized && section === "details" && <>
        {!item && <div className="space-y-2 text-center">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Começar com um modelo</p>
          <div className="flex flex-wrap justify-center gap-2">
            {[
              { label: "Retorno do cliente", kind: "commitment" as const, title: "Cliente retornará à loja", category: "Atendimento" },
              { label: "Ligar para cliente", kind: "task" as const, title: "Entrar em contato com o cliente", category: "Atendimento" },
              { label: "Verificar peça", kind: "task" as const, title: "Verificar disponibilidade da peça", category: "Estoque" },
            ].map(template => <button key={template.label} type="button" onClick={() => setDraft(current => ({
              ...current, kind: template.kind, title: template.title, category: template.category,
            }))} className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs font-semibold text-primary transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary/10 motion-reduce:transform-none">{template.label}</button>)}
          </div>
        </div>}
        <div className="flex gap-2 rounded-xl bg-muted/60 p-1">
          {([{ value: "task", label: "Tarefa" }, { value: "commitment", label: "Compromisso" }] as const).map(option =>
            <button key={option.value} type="button" disabled={!isEditable}
              onClick={() => set("kind", option.value)}
              className={cn("flex-1 rounded-lg px-3 py-2.5 text-sm font-bold transition-all",
                draft.kind === option.value ? "bg-card text-primary shadow-sm ring-1 ring-primary/15" : "text-muted-foreground hover:text-foreground")}>{option.label}</button>,
          )}
        </div>
      </>}
      <div role="tablist" aria-label="Seções da atividade" className="flex min-w-0 gap-6 overflow-x-auto border-b border-border">
        {([
          { key: "details", label: "Geral" },
          { key: "checklist", label: "Checklist" },
          ...(item ? [{ key: "history", label: "Histórico" } as const] : []),
        ] as const).map(tab => (
          <button key={tab.key} type="button" role="tab"
            aria-selected={section === tab.key}
            onClick={() => setSection(tab.key)}
            className={cn(
              "relative shrink-0 whitespace-nowrap border-b-2 px-1 pb-3 pt-1 text-xs font-bold transition-colors",
              section === tab.key
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}>
            {tab.label}
          </button>
        ))}
      </div>

      {section === "details" && (isFinalized || (!isEditable && !isPerformable) ? <WorkItemReadonlyDetails item={item!} employees={employees} /> : <div className="space-y-4">
        {!linkedOrder && <div className="space-y-2">
          <label className={fieldLabel}>Cliente / OS vinculada <span className="font-normal normal-case text-muted-foreground">(opcional)</span></label>
          <div className="grid grid-cols-2 gap-2">
            {([{ mode: "customer", label: "Cliente" }, { mode: "order", label: "OS" }] as const).map(option => (
              <button key={option.mode} type="button" disabled={!isEditable}
                onClick={() => chooseLinkMode(option.mode)}
                className={cn("h-10 rounded-lg border px-3 text-xs font-bold transition-colors",
                  linkMode === option.mode
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground")}>
                {option.label}
              </button>
            ))}
          </div>
          {linkMode === "order" ? (draft.service_order_id ? (
            <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="shrink-0 text-sm font-bold text-primary">OS {selectedOrder?.os_number ?? item?.service_order?.os_number ?? (orderSearch.trim() || "vinculada")}</span>
                {(selectedOrder?.customer || item?.customer) && <CustomerSummary customer={(selectedOrder?.customer || item?.customer)!} />}
              </div>
              {isEditable && <BtnSecondary size="sm" onClick={() => {
                setDraft(current => ({ ...current, customer_id: null, service_order_id: null }));
                setOrderSearch(""); setOrderResults([]); setSelectedOrder(null);
              }}>Trocar</BtnSecondary>}
            </div>
          ) : (
            <div className="space-y-2">
              <Popover open={orderResults.length > 0 && !draft.service_order_id}
                onOpenChange={value => { if (!value) setOrderResults([]); }}>
                <PopoverAnchor asChild>
                  <div className="relative">
                    <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input className={cn(INPUT, "pl-9")} value={orderSearch} disabled={!isEditable}
                      inputMode="numeric" placeholder="Buscar pelo número da OS"
                      onChange={event => { setOrderSearch(event.target.value); setOrderResults([]); }} />
                  </div>
                </PopoverAnchor>
                <PopoverContent align="start" side="bottom" sideOffset={4} collisionPadding={12}
                  onOpenAutoFocus={event => event.preventDefault()}
                  className="z-[220] w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-32px)] border-border bg-popover p-1 text-popover-foreground shadow-xl">
                  <div className="max-h-48 overflow-y-auto">
                    {orderResults.map(order => <button key={order.id} type="button"
                      onClick={() => {
                        setDraft(current => ({ ...current, service_order_id: order.id, customer_id: order.customer_id }));
                        setSelectedOrder(order);
                        setOrderSearch(String(order.os_number)); setOrderResults([]);
                      }}
                      className="block w-full rounded-md px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted">
                      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="shrink-0 font-bold text-primary">OS {order.os_number}</span>
                        {order.customer && <CustomerSummary customer={order.customer} />}
                      </span>
                    </button>)}
                  </div>
                </PopoverContent>
              </Popover>
              {searchingOrders && <InlineLoading text="Buscando OS..." />}
              {orderSearch.trim() && !searchingOrders && !orderResults.length &&
                <p className="text-[11px] text-muted-foreground">Nenhuma OS encontrada para este número.</p>}
            </div>
          )) : (
            <>
              {draft.customer_id ? (
                <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-primary/5 px-3 py-3">
                  <div className="min-w-0 text-sm">
                    <CustomerSummary customer={customerInfo || item?.customer || {
                      id: draft.customer_id, full_name: "Cliente selecionado", trade_name: null,
                      document: null, cnpj: null, phone: null, whatsapp: null
                    }} />
                  </div>
                  {isEditable && <BtnSecondary size="sm" onClick={() => {
                    setDraft(current => ({ ...current, customer_id: null, service_order_id: null }));
                    setCustomerInfo(null); setCustomerSearch(""); setCustomerResults([]);
                  }}>Trocar</BtnSecondary>}
                </div>
              ) : (
                <div className="space-y-2">
                  <Popover open={customerResults.length > 0 && !draft.customer_id}
                    onOpenChange={value => { if (!value) setCustomerResults([]); }}>
                    <PopoverAnchor asChild>
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="relative min-w-0 flex-1">
                          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                          <input className={cn(INPUT, "pl-9 pr-10")} aria-busy={searchingCustomer} disabled={!isEditable} value={customerSearch}
                            onChange={event => { setCustomerSearch(event.target.value); setCustomerSearchResolved(""); setCustomerResults([]); }}
                            placeholder="Nome, CPF ou CNPJ" />{searchingCustomer&&<span role="status" aria-label="Buscando clientes" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-primary"><LoaderCircle size={16} className="animate-spin"/></span>}
                        </div>
                        {canCreateCustomer && isEditable && <AdminButton variant="tertiary" size="sm"
                          className="h-[42px] w-[42px] shrink-0 justify-center !p-0" aria-label="Cadastrar cliente" title="Cadastrar cliente" onClick={() => setQuickCustomerOpen(true)}>
                          <UserPlus size={17} />
                        </AdminButton>}
                      </div>
                    </PopoverAnchor>
                    <PopoverContent align="start" side="bottom" sideOffset={4} collisionPadding={12}
                      onOpenAutoFocus={event => event.preventDefault()}
                      className="z-[220] w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-32px)] border-border bg-popover p-1 text-popover-foreground shadow-xl">
                      <div className="max-h-48 space-y-0.5 overflow-y-auto">
                        {customerResults.map(customer => <button key={customer.id} type="button"
                          onClick={() => {
                            setDraft(current => ({ ...current, customer_id: customer.id, service_order_id: null }));
                            setCustomerInfo(customer); setCustomerResults([]); setCustomerSearch("");
                          }}
                          className="block w-full rounded-md px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted">
                          <CustomerSummary customer={customer} />
                        </button>)}
                      </div>
                    </PopoverContent>
                  </Popover>
                  
                  {customerSearch.trim().length >= 2 && customerSearchResolved === customerSearch
                    && !searchingCustomer && !customerResults.length &&
                    <p className="text-[11px] text-muted-foreground">Nenhum cliente encontrado nesta busca.</p>}
                </div>
              )}
              {draft.customer_id && <div className="pt-1">
                <label className={fieldLabel}>OS vinculada (opcional)</label>
                <select className={selectClass} disabled={!isEditable} value={draft.service_order_id || ""}
                  onChange={event => set("service_order_id", event.target.value || null)}>
                  <option value="">Nenhuma OS</option>
                  {draft.service_order_id && !orderOptions.some(order => order.id === draft.service_order_id) &&
                    <option value={draft.service_order_id}>OS vinculada</option>}
                  {orderOptions.map(order => <option key={order.id} value={order.id}>OS {order.os_number}</option>)}
                </select>
              </div>}
            </>
          )}
        </div>}
        <div>
          <label className={fieldLabel}>Título <span className="text-red-600 dark:text-red-400">*</span></label>
          <input className={INPUT} maxLength={180} value={draft.title} disabled={!isEditable}
            placeholder={draft.kind === "commitment" ? "O que foi combinado com o cliente?" : "O que precisa ser feito?"}
            onChange={event => set("title", event.target.value)} />
        </div>
        <div>
          <label className={fieldLabel}>Descrição</label>
          <textarea className={cn(INPUT, "min-h-24 resize-y")} value={draft.description} disabled={!isEditable}
            placeholder="Contexto, orientações e informações importantes…" onChange={event => set("description", event.target.value)} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={fieldLabel}>Andamento</label>
            <select className={selectClass} value={draft.status} disabled={!isPerformable}
              onChange={event => set("status", event.target.value as WorkStatus)}>
              {STATUS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          <div><label className={fieldLabel}>Prioridade</label>
            <select className={selectClass} value={draft.priority} disabled={!isEditable}
              onChange={event => set("priority", event.target.value as WorkPriority)}>
              {PRIORITY.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          {draft.kind === "commitment" && draft.status === "completed" && <div className="sm:col-span-2">
            <label className={fieldLabel}>Resultado do compromisso <span className="text-red-600 dark:text-red-400">*</span></label>
            <select className={selectClass} value={draft.outcome || ""} disabled={!isPerformable}
              onChange={event => set("outcome", (event.target.value || null) as WorkOutcome | null)}>
              <option value="">Selecione o resultado</option>
              {OUTCOME.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>}
          <div className="space-y-3 rounded-xl border border-primary/15 bg-primary/[.035] p-3.5 sm:col-span-2">
            <div className="flex items-center gap-2">
              <CalendarClock size={17} className="text-primary" />
              <span className="text-sm font-bold text-foreground">Datas e horários</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <WorkItemDateTimeField label="Início" value={draft.starts_at} disabled={!isEditable}
                onChange={value => set("starts_at", value)} />
              <WorkItemDateTimeField label="Prazo / término" value={draft.due_at} disabled={!isEditable}
                onChange={value => set("due_at", value)} />
            </div>
          </div>
          <div className="sm:col-span-2"><label className={fieldLabel}>Categoria (opcional)</label>
            <input className={INPUT} value={draft.category} maxLength={80} disabled={!isEditable}
              placeholder="Ex.: Retornos, Fornecedores, Atendimento" onChange={event => set("category", event.target.value)} />
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-border p-3">
          <div className="flex items-center gap-2"><Users size={16} className="text-primary" /><span className="text-sm font-bold">Responsáveis</span>
            <span className="ml-auto text-xs text-muted-foreground">{draft.assigned_employee_ids.length} selecionado(s)</span>
          </div>
          <div className="grid max-h-48 grid-cols-1 gap-1 overflow-y-auto overscroll-contain sm:grid-cols-2">
            {[...employees].sort((a, b) =>
              Number(draft.assigned_employee_ids.includes(b.id)) - Number(draft.assigned_employee_ids.includes(a.id))
              || a.full_name.localeCompare(b.full_name, "pt-BR", { sensitivity: "base" })
            ).map(employee => <label key={employee.id}
              className={cn("flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-xs transition-colors",
                draft.assigned_employee_ids.includes(employee.id) ? "bg-primary/10 text-primary" : "hover:bg-muted/50")}>
              <input type="checkbox" className="accent-primary" checked={draft.assigned_employee_ids.includes(employee.id)}
                disabled={!isEditable} onChange={event => set("assigned_employee_ids",
                  event.target.checked
                    ? [...draft.assigned_employee_ids, employee.id]
                    : draft.assigned_employee_ids.filter(id => id !== employee.id))} />
              <span className="truncate font-medium">{employee.full_name}</span>
            </label>)}
            {!employees.length && <p className="p-2 text-sm text-muted-foreground">Nenhum funcionário ativo.</p>}
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-border p-3">
          <p className="flex items-center gap-2 text-sm font-bold"><Bell size={16} className="text-primary" /> Lembretes</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {REMINDERS.map(reminder => <label key={reminder.value} className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" disabled={!isEditable} checked={draft.reminder_minutes.includes(reminder.value)}
                onChange={event => set("reminder_minutes", event.target.checked
                  ? [...draft.reminder_minutes, reminder.value]
                  : draft.reminder_minutes.filter(value => value !== reminder.value))} />
              {reminder.label}
            </label>)}
          </div>
          <p className="text-[11px] text-muted-foreground">Os alertas são enviados no CRM para os responsáveis e para quem criou a atividade.</p>
        </div>

      </div>)}

      {section === "checklist" && (!item ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold">Checklist da atividade</span>
            <span className="text-xs text-muted-foreground">{stagedChecklist.length} etapa(s)</span>
          </div>
          {stagedChecklist.map((label, index) => (
            <div key={index} className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5">
              <Circle size={18} className="shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 break-words text-sm text-foreground">{label}</span>
              <button type="button" aria-label={`Remover etapa ${index + 1}`}
                title="Remover etapa" disabled={!isEditable}
                onClick={() => setStagedChecklist(current => current.filter((_, position) => position !== index))}
                className="text-muted-foreground transition-colors hover:text-destructive disabled:opacity-40">
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          {isEditable && <div className="flex items-center gap-2">
            <input value={checklistTitle} className={INPUT} maxLength={250}
              placeholder="Adicionar etapa ao checklist"
              onChange={event => setChecklistTitle(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addStagedChecklist(); } }} />
            <BtnPrimary disabled={!checklistTitle.trim() || stagedChecklist.length >= 50}
              onClick={addStagedChecklist} aria-label="Adicionar etapa"><Plus size={17} /></BtnPrimary>
          </div>}
          {!stagedChecklist.length && <p className="py-3 text-center text-xs text-muted-foreground">
            Adicione etapas agora; elas serão salvas junto com a atividade.
          </p>}
        </div>
      ) : <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold">Etapas da atividade</span>
          <span className="text-xs text-muted-foreground">{done} de {counts.length} concluídas</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-emerald-500 transition-all duration-300"
            style={{ width: (counts.length ? (done / counts.length) * 100 : 0) + "%" }} />
        </div>
        {details.isPending && <InlineLoading text="Carregando etapas..." />}
        {counts.map(check => <div key={check.id} className="flex items-center gap-3 rounded-xl border border-border px-3 py-2.5">
          <button type="button" disabled={!isPerformable || detailBusy} aria-label={check.done ? "Reabrir etapa" : "Concluir etapa"}
            onClick={() => void mutateChecklist(() => updateWorkChecklistItem(organizationId, check.id, !check.done))}
            className="text-primary">{check.done ? <CheckCircle2 size={20} className="text-emerald-500" /> : <Circle size={20} />}</button>
          <span className={cn("min-w-0 flex-1 text-sm", check.done && "text-muted-foreground line-through")}>{check.label}</span>
          {isEditable && <button type="button" disabled={detailBusy} aria-label="Excluir etapa" title="Excluir etapa"
            className="text-muted-foreground hover:text-destructive"
            onClick={() => void mutateChecklist(() => removeWorkChecklistItem(organizationId, check.id))}><Trash2 size={15} /></button>}
        </div>)}
        {isEditable && <div className="flex gap-2">
          <input value={checklistTitle} className={INPUT} placeholder="Adicionar etapa ao checklist"
            onChange={event => setChecklistTitle(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addChecklist(); } }} />
          <BtnPrimary disabled={detailBusy || !checklistTitle.trim()} onClick={addChecklist} aria-label="Adicionar etapa"><Plus size={17} /></BtnPrimary>
        </div>}
        {!counts.length && !details.isPending && <p className="py-4 text-center text-sm text-muted-foreground">Divida o trabalho em pequenas etapas acompanháveis.</p>}
      </div>)}
      {section === "history" && <div className="space-y-3">
        <p className="text-sm font-bold">Linha do tempo</p>
        {details.isPending && <InlineLoading text="Carregando histórico..." />}
        {details.isError && <p role="alert" className="text-sm text-destructive">Não foi possível carregar o histórico da atividade.</p>}
        {details.data?.activity.map(activity => {
          const changes = Array.isArray(activity.changes) ? activity.changes : [];
          const actor = activity.actor_name_snapshot
            || employees.find(employee => employee.profile_id === activity.actor_user_id)?.full_name
            || (activity.actor_user_id ? "Usuário não identificado" : "Sistema");
          const isChecklist = activity.action.startsWith("checklist_");
          const legacyDetail = changes.length === 0 && !isChecklist ? legacyActivityDetail(activity.action) : null;
          return <div className="flex gap-3" key={activity.id}>
            <div className="flex flex-col items-center">
              <span className="mt-1 h-2.5 w-2.5 rounded-full bg-primary" />
              <span className="min-h-8 w-px flex-1 bg-border" />
            </div>
            <div className="min-w-0 flex-1 pb-4">
              <p className="text-sm font-bold text-foreground">{activityTitle(activity.action)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Por <span className="font-semibold text-foreground">{actor}</span>
                {" · "}{new Date(activity.created_at).toLocaleString("pt-BR")}
              </p>
              {changes.length > 0 && <div className="mt-2 space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                {changes.map((change, index) => <div key={change.field + "-" + index} className="min-w-0 text-xs">
                  <p className="font-bold text-foreground">{HISTORY_FIELD_LABELS[change.field] || change.field}</p>
                  <div className="mt-1 flex min-w-0 flex-wrap items-start gap-x-2 gap-y-0.5 leading-5">
                    <span className="min-w-0 break-words text-muted-foreground">
                      <span className="font-medium">De:</span> {historyValue(change.field, change.old)}
                    </span>
                    <span className="text-primary" aria-hidden="true">→</span>
                    <span className="min-w-0 break-words text-foreground">
                      <span className="font-medium">Para:</span> {historyValue(change.field, change.new)}
                    </span>
                  </div>
                </div>)}
              </div>}
              {activity.note && (isChecklist || changes.length === 0) &&
                <p className="mt-1 text-xs text-muted-foreground">
                  {OUTCOME.find(outcome => outcome.value === activity.note)?.label || activity.note}
                </p>}
              {legacyDetail && <p className="mt-1 text-xs text-muted-foreground">{legacyDetail}</p>}
              {activity.action === "updated" && changes.length === 0 &&
                <p className="mt-1 text-xs text-muted-foreground">
                  Os campos alterados não eram registrados quando esta atualização foi feita.
                </p>}
            </div>
          </div>;
        })}
        {!details.isPending && !details.data?.activity.length && <p className="text-sm text-muted-foreground">Nenhum registro encontrado.</p>}
      </div>}
    </div>
  </AdminDialog>
    {quickCustomerOpen && canCreateCustomer && <QuickCustomerModal
      onClose={() => setQuickCustomerOpen(false)}
      description="Cadastre o cliente e vincule-o à atividade."
      initialValues={customerDocumentDigits.length === 11
        ? { customerType: "PF", document: customerDocumentDigits }
        : customerDocumentDigits.length === 14
          ? { customerType: "PJ", cnpj: customerDocumentDigits }
          : {}}
      onSaved={customer => {
        set("customer_id", customer.id);
        set("service_order_id", null);
        setCustomerInfo(customer as WorkCustomer);
        setCustomerResults([]);
        setCustomerSearch("");
        setQuickCustomerOpen(false);
      }}
    />}
  </>;
}