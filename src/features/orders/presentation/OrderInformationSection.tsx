import { flowEnabled, isFlowSituation } from "@/features/service-types/domain/situation-flow.mjs";
import { CalendarDays, CalendarClock } from "lucide-react";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { RuleSet } from "../domain/order-rules";
import { FInput, FSelect, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { AdminSegmentedControl, Section } from "@/shared/ui/admin/AdminLayout";
import { EmployeeMultiSelect } from "./OrderFormControls";
import { OrderServiceScheduleDraftDialog, type ServiceScheduleDraft } from "./OrderServiceScheduleDraftDialog";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { useAuth } from "@/lib/auth";
import { capitalizeSentenceStarts } from "../domain/capitalize-sentence-starts";

function localOrderTimeToIso(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return "";
  const date = new Date(value + ":00-03:00");
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function isoToLocalOrderTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (part: string) => parts.find(item => item.type === part)?.value || "";
  return get("year") + "-" + get("month") + "-" + get("day")
    + "T" + get("hour") + ":" + get("minute");
}

export function OrderInformationSection({
  isDisposal = false,
  intakeMode = false,
  equipmentLocked = false,
  form,
  editingOrder,
  rules,
  serviceTypes,
  serviceTypeSituations,
  employees,
  employeesLoading = false,
  selectedTechnicianIds,
  selectedSellerIds,
  canAssign,
  situations,
  needsScheduling,
  hasAccessories,
  setHasAccessories,
  onFieldChange,
  onTechniciansChange,
  onSellersChange,
  getSituations,
  getSla,
  invoiceField = null,
}: {
  isDisposal?: boolean;
  intakeMode?: boolean;
  equipmentLocked?: boolean;
  form: any;
  editingOrder: any;
  rules: RuleSet;
  serviceTypes: any[];
  serviceTypeSituations: any[];
  employees: any[];
  employeesLoading?: boolean;
  selectedTechnicianIds: string[];
  selectedSellerIds: string[];
  canAssign: boolean;
  situations: any[];
  needsScheduling: boolean;
  hasAccessories: boolean;
  setHasAccessories: Dispatch<SetStateAction<boolean>>;
  onFieldChange: (field: string, value: any) => void;
  onTechniciansChange: Dispatch<SetStateAction<string[]>>;
  onSellersChange: Dispatch<SetStateAction<string[]>>;
  getSituations: (
    serviceTypeId: string,
    situationId?: string,
    situation?: any,
  ) => any[];
  getSla: (
    serviceTypeId?: string,
    situationId?: string,
  ) => { hours: number; isDefault: boolean } | null;
  /** Campo "Chave de acesso" (nota fiscal em garantia), exibido junto ao tipo de atendimento. */
  invoiceField?: ReactNode;
}) {
  const editingOS = editingOrder;
  const { activeOrganizationId } = useAuth();
  const flowSettings = useCompanySettingsQuery(activeOrganizationId);
  const currentServiceType=serviceTypes.find(type=>type.id===form.service_type_id);
  const autoInitial = !editingOS && !isDisposal && flowEnabled(currentServiceType,flowSettings.data?.automatic_order_situations);
  const disposalPartners = useQuery({
    queryKey: ["registrations", "disposal-partners", activeOrganizationId || "none"],
    enabled: isDisposal && Boolean(activeOrganizationId),
    staleTime: 120_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("entities")
        .select("id,name,roles:entity_roles!inner(role,is_active)")
        .eq("organization_id", activeOrganizationId!)
        .eq("is_active", true)
        .eq("roles.role", "partner")
        .eq("roles.is_active", true)
        .order("name");
      if (error) throw error;
      return (data || []).map((row: any) => ({ id: String(row.id), name: String(row.name || "") }));
    },
  });
  const upF = onFieldChange;
  const showExternalOrder = rules.fields.external_os_number?.mode !== "hidden" || Boolean(editingOS && form.external_os_number);
  const showAccessories = !equipmentLocked && (rules.fields.accessories?.mode !== "hidden" || Boolean(editingOS && form.accessories));
  const accessoriesPending = !isDisposal && !form.equipment_received_at && form.equipment_provisional_fields?.includes("accessories") && !form.accessories;
  const setSelectedTechnicianIds = onTechniciansChange;
  const setSelectedSellerIds = onSellersChange;
  const getSituationsForType = getSituations;
  const getSlaForOrder = getSla;
  const hasPermission = (permission: string) =>
    permission === "orders.assign" && canAssign;
  return (
<Section title="Informações da OS">
              <div className="grid sm:grid-cols-2 gap-4">
                <FSelect label="Tipo de atendimento" required={!editingOS} value={form.service_type_id} onChange={(e: any) => { const serviceTypeId = e.target.value; upF("service_type_id", serviceTypeId); const selectedType=serviceTypes.find(type=>type.id===serviceTypeId); upF("disposal_partner_id",selectedType?.is_disposal===true ? selectedType.default_partner_id || "" : ""); const links = serviceTypeSituations.filter(link => link.service_type_id === serviceTypeId); if (form.situation_id && links.length > 0 && !links.some(link => link.situation_id === form.situation_id)) upF("situation_id", ""); }} options={[{ value: "", label: "Selecionar tipo..." }, ...serviceTypes.filter(type=>!equipmentLocked || !type.is_disposal).map(type => ({ value: type.id, label: type.title }))]} />
                {invoiceField}
                {!autoInitial && <div><FSelect label="Situação" required value={form.situation_id} onChange={(e: any) => upF("situation_id", e.target.value)} options={[{ value: "", label: "Selecionar situação..." }, ...getSituationsForType(form.service_type_id, editingOS?.situation_id, editingOS?.situation).filter(s=>!editingOS?.order_intake_mode || !isFlowSituation(currentServiceType,s,flowSettings.data?.automatic_order_situations) || s.id===editingOS.situation_id).map(s => ({ value: s.id, label: s.name }))]} />{editingOS && (() => { const sla = getSlaForOrder(form.service_type_id, form.situation_id); return !isDisposal && sla ? <p className="mt-1 text-xs font-semibold text-[#5a6a82]">SLA desta situação: {sla.hours} horas ({sla.isDefault ? "padrão" : "personalizado"})</p> : null; })()}</div>}
                {isDisposal && <div className="sm:col-span-2">
                  <FSelect label="Instituição destinada ao descarte" loading={disposalPartners.isFetching} value={form.disposal_partner_id || ""}
                    onChange={(event: any) => upF("disposal_partner_id", event.target.value)}
                    options={[{ value: "", label: "Selecionar parceiro..." }, ...(disposalPartners.data || []).map(partner => ({ value: partner.id, label: partner.name }))]} />
                  {disposalPartners.isError && <p className="mt-1 text-xs text-destructive">Não foi possível consultar os parceiros cadastrados.</p>}
                </div>}
                {!isDisposal && <>
                {!editingOS && !needsScheduling && <EmployeeMultiSelect label="Técnicos" employees={employees} loading={employeesLoading} selectedIds={selectedTechnicianIds} onChange={setSelectedTechnicianIds} disabled={!hasPermission("orders.assign")} placeholder="Selecionar técnicos" clearLabel="Limpar Técnicos" />}
                <EmployeeMultiSelect label="Vendedores" employees={employees} loading={employeesLoading} selectedIds={selectedSellerIds} onChange={setSelectedSellerIds} disabled={!hasPermission("orders.assign")} placeholder="Selecionar vendedores" clearLabel="Limpar Vendedores" />
                <FSelect label="Prioridade" value={editingOS?.return_root_id ? "urgente" : form.priority} disabled={Boolean(editingOS?.return_root_id)} onChange={(e: any) => upF("priority", e.target.value)} options={[{ value: "baixa", label: "Baixa" }, { value: "normal", label: "Normal" }, { value: "alta", label: "Alta" }, { value: "urgente", label: "Urgente" }]} />
                {(showExternalOrder || showAccessories) && <div className="col-span-full grid min-w-0 items-start gap-4 sm:grid-cols-2">
                  {showExternalOrder&&<FInput label="OS Externa" type="text" value={form.external_os_number} onChange={(e: any) => upF("external_os_number", e.target.value)} placeholder="Digite o número da OS externa" required={!editingOS&&rules.fields.external_os_number?.mode==="required"&&rules.fields.external_os_number?.stage==="create"}/>}
                  {showAccessories&&<div className="min-w-0 space-y-4">
                    <div>
                      <label className="block text-[11px] font-bold text-[#5a6a82] uppercase tracking-wider mb-1.5">Possui acessórios?</label>
                      <AdminSegmentedControl
                        value={accessoriesPending ? "pending" : hasAccessories ? "yes" : "no"}
                        onChange={value => { const nextHasAccessories = value === "yes"; setHasAccessories(nextHasAccessories); if (!nextHasAccessories) upF("accessories", form.equipment_provisional_fields?.includes("accessories") ? "Sem acessórios" : ""); }}
                        options={[{ value: "yes", label: "Sim" }, { value: "no", label: "Não" }]}
                        className="w-fit grid-cols-2"
                      />
                    </div>
                    {accessoriesPending && !hasAccessories && <p className="text-xs font-semibold text-[var(--admin-warning-text,#92400e)] dark:text-amber-400">Não informado. Selecione Sim ou Não quando receber o aparelho.</p>}
                    {hasAccessories && (
                      <FInput
                        label="Acessórios"
                        type="text"
                        required
                        value={form.accessories}
                        onChange={(e: any) => upF("accessories", e.target.value)}
                        placeholder="Descreva os acessórios"
                      />
                    )}
                  </div>}
                </div>}
                </>}
              </div>
              {!isDisposal && <div className="mt-4 space-y-4">
                {(rules.fields.customer_notes?.mode!=="hidden"||Boolean(editingOS&&form.customer_notes))&&<FTextarea label="Descrição do problema" required={!editingOS&&rules.fields.customer_notes?.mode==="required"&&rules.fields.customer_notes?.stage==="create"} autoCapitalize="sentences" value={form.customer_notes} onChange={(e: any) => upF("customer_notes", capitalizeSentenceStarts(e.target.value))} rows={4} />}
                {(rules.fields.internal_notes?.mode!=="hidden"||Boolean(editingOS&&form.internal_notes))&&<FTextarea label="Observações internas" value={form.internal_notes} onChange={(e: any) => upF("internal_notes", e.target.value)} rows={3} />}
              </div>}
            </Section>
  );
}


