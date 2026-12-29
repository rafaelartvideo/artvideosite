import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { CustomerRecordings } from "@/features/customers/presentation/CustomerRecordings";
import { CalendarClock, Link2, MapPin, Phone } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { readRegistrationPhoto, listCustomerPhotoUrls } from "../infrastructure/registration-photo.repository";
import { WhatsAppContactAction } from "@/features/whatsapp-channels/presentation/WhatsAppContactAction";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { CustomerAccessInviteSection } from "@/features/customers/presentation/CustomerAccessInviteSection";
import { RegistrationRequestsSection } from "./RegistrationRequestsSection";
import { CustomerJourney } from "@/features/customers/presentation/CustomerJourney";
import { CustomerCommercialSummary } from "@/features/customers/presentation/CustomerCommercialSummary";
import { CustomerRelationshipSection } from "@/features/customers/presentation/CustomerRelationshipSection";
import { CustomerRegistrationActions, CustomerRegistrationAvatar } from "@/features/customers/presentation/CustomerRegistrationCard";
import { registrationAddressPayload, registrationAddressesFromRecord } from "../domain/registration-form";
import { syncRegistrationAddresses } from "../infrastructure/registrations.repository";
import { normalizeSharedMapUrl } from "@/lib/address";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { getAddressMapUrl } from "@/lib/address";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminPage, AdminStickyToolbar, BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { formatCnpj, formatCpf, formatDateOnly, formatDateTime, formatPhone } from "@/shared/domain/formatters";
import { usernameFromAuthEmail } from "@/features/auth/domain/username";
import { activeRegistrationRoles } from "../domain/registration-form";
import type { Registration, RegistrationRole, SupplierInventoryItem } from "../infrastructure/registrations.repository";
import type { EmployeeAccessFormState } from "@/features/access/presentation/UserAccessSection";
import { SupplierItemsTable } from "./SupplierItemsTable";
import { RegistrationDetailsToolbar } from "./RegistrationDetailsToolbar";
import { TeamDailyNotesButton } from "@/features/whatsapp-channels/presentation/AttendanceDailyNotes";
import { EmployeeAgendaSection } from "./EmployeeAgendaDialog";
import { RegistrationLoginHistory } from "./RegistrationLoginHistory";
import { PbxConnectionHistory } from "@/features/telephony/presentation/PbxConnectionHistory";

const roleLabels: Record<RegistrationRole, string> = { customer: "Cliente", employee: "Funcionário", supplier: "Fornecedor", partner: "Parceiro" };

function detailValue(label: string, value: string, extra?: React.ReactNode) {
  return <div key={label} className="min-w-0">
    <div className="text-[10px] font-black uppercase tracking-wider text-[#8a98aa]">{label}</div>
    <div className="mt-1 break-words text-sm font-bold text-[#0d1b2e]">{value || "—"}{extra}</div>
  </div>;
}

function formatZipCode(value?: string | null) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 8);
  return digits.length === 8 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : value || "";
}

function formatBrazilianAddress(address: NonNullable<Registration["addresses"]>[number]) {
  const streetNumber = [address.street, address.number].filter(Boolean).join(", ");
  const complement = address.complement ? `, ${address.complement}` : "";
  const neighborhood = address.neighborhood ? ` - ${address.neighborhood}` : "";
  const cityState = [address.city, address.state].filter(Boolean).join(" - ");
  const locality = cityState ? `${streetNumber || complement || neighborhood ? ", " : ""}${cityState}` : "";
  const zipCode = address.zip_code ? `${streetNumber || complement || neighborhood || locality ? ", " : ""}CEP ${formatZipCode(address.zip_code)}` : "";
  return `${streetNumber}${complement}${neighborhood}${locality}${zipCode}`.trim() || "Endereço sem dados informados";
}

type RegistrationDetailsProps = {
  selected: Registration;
  preview?: boolean;
  supplierItems: SupplierInventoryItem[];
  accessForm: EmployeeAccessFormState;
  accessExisting: boolean;
  accessLoading: boolean;
  permissionUserId: string | null;
  canViewAccess: boolean;
  canViewPermissionOverrides: boolean;
  canEdit: boolean;
  onClose: () => void;
  onEdit: () => void;
  onOpenContacts: () => void;
  onOpenRecords: () => void;
  onOpenOrder?: (id: string, customerId?: string) => void;
  onAddressLinked?: () => void;
  onOpenPermissions: () => void;
  onOpenAccessHours?: () => void;
};

