import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { formatDateTime } from "@/shared/domain/formatters";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ClipboardList, ContactRound, Cpu, Link2, LoaderCircle, Plus, UserRound } from "lucide-react";
import { getOrderStatusBadgeClass } from "@/features/orders/domain/order-status-palette";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { formatCrmDocument, formatCrmFullAddress, orderedCrmAddresses } from "../domain/crm-contact-format";
import { formatWhatsAppPhone } from "./WhatsAppInboxVisuals";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";

type CrmAddress = {
  id: string;
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  zip_code: string | null;
  reference: string | null;
  is_default: boolean | null;
};
type CrmCustomer = {
  id: string;
  name: string;
  customer_type?: string | null;
  gender?: string | null;
  document?: string | null;
  cnpj?: string | null;
  legal_name?: string | null;
  trade_name?: string | null;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  state_registration?: string | null;
  municipal_registration?: string | null;
  addresses?: CrmAddress[];
};
type CrmEquipment = {
  id: string;
  equipment_type_name: string | null;
  equipment_brand_name: string | null;
  equipment_model_name: string | null;
  serial_number: string | null;
  technical_values?: Array<{
    technical_field_id?: string;
    label_snapshot?: string | null;
    field_key_snapshot?: string | null;
    value_text?: string | null;
    value_number?: number | null;
  }> | null;
  created_at?: string | null;
  updated_at?: string | null;
};
type CrmOrder = {
  id: string;
  os_number: string;
  created_at: string;
  completed_at: string | null;
  cancelled_at?: string | null;
  return_root_id?: string | null;
  model: string | null;
  customer_equipment?: {
    equipment_type_name: string | null;
    equipment_brand_name: string | null;
    equipment_model_name: string | null;
  } | null;
  equipment_type?: { name: string } | null;
  equipment_brand?: { name: string } | null;
  equipment_model?: { name: string } | null;
  order_status?: { name: string; color?: string | null } | null;
  situation?: { name: string; color?: string | null } | null;
};
export type CrmConversationContext = {
  customer: CrmCustomer | null;
  equipments: CrmEquipment[];
  orders: CrmOrder[];
  ambiguous?: boolean;
  linkedViaOrder?: boolean;
  linkedOrders?: Array<{id:string;os_number:string}>;
  error?: boolean;
};
type Panel = "registration" | "equipments" | "orders";

function dateLabel(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : formatDateTime(date);
}

function LineField({ label, value }: { label: string; value?: string | number | null }) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  return <div className="min-w-0 break-words text-xs leading-5 text-foreground">
    <span className="font-semibold text-foreground">{label}:</span>{" "}
    <span>{value}</span>
  </div>;
}

function ColumnField({ label, value, extra }: { label: string; value?: string | number | null; extra?: React.ReactNode }) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  return <div className="min-w-0">
    <div className="mb-0.5 text-[10px] font-semibold text-muted-foreground">{label}</div>
    <div className="break-words text-xs leading-5 text-foreground">{value}</div>{extra}
  </div>;
}

/** Mostra o equipamento efetivamente vinculado à OS, com fallback para os dados históricos da OS. */
function orderEquipmentLabel(order: CrmOrder) {
  const equipment = order.customer_equipment;
  const type = equipment?.equipment_type_name || order.equipment_type?.name || "";
  const brand = equipment?.equipment_brand_name || order.equipment_brand?.name || "";
  const model = equipment?.equipment_model_name || order.equipment_model?.name || order.model || "";
  return [brand, model].filter(Boolean).join(" · ") || type || "Equipamento não informado";
}

function orderLifecycleStatus(order: CrmOrder) {
  if (order.cancelled_at) return "Cancelada";
  if (order.completed_at) return "Fechada";
  return order.order_status?.name || "Não informado";
}

function technicalValue(value: NonNullable<CrmEquipment["technical_values"]>[number]) {
  if (value.value_text !== null && value.value_text !== undefined && value.value_text !== "") return value.value_text;
  return value.value_number === null || value.value_number === undefined ? "—" : String(value.value_number);
}

const panelLabels: Record<Panel, string> = {
  registration: "Dados de cadastro",
  equipments: "Equipamentos",
  orders: "OS recentes",
};