export function OrderOnsiteScheduleSection({form,editingOrder,employees,employeesLoading,selectedTechnicianIds,canAssign,needsScheduling,setNeedsScheduling,onFieldChange,onTechniciansChange}:{form:any;editingOrder:any;employees:any[];employeesLoading:boolean;selectedTechnicianIds:string[];canAssign:boolean;needsScheduling:boolean;setNeedsScheduling:Dispatch<SetStateAction<boolean>>;onFieldChange:(field:string,value:any)=>void;onTechniciansChange:Dispatch<SetStateAction<string[]>>;}) {
  const {activeOrganizationId}=useAuth();
  const editingOS=editingOrder;
  const upF=onFieldChange;
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const scheduleStart = String(form.scheduled_at || "");
  const scheduleEnd = String(form.scheduled_end_at || "");
  const validSchedule = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(scheduleStart)
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(scheduleEnd)
    && scheduleEnd > scheduleStart
    && scheduleStart.slice(0, 10) === scheduleEnd.slice(0, 10);
  const draftStart = validSchedule ? localOrderTimeToIso(scheduleStart) : "";
  const draftEnd = validSchedule ? localOrderTimeToIso(scheduleEnd) : "";
  const existingSchedule: ServiceScheduleDraft | null = draftStart && draftEnd
    ? { startAt: draftStart, endAt: draftEnd, technicianIds: selectedTechnicianIds }
    : null;
  const closeSchedule = () => {
    setScheduleDialogOpen(false);
    // Cancelar a primeira seleção não deve deixar o formulário exigindo um horário inexistente.
    if (!validSchedule) setNeedsScheduling(false);
  };
  const confirmSchedule = (selection: ServiceScheduleDraft) => {
    onTechniciansChange(selection.technicianIds);
    onFieldChange("scheduled_at", isoToLocalOrderTime(selection.startAt));
    onFieldChange("scheduled_end_at", isoToLocalOrderTime(selection.endAt));
    setNeedsScheduling(true);
    setScheduleDialogOpen(false);
  };
  if (form.order_type !== "external" || (form.order_intake_mode || (editingOrder ? "onsite" : "")) !== "onsite") return null;
  return <div className="grid min-w-0 items-center gap-3 border-t border-border pt-4 sm:grid-cols-[max-content_minmax(0,1fr)]">
                  <div>
                    <div className="mb-1.5 flex items-center gap-1"><span className="text-[11px] font-bold text-[#5a6a82] uppercase tracking-wider">Necessita agendamento?</span><CrmHelp label="Necessita agendamento?">Reserve a data e o horário do atendimento e escolha os técnicos disponíveis. A programação de coleta é independente.</CrmHelp></div>
                    <AdminSegmentedControl
                      value={needsScheduling ? "yes" : "no"}
                      onChange={value => {
                        const scheduling = value === "yes";
                        setNeedsScheduling(scheduling);
                        if (scheduling) {
                          if (canAssign) setScheduleDialogOpen(true);
                        } else {
                          setScheduleDialogOpen(false);
                          upF("scheduled_at", "");
                          upF("scheduled_end_at", "");
                        }
                      }}
                      options={[{ value: "yes", label: "Sim" }, { value: "no", label: "Não" }]}
                      className="w-fit grid-cols-2"
                    />
                  </div>
                  {needsScheduling && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 px-3 py-3">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                      {validSchedule
                        ? <>
                            <p className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-foreground">
                              <CalendarDays size={15} className="text-muted-foreground"/>{scheduleStart.slice(8, 10)}/{scheduleStart.slice(5, 7)}/{scheduleStart.slice(0, 4)} · {scheduleStart.slice(11, 16)} às {scheduleEnd.slice(11, 16)}
                            </p>
                            <p className="min-w-0 break-words text-xs text-muted-foreground">
                              {selectedTechnicianIds.length} técnico{selectedTechnicianIds.length === 1 ? "" : "s"} · {selectedTechnicianIds.map(id => employees.find(person => person.id === id)?.full_name || "Técnico").join(", ")}
                            </p>
                          </>
                        : <>
                            <p className="text-sm font-semibold text-foreground">Horário ainda não escolhido</p>
                            <p className="mt-1 text-xs text-muted-foreground">Selecione uma data e os técnicos disponíveis.</p>
                          </>}
                    </div>
                    <button type="button"
                      disabled={!canAssign || employeesLoading}
                      onClick={() => setScheduleDialogOpen(true)}
                      className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-xs font-bold text-foreground transition-colors hover:bg-muted disabled:opacity-50">
                      <CalendarClock size={16}/>{validSchedule ? "Reagendar" : "Escolher horário"}
                    </button>
                  </div>}
                  <OrderServiceScheduleDraftDialog
                    open={scheduleDialogOpen && needsScheduling && canAssign}
                    organizationId={activeOrganizationId || ""}
                    orderId={editingOS?.id || ""}
                    title={editingOS ? "OS #" + (editingOS.os_number || "") : "Nova ordem de serviço"}
                    dialogTitle={validSchedule ? "Reagendar OS" : "Agendar OS"}
                    technicians={employees.filter(person => person.is_active !== false).map(person => ({ id: person.id, name: String(person.full_name || "Técnico") }))}
                    loadingTechnicians={employeesLoading}
                    initial={existingSchedule}
                    lockedTechnicianIds={editingOS ? selectedTechnicianIds : undefined}
                    onConfirm={confirmSchedule}
                    onClose={closeSchedule}
                  />
                </div>;
}