export function RegistrationDetails({ selected, preview = false, supplierItems, accessForm, accessExisting, accessLoading, permissionUserId, canViewAccess, canViewPermissionOverrides, canEdit, onClose, onEdit, onOpenContacts, onOpenRecords, onOpenOrder, onAddressLinked, onOpenPermissions, onOpenAccessHours }: RegistrationDetailsProps) {
  const { activeOrganizationId, activeOrganization, hasPermission, user } = useAuth();
  const platformUsersOnly = activeOrganization?.is_platform_operator === true;
  const roles = activeRegistrationRoles(selected);
  const isCustomer=roles.includes("customer")&&!platformUsersOnly;
  const photo=useQuery({queryKey:["registration-photo",selected.organization_id,selected.id,user?.id,isCustomer],queryFn:async()=>isCustomer?(await listCustomerPhotoUrls(selected.organization_id,[selected.id]))[selected.id]||null:readRegistrationPhoto(selected.organization_id,selected.id),enabled:!preview&&activeOrganizationId===selected.organization_id&&!!user?.id,staleTime:10*60_000,retry:false});
  const employeeRecord = selected.legacy_employee;
  const accessActive = employeeRecord?.is_active !== false && accessForm.enabled !== false;
  const accessUsername = accessForm.username || usernameFromAuthEmail(accessForm.email) || "—";
  const activeAddresses = (selected.addresses || []).filter(address => address.is_active !== false).sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
  const canManageContacts = hasPermission("registrations.contacts.manage");
  const canViewContacts = hasPermission("registrations.contacts.view") || canManageContacts;
  const canCreateRecords = hasPermission("registrations.records.create");
  const canViewRecords = hasPermission("registrations.records.view") || canCreateRecords;
  const canOpenPermissions = roles.includes("employee") && Boolean(permissionUserId) && canViewPermissionOverrides;
  const [addressLinkId,setAddressLinkId]=useState<string|null>(null);
  const [addressLinkText,setAddressLinkText]=useState("");
  const [savingAddressLink,setSavingAddressLink]=useState(false);
  const canManageAddress=hasPermission("customers.addresses.edit");
  const whatsapp=selected.whatsapp || selected.phone;
  const digits=String(selected.phone || selected.whatsapp || "").replace(/\D/g,"");
  const dialPhone=(digits.length===10||digits.length===11)?"55"+digits:digits;
  const whatsappAction=whatsapp ? <div className="flex items-center gap-2">
    <WhatsAppContactAction phone={whatsapp} name={selected.name} organizationId={activeOrganizationId} entityId={selected.id}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#25D366]/35 bg-card px-3 text-xs font-bold text-[#17834a] hover:bg-[#25D366]/10"
      title="Abrir atendimento pelo WhatsApp"><WhatsAppBrandIcon size={16}/> WhatsApp</WhatsAppContactAction>
    {dialPhone&&<a href={`tel:+${dialPhone}`} aria-label="Ligar para o cliente"
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-bold text-primary hover:bg-muted"><Phone size={15}/> Ligar</a>}
  </div> : undefined;
  const saveAddressLink=async()=>{
    if(!activeOrganizationId||!addressLinkId||savingAddressLink)return;
    setSavingAddressLink(true);
    try{
      const next=registrationAddressesFromRecord(selected).map(address=>address.id===addressLinkId
        ? {...address,shared_map_url:normalizeSharedMapUrl(addressLinkText)} : address);
      const result=await syncRegistrationAddresses(activeOrganizationId,selected.id,next.map(registrationAddressPayload));
      if(result.error)throw result.error;
      setAddressLinkId(null);setAddressLinkText("");
      notifyAdmin("Localização vinculada ao endereço.","success");
      onAddressLinked?.();
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível vincular a localização."),"error");}
    finally{setSavingAddressLink(false);}
  };

  return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb={platformUsersOnly ? "Usuários" : "Cadastros"} title={selected.name} subtitle={selected.person_type === "PJ" ? "Pessoa Jurídica" : "Pessoa Física"} maxW="max-w-7xl">
    <div className="space-y-5 p-4 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-3 py-1">
        {!platformUsersOnly && <>
          <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
            {roles.map(role => <span key={role} className="rounded-full bg-[#eaf2ff] px-3 py-1 text-xs font-black text-[#0057e7]">{roleLabels[role]}</span>)}
            {activeOrganization?.is_artvideo_tenant === true && selected.registration_source === "site" && <span title="Cadastro realizado pelo site da Artvideo" className="rounded-full bg-[#eaf2ff] px-3 py-1 text-xs font-black text-[#0057e7]">Origem: Site</span>}
          </div>
          <span className="text-center text-xs text-[#5a6a82] sm:text-left">
            Cadastrado em <strong>{formatDateTime(selected.created_at, "—")}</strong> por{" "}
            <strong>{selected.created_by_profile?.full_name || "Sistema"}</strong>
          </span>
          <div className="hidden h-7 w-px shrink-0 bg-[#0d1b2e]/14 sm:block" aria-hidden="true" />
        </>}
        <RegistrationDetailsToolbar
          canViewContacts={Boolean(activeOrganizationId && canViewContacts)}
          canViewRecords={Boolean(activeOrganizationId && canViewRecords)}
          canViewPermissions={canOpenPermissions}
          agendaAction={!preview && roles.includes("employee") && canEdit ? <EmployeeAgendaSection organizationId={activeOrganizationId} employeeId={selected.legacy_employee_id} canManage /> : undefined}
          notesAction={!preview && roles.includes("employee") && activeOrganizationId===selected.organization_id && (permissionUserId||selected.legacy_employee?.profile_id||selected.employee_details?.[0]?.profile_id) ? <TeamDailyNotesButton organizationId={selected.organization_id} operatorId={permissionUserId||selected.legacy_employee?.profile_id||selected.employee_details?.[0]?.profile_id} operatorName={selected.name}/> : undefined}
          onOpenContacts={onOpenContacts}
          onOpenRecords={onOpenRecords}
          onOpenPermissions={onOpenPermissions}
        />
      </div>

      <div className="grid items-start gap-5">
        {!preview&&isCustomer&&activeOrganizationId===selected.organization_id?<Section title="Visão geral do cliente">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3"><CustomerRegistrationAvatar name={selected.name} photoUrl={photo.data||undefined}/><div className="min-w-0"><p className="break-words text-sm font-bold">{selected.name}</p><p className="text-xs text-muted-foreground">{selected.is_active?"Cadastro ativo":"Cadastro inativo"} · Cliente desde {formatDateOnly(selected.created_at.slice(0,10),"—")}</p></div></div>
            <CustomerRegistrationActions item={selected}/>
          </div>
        </Section>:photo.data&&<Section title="Foto do cadastro"><img src={photo.data} alt="Foto do cadastro" className="size-24 rounded-full border border-border object-cover"/></Section>}
        <Section title="Dados Pessoais" actions={isCustomer&&!preview?undefined:whatsappAction}><div className="grid gap-4 sm:grid-cols-2">
          {selected.person_type === "PF" && detailValue("Nome completo", selected.name || "—")}
          {detailValue(selected.person_type === "PJ" ? "CNPJ" : "CPF", selected.document ? (selected.person_type === "PJ" ? formatCnpj(selected.document) : formatCpf(selected.document)) : "—")}
          {detailValue("Telefone", formatPhone(selected.phone) || "—")}
          {detailValue("WhatsApp", formatPhone(selected.whatsapp) || "—", <WhatsAppValidatedMark customerRef={selected.id} showJustification whatsapp={selected.whatsapp} />)}
          {!preview && detailValue("E-mail de contato", selected.email || "—")}
          {selected.person_type === "PJ" ? <>
            {detailValue("Nome fantasia", selected.trade_name || selected.name || "—")}
            {detailValue("Razão social", selected.legal_name || "—")}
            {!preview && detailValue("Inscrição estadual", selected.state_registration || "—")}
            {!preview && detailValue("Inscrição municipal", selected.municipal_registration || "—")}
            {!preview && detailValue("Fundação", formatDateOnly(selected.foundation_date, "—"))}
          </> : <>
            {!preview && detailValue("Nascimento", formatDateOnly(selected.birth_date, "—"))}
            {!preview && selected.gender && detailValue("Gênero", selected.gender==="M"?"Masculino":selected.gender==="F"?"Feminino":"Outro / Indefinido")}
          </>}
        </div></Section>

        {!preview && <Section title="Endereços" emptyMessage={!activeAddresses.length ? "Não há endereço cadastrado." : undefined}>
          {activeAddresses.length ? <div className="divide-y divide-[#0d1b2e]/8">{activeAddresses.map((address, index) => {
            const mapUrl = getAddressMapUrl({ zip_code: address.zip_code || "", street: address.street || "", number: address.number || "", complement: address.complement || "", neighborhood: address.neighborhood || "", city: address.city || "", state: address.state || "", shared_map_url: address.location_url || "" });
            return <div key={address.id} className="py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-black text-[#0d1b2e]">{address.type || `Endereço ${index + 1}`}</span>
                {address.is_primary && <span className="text-[10px] font-black uppercase tracking-wide text-[#0057e7]">Principal</span>}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {mapUrl && <a href={mapUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary/25 bg-card px-3 text-xs font-bold text-primary hover:bg-primary/5"><MapPin size={14}/> Abrir mapa</a>}
                  {canManageAddress&&<button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary/25 bg-card px-3 text-xs font-bold text-primary hover:bg-primary/5"
                    onClick={()=>{setAddressLinkId(address.id);setAddressLinkText(address.location_url||"");}}>
                    <Link2 size={14}/>{address.location_url?"Alterar vínculo":"Vincular endereço"}
                  </button>}
                </div>
              </div>
              <p className="mt-2 text-sm font-semibold leading-relaxed text-[#0d1b2e]">{formatBrazilianAddress(address)}</p>
              {addressLinkId===address.id&&<div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                <label htmlFor={`registration-map-url-${address.id}`} className="block text-xs font-bold text-foreground">Link de localização do endereço</label>
                <div className="flex min-w-0 items-center gap-2">
                  <input id={`registration-map-url-${address.id}`} type="url" value={addressLinkText} onChange={e=>setAddressLinkText(e.target.value)}
                    placeholder="Cole o link do Google Maps, Waze, Apple Maps..."
                    className="admin-input h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-sm"/>
                  <BtnSecondary className="shrink-0" disabled={savingAddressLink} onClick={()=>setAddressLinkId(null)}>Cancelar</BtnSecondary>
                  <BtnPrimary className="shrink-0" loading={savingAddressLink} onClick={()=>void saveAddressLink()}>Salvar</BtnPrimary>
                </div>
              </div>}

            </div>;
          })}</div> : null}
        </Section>}

        {!preview && roles.includes("customer") && <>
          {activeOrganization?.is_artvideo_tenant === true && selected.person_type==="PF"&&selected.legacy_customer_id&&<CustomerAccessInviteSection
            customerId={selected.legacy_customer_id} whatsapp={selected.whatsapp} canManage={canEdit}/>}
          {activeOrganizationId === selected.organization_id && <CustomerCommercialSummary key={selected.organization_id+":"+selected.id} organizationId={selected.organization_id} entityId={selected.id}/>}
          {activeOrganizationId === selected.organization_id && <CustomerRelationshipSection key={selected.organization_id+":"+selected.id+":"+user?.id} organizationId={selected.organization_id} entityId={selected.id} canEdit={canEdit}/>}
          {activeOrganizationId === selected.organization_id && <CustomerRecordings organizationId={selected.organization_id} customerId={selected.legacy_customer_id}/>}
          {activeOrganizationId === selected.organization_id && <CustomerJourney key={selected.organization_id+":"+selected.id} organizationId={selected.organization_id} entityId={selected.id} customerId={selected.legacy_customer_id || null} createdAt={selected.created_at} onOpenOrder={onOpenOrder}/>}
          <RegistrationRequestsSection key={selected.id} entityId={selected.id}
            customerId={selected.legacy_customer_id} organizationId={selected.organization_id}
            onOpenOrder={onOpenOrder}/>
        </>}

        {!preview && roles.includes("employee") && canViewAccess && <Section
          title="Acesso e Permissões"
          actions={onOpenAccessHours ? <AdminButton variant="secondary" size="sm" onClick={onOpenAccessHours}>
            <CalendarClock size={16} /> Horários de acesso
          </AdminButton> : undefined}
        >
          <div aria-busy={accessLoading}>
            {accessLoading ? <LoadingState text="Carregando acesso ao sistema..." /> : <div className="grid gap-4 sm:grid-cols-2">
              {detailValue("Status", accessExisting ? (accessActive ? "Ativo" : "Inativo") : "Sem login")}
              {detailValue("Usuário", accessUsername)}
              {detailValue("Função vinculada", accessForm.role_id ? "Configurada" : "—")}
              {detailValue("Restrição por IP", accessForm.restrict_by_ip ? "Ativada" : "Desativada")}
              {accessForm.restrict_by_ip && <div className="sm:col-span-2">{detailValue("IPs permitidos", accessForm.allowed_ips.split("\n").filter(Boolean).join(", ") || "—")}</div>}
              {accessExisting && <RegistrationLoginHistory organizationId={activeOrganizationId} userId={permissionUserId} />}
              {activeOrganizationId===selected.organization_id && user?.id && selected.legacy_employee_id && <div className="sm:col-span-2 border-t border-border pt-4"><PbxConnectionHistory organizationId={selected.organization_id} viewerId={user.id} employeeId={selected.legacy_employee_id}/></div>}
            </div>}
          </div>
        </Section>}

        {!preview && roles.includes("supplier") && <SupplierItemsTable items={supplierItems} />}
      </div>
    </div>

    <AdminStickyToolbar className="flex-wrap justify-end gap-2">
      <BtnSecondary onClick={onClose}>Voltar</BtnSecondary>
      {canEdit && !preview && <BtnPrimary onClick={onEdit}>Editar</BtnPrimary>}
    </AdminStickyToolbar>
  </AdminPage>;
}