export function UnionWhatsAppCrmMenu({
  context, open, onToggle, onRetry, organizationId, canViewOrders, onOpenCustomer, onNewOrder, newOrderLoading, newOrderDisabled, onNewContact, newContactLoading, onIntake,
}: {
  context?: CrmConversationContext;
  open: boolean;
  onToggle: () => void;
  onRetry: () => void;
  organizationId: string;
  canViewOrders: boolean;
  onOpenCustomer?: (id: string) => void;
  onNewOrder?: () => void;
  newOrderLoading?: boolean;
  newOrderDisabled?: boolean;
  onNewContact?: () => void;
  newContactLoading?: boolean;
  onIntake?: () => void;
}) {
  const [activePanel, setActivePanel] = useState<Panel | null>(null);
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string | null>(null);
  const selectedEquipment = activePanel === "equipments" && selectedEquipmentId
    ? context?.equipments.find(equipment => equipment.id === selectedEquipmentId)
    : null;
  const openPanel = (panel: Panel) => {
    setSelectedEquipmentId(null);
    setActivePanel(panel);
  };
  const back = () => {
    if (selectedEquipmentId) setSelectedEquipmentId(null);
    else setActivePanel(null);
  };
  const menuRef = useRef<HTMLDivElement>(null);
  const regionId = useId();
  const customer = context?.customer;

  useEffect(() => {
    if (!open) {
      setActivePanel(null);
      setSelectedEquipmentId(null);
      return;
    }
    const handlePointer = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) onToggle();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onToggle();
      }
    };
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open, onToggle]);

  const mainRow = "flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

  return <section aria-label="Dados do cliente no CRM" className="attendance-crm-section relative z-40 shrink-0 border-b border-border bg-muted/20 px-3 py-2">
    <div ref={menuRef} className="relative">
      <div className="attendance-crm-toolbar flex min-w-0 flex-wrap items-center gap-2">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={regionId}
        aria-haspopup="dialog"
        className="attendance-crm-trigger inline-flex min-w-0 max-w-full items-center gap-2 text-left text-xs font-semibold text-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <ContactRound size={15} className="shrink-0 text-foreground"/>
        <span className="shrink-0">Dados do CRM</span>
        <span className="min-w-0 truncate font-normal text-muted-foreground">
          {customer?.name || (context?.linkedOrders?.length ? "Contato vinculado por OS" : context ? "Sem vínculo confirmado" : "Clique para consultar")}
        </span>
        {Boolean(context?.linkedOrders?.length)&&<span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">Vinculado por OS</span>}
        {open ? <ChevronUp size={15} className="shrink-0 text-foreground"/> : <ChevronDown size={15} className="shrink-0 text-foreground"/>}
      </button>
      {onNewOrder && <AdminButton variant="tertiary" size="sm"
        onClick={event=>{event.stopPropagation();onNewOrder();}}
        disabled={Boolean(newOrderLoading || newOrderDisabled)} title="Criar uma OS para este atendimento"
        aria-label="Nova OS pelo atendimento"
        className="!h-7 !shrink-0 !rounded-md !px-2.5">
        {newOrderLoading ? <LoaderCircle size={14} className="animate-spin"/> : <Plus size={14}/>}
        Nova OS
      </AdminButton>}
      {onIntake && <AdminButton variant="tertiary" size="sm" onClick={event=>{event.stopPropagation();onIntake();}} title="Gerar link de Pré-OS e consultar solicitações" className="!h-7 !shrink-0 !rounded-md !px-2.5"><Link2 size={14}/> Pré-OS</AdminButton>}
      {onNewContact && <AdminButton variant="tertiary" size="sm" onClick={event=>{event.stopPropagation();onNewContact();}}
        disabled={newContactLoading} title="Adicionar um número ao cadastro do cliente" className="!h-7 !shrink-0 !rounded-md !px-2.5">
        {newContactLoading ? <LoaderCircle size={14} className="animate-spin"/> : <Plus size={14}/>} Novo contato
      </AdminButton>}
      </div>

      {open && <div id={regionId} role="dialog" aria-label="Consultar dados do CRM"
        className="attendance-crm-panel absolute left-0 top-[calc(100%+9px)] z-50 flex max-h-[min(62vh,470px)] w-full max-w-[860px] flex-col overflow-hidden rounded-xl border border-border bg-card p-3 text-foreground shadow-xl">
        <div className="mb-2 flex shrink-0 items-center gap-2 border-b border-border pb-2">
          {activePanel ? <button type="button" onClick={back}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-muted"
            aria-label={selectedEquipmentId ? "Voltar aos equipamentos" : "Voltar às opções do CRM"}
            title={selectedEquipmentId ? "Voltar aos equipamentos" : "Voltar às opções do CRM"}>
            <ChevronLeft size={18}/>
          </button> : null}
          <p className="min-w-0 flex-1 truncate text-sm font-bold">
            {selectedEquipment ? [selectedEquipment.equipment_brand_name, selectedEquipment.equipment_model_name].filter(Boolean).join(" · ") || "Detalhes do equipamento"
              : activePanel ? panelLabels[activePanel] : "Dados do CRM"}
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {!context ? <div role="status" aria-busy="true" className="flex min-h-32 items-center justify-center gap-2 px-3 py-5 text-xs text-muted-foreground">
            <LoaderCircle size={17} className="shrink-0 animate-spin text-primary" aria-hidden="true"/>
            <span>Consultando dados do cliente...</span>
          </div>
          : context.error ? <div role="status" className="px-3 py-4 text-xs text-muted-foreground">
              Não foi possível consultar os dados do CRM.
              <button type="button" onClick={onRetry} className="ml-2 font-semibold text-primary underline underline-offset-2">Tentar novamente</button>
            </div>
          : !customer ? <div className="space-y-2 px-3 py-4 text-xs text-muted-foreground">
              {Boolean(context.linkedOrders?.length)&&<div className="space-y-1">
                <p className="font-bold text-primary">WhatsApp vinculado a OS</p>
                {context.linkedOrders?.map(item=><a key={item.id} target="_blank"
                  rel="noopener noreferrer" className="block text-primary hover:underline"
                  href={"/admin/orders/"+encodeURIComponent(item.id)+"?org="+encodeURIComponent(organizationId)}>
                  OS {item.os_number}
                </a>)}
              </div>}
              {context.ambiguous ? "Mais de um cadastro possui este número. Verifique antes de vincular." : "Nenhum cliente do CRM encontrado para este número."}
            </div>
          : activePanel === null ? <div className="space-y-0.5">
              {Boolean(context.linkedOrders?.length)&&<div className="mb-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs">
                <p className="font-semibold text-primary">Vinculado por OS</p>
                <p className="text-muted-foreground">{context.linkedViaOrder
                  ?"Este número pertence a um contato vinculado à OS, não ao telefone do cadastro."
                  :"Há uma ou mais OS associadas a esta conversa."}</p>
                <div className="mt-1 flex flex-wrap gap-2">
                  {context.linkedOrders?.map(item=><a key={item.id} target="_blank"
                    rel="noopener noreferrer" className="font-semibold text-primary hover:underline"
                    href={"/admin/orders/"+encodeURIComponent(item.id)+"?org="+encodeURIComponent(organizationId)}>
                    OS {item.os_number}
                  </a>)}
                </div>
              </div>}
              <button type="button" className={mainRow} onClick={() => openPanel("registration")}>
                <UserRound size={17} className="shrink-0 text-foreground"/>
                <span className="min-w-0 flex-1">Dados de cadastro</span>
                <ChevronRight size={16} className="shrink-0 text-muted-foreground"/>
              </button>
              <button type="button" className={mainRow} onClick={() => openPanel("equipments")}>
                <Cpu size={17} className="shrink-0 text-foreground"/>
                <span className="min-w-0 flex-1">Equipamentos</span>
                <span className="text-[11px] font-normal text-muted-foreground">{context.equipments.length}</span>
                <ChevronRight size={16} className="shrink-0 text-muted-foreground"/>
              </button>
              {canViewOrders && <button type="button" className={mainRow} onClick={() => openPanel("orders")}>
                <ClipboardList size={17} className="shrink-0 text-foreground"/>
                <span className="min-w-0 flex-1">OS recentes</span>
                <span className="text-[11px] font-normal text-muted-foreground">{context.orders.length}</span>
                <ChevronRight size={16} className="shrink-0 text-muted-foreground"/>
              </button>}
            </div>
          : activePanel === "registration" ? <div className="space-y-3 px-1 py-1">
              <div className="grid grid-cols-1 gap-x-5 gap-y-3 attendance-crm-fields sm:grid-cols-2 md:grid-cols-4">
                <ColumnField label="Cliente" value={customer.name}/>
                <ColumnField label={customer.customer_type === "PJ" || customer.cnpj ? "CNPJ" : "CPF"}
                  value={formatCrmDocument(customer.cnpj || customer.document)}/>
                <ColumnField label="E-mail" value={customer.email || "Não informado"}/>
                <ColumnField label="Telefone" value={customer.phone ? formatWhatsAppPhone(customer.phone) : customer.whatsapp ? formatWhatsAppPhone(customer.whatsapp) : "Não informado"}
                  extra={!customer.phone || customer.whatsapp === customer.phone ? <WhatsAppValidatedMark customerRef={customer.id} whatsapp={customer.whatsapp} className="mt-0.5" organizationId={organizationId} /> : null}/>
                {customer.whatsapp && customer.whatsapp !== customer.phone && <ColumnField label="WhatsApp" value={formatWhatsAppPhone(customer.whatsapp)} extra={<WhatsAppValidatedMark customerRef={customer.id} whatsapp={customer.whatsapp} className="mt-0.5" organizationId={organizationId} />}/>}
                <ColumnField label="Nome fantasia" value={customer.trade_name}/>
                <ColumnField label="Razão social" value={customer.legal_name}/>
                <ColumnField label="Inscrição estadual" value={customer.state_registration}/>
                <ColumnField label="Inscrição municipal" value={customer.municipal_registration}/>
              </div>
              <div className="space-y-2 border-t border-border pt-2">
                {customer.addresses?.length ? orderedCrmAddresses(customer.addresses).map((address, index) =>
                  <ColumnField key={address.id} label={address.is_default ? "Endereço principal" : "Endereço " + (index + 1)} value={formatCrmFullAddress(address)}/>
                ) : <ColumnField label="Endereço" value="Nenhum endereço cadastrado."/>}
              </div>
              {onOpenCustomer && <button type="button" onClick={() => onOpenCustomer(customer.id)}
                className="text-xs font-normal text-primary underline underline-offset-2 hover:text-primary/80">
                Abrir cadastro completo
              </button>}
            </div>
          : activePanel === "equipments" ? <div className="px-1 py-1">
              {selectedEquipment ? <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-x-5 gap-y-3 attendance-crm-fields sm:grid-cols-2 md:grid-cols-4">
                    <ColumnField label="Tipo" value={selectedEquipment.equipment_type_name || "Não informado"}/>
                    <ColumnField label="Marca" value={selectedEquipment.equipment_brand_name || "Não informada"}/>
                    <ColumnField label="Modelo" value={selectedEquipment.equipment_model_name || "Não informado"}/>
                    <ColumnField label="Número de série" value={selectedEquipment.serial_number || "Não informado"}/>
                    {Array.isArray(selectedEquipment.technical_values) && selectedEquipment.technical_values.map((value, index) =>
                      <ColumnField key={value.technical_field_id || index}
                        label={value.label_snapshot || value.field_key_snapshot || "Campo técnico"}
                        value={technicalValue(value)}/>)}
                    <ColumnField label="Cadastrado em" value={dateLabel(selectedEquipment.created_at)}/>
                    <ColumnField label="Atualizado em" value={dateLabel(selectedEquipment.updated_at)}/>
                  </div>
                </div>
              : !context.equipments.length ? <p className="px-2 py-3 text-xs text-muted-foreground">Nenhum equipamento cadastrado.</p>
              : <div className="space-y-0.5">
                  {context.equipments.map(equipment => <button type="button" key={equipment.id}
                    onClick={() => setSelectedEquipmentId(equipment.id)}
                    className={mainRow} aria-label={"Ver detalhes do equipamento " + [equipment.equipment_brand_name, equipment.equipment_model_name].filter(Boolean).join(" ")}>
                    <Cpu size={16} className="shrink-0 text-foreground"/>
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {[equipment.equipment_brand_name, equipment.equipment_model_name].filter(Boolean).join(" · ") ||
                        equipment.equipment_type_name || "Equipamento sem modelo"}
                    </span>
                    {equipment.equipment_type_name && <span className="hidden max-w-44 shrink-0 truncate text-[11px] font-normal text-muted-foreground sm:inline">
                      {equipment.equipment_type_name}
                    </span>}
                    <ChevronRight size={16} className="shrink-0 text-muted-foreground"/>
                  </button>)}
                </div>}
              {context.equipments.length === 50 && !selectedEquipment && <p className="mt-2 px-3 text-[11px] text-muted-foreground">
                Exibindo até 50 equipamentos. Consulte o cadastro completo para visualizar os demais.
              </p>}
            </div>
          : <div className="divide-y divide-border px-1">
              {!context.orders.length ? <p className="px-2 py-3 text-xs text-muted-foreground">Nenhuma OS encontrada.</p>
              : context.orders.map(order => {
                  const status = orderLifecycleStatus(order);
                  const equipmentName = orderEquipmentLabel(order);
                  return <div key={order.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-xs first:pt-1">
                    <a target="_blank" rel="noopener noreferrer"
                      href={"/admin/orders/" + encodeURIComponent(order.id) + "?org=" + encodeURIComponent(organizationId)}
                      className="min-w-0 max-w-full font-semibold text-primary underline-offset-2 hover:underline"
                      title={`Abrir OS ${order.os_number} — ${equipmentName}`}>
                      OS {order.os_number} <span className="font-normal text-muted-foreground">— {equipmentName}</span>
                    </a>
                    {order.return_root_id && <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${STATUS_TONE_CLASSES.waiting.badge}`}>Retorno</span>}
                    <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${getOrderStatusBadgeClass(status)}`}>{status}</span>
                    <LineField label="Situação" value={order.situation?.name || "Não definida"}/>
                    <LineField label="Abertura" value={dateLabel(order.created_at) || "Não informada"}/>
                  </div>;
                })}
            </div>}
        </div>
      </div>}
    </div>
  </section>;
}
