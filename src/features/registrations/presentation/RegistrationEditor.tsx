import type { Dispatch, SetStateAction } from "react";
import { VerifiedWhatsAppPhoneInput } from "@/features/whatsapp-channels/presentation/WhatsAppNumberVerification";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { Building2, CircleHelp, Handshake, Plus, Users, UserRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { resolveAdminRoute } from "@/features/admin-shell/admin-routes";
import { AdminButton, AdminDialog, AdminPage, AdminStickyToolbar, BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import {
  FBrazilianDateInput,
  FCnpjInput,
  FCpfInput,
  FEmailInput,
  FInput,
  FPhoneInput,
  FGenderRadio,
  FToggle,
} from "@/shared/ui/admin/AdminFormControls";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import {
  UserAccessSection,
  type EmployeeAccessFormState,
} from "@/features/access/presentation/UserAccessSection";
import { useRegistrationLookups } from "../application/useRegistrationLookups";
import {
  registrationDisplayName,
  PARTNER_MODALITIES,
  type RegistrationAddressForm,
  type RegistrationFieldErrors,
  type RegistrationFormState,
} from "../domain/registration-form";
import type { RegistrationRole, SupplierInventoryItem } from "../infrastructure/registrations.repository";
import { EmployeeSignatureSection } from "./EmployeeSignatureSection";
import { RegistrationAddressesEditor } from "./RegistrationAddressesEditor";
import { SupplierItemsEditor } from "./SupplierItemsEditor";
import { RegistrationPhotoField } from "./RegistrationPhotoField";

const roleLabels: Record<RegistrationRole, string> = {
  customer: "Cliente",
  employee: "Funcionário",
  supplier: "Fornecedor",
  partner: "Parceiro",
};

const roleIcons: Record<RegistrationRole, typeof Users> = {
  customer: UserRound,
  employee: Users,
  supplier: Building2,
  partner: Handshake,
};

export function RegistrationEditor({
  creating,
  form,
  setForm,
  addresses,
  setAddresses,
  addressValidationAttempted,
  supplierItems,
  setSupplierItems,
  organizationId,
  employeeId,
  canModify,
  showAccess,
  accessForm,
  onAccessChange,
  accessExisting,
  accessLoading,
  canModifyAccess,
  lookups,
  fieldErrors,
  onClearFieldError,
  saving,
  onSave,
  onClose,
  onToggleRole,
  employeeOnly = false,
  supplierQuickCreate = false,
  quickCreateRole = "supplier",
  driverQuickCreate = false,
  driverRoleError,driverRoleLoading,onRetryDriverRole,
  photoFile = null,
  photoEntityId = null,
  onPhotoChange,
  inlineSupplier = false,
  inlineFooterTarget = null,
}: {
  creating: boolean;
  form: RegistrationFormState;
  setForm: Dispatch<SetStateAction<RegistrationFormState>>;
  addresses: RegistrationAddressForm[];
  setAddresses: Dispatch<SetStateAction<RegistrationAddressForm[]>>;
  addressValidationAttempted: boolean;
  supplierItems: SupplierInventoryItem[];
  setSupplierItems: Dispatch<SetStateAction<SupplierInventoryItem[]>>;
  organizationId: string | null;
  employeeId?: string | null;
  canModify: boolean;
  showAccess?: boolean;
  accessForm: EmployeeAccessFormState;
  onAccessChange: (next: EmployeeAccessFormState) => void;
  accessExisting: boolean;
  accessLoading: boolean;
  canModifyAccess: boolean;
  lookups: ReturnType<typeof useRegistrationLookups>;
  fieldErrors: RegistrationFieldErrors;
  onClearFieldError: (field: keyof RegistrationFieldErrors) => void;
  saving: boolean;
  onSave: () => void;
  onClose: () => void;
  onToggleRole: (role: RegistrationRole) => void;
  employeeOnly?: boolean;
  supplierQuickCreate?: boolean;
  quickCreateRole?: "supplier" | "partner";
  driverQuickCreate?: boolean;
  driverRoleError?: string;
  driverRoleLoading?: boolean;
  onRetryDriverRole?: ()=>void;
  photoFile?: File | null;
  photoEntityId?: string | null;
  onPhotoChange?: (file: File | null) => void;
  inlineSupplier?: boolean;
  inlineFooterTarget?: HTMLElement | null;
}) {
  const canShowAccess = showAccess ?? (accessExisting || canModifyAccess);
  const location = useLocation();
  const { hasPermission, hasModule } = useAuth();
  const route = resolveAdminRoute(location.pathname);
  const registrationId = !creating && route.tab === "customers" && route.resourceId && route.resourceId !== "new" ? route.resourceId : null;
  const canManageEmployeeSignature = hasPermission("registrations.employee_signature.manage");
  const fieldTrackingAvailable = hasModule("field_tracking");

  const personTypeButtons = <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" disabled={!canModify} onClick={() => setForm(current => ({ ...current, person_type: "PF" }))} className={`rounded-xl border p-4 text-left disabled:opacity-50 ${form.person_type === "PF" ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted/40"}`}>
              <div className="font-black text-foreground">Pessoa Física</div><div className="mt-1 text-xs text-muted-foreground">CPF, nascimento e contatos.</div>
            </button>
            <button type="button" disabled={form.roles.includes("employee") || !canModify} onClick={() => setForm(current => ({ ...current, person_type: "PJ" }))} className={`rounded-xl border p-4 text-left disabled:opacity-40 ${form.person_type === "PJ" ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted/40"}`}>
              <div className="font-black text-foreground">Pessoa Jurídica</div><div className="mt-1 text-xs text-muted-foreground">CNPJ e dados empresariais.</div>
            </button>
  </div>;

  const editorBody = <>
    <div className="space-y-5 p-4 sm:p-5">
      {!employeeOnly && (supplierQuickCreate
        ? personTypeButtons
        : <Section title="Tipo e vínculos">{personTypeButtons}
          {!supplierQuickCreate && <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{(["customer", "employee", "supplier", "partner"] as RegistrationRole[]).map(role => {
            const Icon = roleIcons[role];
            const checked = form.roles.includes(role);
            return <button key={role} type="button" disabled={!canModify} onClick={() => onToggleRole(role)} className={`flex items-center gap-3 rounded-xl border p-3 text-left disabled:opacity-40 ${checked ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted/40"}`}>
              <Checkbox checked={checked} tabIndex={-1} /><Icon size={17} className="text-primary" /><span className="text-sm font-bold text-foreground">{roleLabels[role]}</span>
            </button>;
          })}</div>}
          {fieldErrors.roles && <p className="mt-2 text-[10px] font-semibold leading-relaxed text-red-600">{fieldErrors.roles}</p>}
        </Section>
      )}

      {form.roles.includes("partner") && <Section title="Modalidades de parceria">
        <div className="grid items-start gap-3 sm:grid-cols-2">
          {[PARTNER_MODALITIES.filter((_, index) => index % 2 === 0), PARTNER_MODALITIES.filter((_, index) => index % 2 === 1)].map((column, columnIndex) => (
            <div key={columnIndex} className="min-w-0 space-y-3">
              {column.map(item => <div key={item.value} className="min-w-0 space-y-3">
                <FToggle label={item.label} disabled={!canModify} checked={(form.partner_modalities || []).includes(item.value)}
                  onChange={checked => setForm(current => ({ ...current, partner_modalities: checked
                    ? [...new Set([...(current.partner_modalities || []), item.value])]
                    : (current.partner_modalities || []).filter(value => value !== item.value) }))}/>
                {item.value === "warranty" && (form.partner_modalities || []).includes("warranty") && <div className="ml-[56px] min-w-0 border-l border-border pl-3">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <FToggle label="Criar conta financeira" disabled={!canModify} checked={form.warranty_auto_account !== false}
                      onChange={checked => setForm(current => ({ ...current, warranty_auto_account: checked }))}/>
                    <Popover>
                      <PopoverTrigger asChild>
                        <button type="button" aria-label="Ajuda sobre criar conta financeira"
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                          <CircleHelp size={15} aria-hidden="true"/>
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="start" side="bottom" className="z-[310] w-72 max-w-[85vw] text-xs leading-relaxed">
                        Conta: {registrationDisplayName(form) || "Nome do parceiro"} · Garantia. Saldo inicial de R$ 0,00; o saldo só muda com movimentações financeiras.
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>}
              </div>)}
            </div>
          ))}
        </div>
      </Section>}

      <Section title="Dados Pessoais">
        {form.person_type === "PF" ? <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">CPF<span className="text-red-600 dark:text-red-400">*</span></label>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><FCpfInput required loading={lookups.cpfLoading} error={lookups.cpfError || fieldErrors.document} value={form.document} onChange={(event: any) => { onClearFieldError("document"); setForm(current => ({ ...current, document: event.target.value })); lookups.setCpfError(""); }} /></div>
              <BtnSecondary className="h-[42px] shrink-0 px-4" onClick={() => void lookups.lookupCpfName()} disabled={lookups.cpfLoading}>Consultar</BtnSecondary>
            </div>
          </div>
          <FInput label="Nome completo" required error={fieldErrors.name} value={form.name} onChange={(event: any) => { onClearFieldError("name"); setForm(current => ({ ...current, name: event.target.value })); }} />
          <FPhoneInput label="Telefone" required={creating && form.roles.includes("customer")} copyFromWhatsapp={form.whatsapp} onCopyWhatsapp={phone => { onClearFieldError("phone"); setForm(current => ({ ...current, phone })); }} error={fieldErrors.phone} value={form.phone} onChange={(event: any) => { onClearFieldError("phone"); onClearFieldError("whatsapp"); setForm(current => ({ ...current, phone: event.target.value })); }} />
            <VerifiedWhatsAppPhoneInput verificationMode={creating ? "create" : "edit"} label="WhatsApp" mobile customerValidation={form.roles.includes("customer") ? { customerRef: photoEntityId } : undefined} copyFromPhone={form.phone} onCopyPhone={phone => { onClearFieldError("whatsapp"); setForm(current => ({ ...current, whatsapp: phone })); }} error={fieldErrors.whatsapp} value={form.whatsapp} onChange={(event: any) => { onClearFieldError("whatsapp"); setForm(current => ({ ...current, whatsapp: event.target.value })); }} />
          <FBrazilianDateInput label="Data de nascimento" required error={fieldErrors.birth_date} value={form.birth_date} onChange={(event: any) => { onClearFieldError("birth_date"); setForm(current => ({ ...current, birth_date: event.target.value })); }} />
          {!creating && <FGenderRadio inline value={form.gender} onChange={gender => setForm(current => ({ ...current, gender }))} disabled={!canModify}/>}
          <FEmailInput label="E-mail de contato" error={fieldErrors.email} value={form.email} onChange={(event: any) => { onClearFieldError("email"); setForm(current => ({ ...current, email: event.target.value })); }} />
        </div> : <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">CNPJ<span className="text-red-600 dark:text-red-400">*</span></label>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><FCnpjInput required loading={lookups.cnpjLoading} error={lookups.cnpjError || fieldErrors.document} value={form.document} onChange={(event: any) => { onClearFieldError("document"); setForm(current => ({ ...current, document: event.target.value })); lookups.setCnpjError(""); }} /></div>
              <BtnSecondary className="h-[42px] shrink-0 px-4" onClick={() => void lookups.lookupCnpj()} disabled={lookups.cnpjLoading}>Consultar</BtnSecondary>
            </div>
          </div>
          <FInput label="Nome fantasia" required={!(form.roles.includes("supplier") || form.roles.includes("partner"))} error={fieldErrors.trade_name} value={form.trade_name} onChange={(event: any) => { onClearFieldError("trade_name"); setForm(current => ({ ...current, trade_name: event.target.value })); }} />
          <FInput label="Razão social" required={(form.roles.includes("supplier") || form.roles.includes("partner")) && !form.trade_name.trim()} error={fieldErrors.legal_name} value={form.legal_name} onChange={(event: any) => { onClearFieldError("legal_name"); setForm(current => ({ ...current, legal_name: event.target.value })); }} />
          <FBrazilianDateInput label="Data de fundação" error={fieldErrors.foundation_date} value={form.foundation_date} onChange={(event: any) => { onClearFieldError("foundation_date"); setForm(current => ({ ...current, foundation_date: event.target.value })); }} />
          <FInput label="Inscrição estadual" value={form.state_registration} onChange={(event: any) => setForm(current => ({ ...current, state_registration: event.target.value }))} />
          <FInput label="Inscrição municipal" value={form.municipal_registration} onChange={(event: any) => setForm(current => ({ ...current, municipal_registration: event.target.value }))} />
          <FPhoneInput label="Telefone" required={creating && form.roles.includes("customer")} copyFromWhatsapp={form.whatsapp} onCopyWhatsapp={phone => setForm(current => ({ ...current, phone }))} value={form.phone} onChange={(event: any) => setForm(current => ({ ...current, phone: event.target.value }))} />
            <VerifiedWhatsAppPhoneInput verificationMode={creating ? "create" : "edit"} label="WhatsApp" mobile customerValidation={form.roles.includes("customer") ? { customerRef: photoEntityId } : undefined} copyFromPhone={form.phone} onCopyPhone={phone => setForm(current => ({ ...current, whatsapp: phone }))} value={form.whatsapp} onChange={(event: any) => setForm(current => ({ ...current, whatsapp: event.target.value }))} />
          <div className="sm:col-span-2"><FEmailInput label="E-mail de contato" error={fieldErrors.email} value={form.email} onChange={(event: any) => { onClearFieldError("email"); setForm(current => ({ ...current, email: event.target.value })); }} /></div>
        </div>}
      </Section>

      {form.roles.includes("employee") && onPhotoChange && <RegistrationPhotoField org={organizationId} entityId={photoEntityId || registrationId} file={photoFile} onChange={onPhotoChange} disabled={!canModify || saving}/>}
      <RegistrationAddressesEditor value={addresses} onChange={setAddresses} disabled={!canModify} required={creating && form.roles.includes("customer")} errorsVisible={addressValidationAttempted && creating} />

      {form.roles.includes("employee") && <Section title="Geral">
        <div className="grid gap-4 sm:grid-cols-3">
          <FInput label="Cargo" value={form.job_title} onChange={(event: any) => setForm(current => ({ ...current, job_title: event.target.value }))} />
          <FInput label="Setor" value={form.team_name} onChange={(event: any) => setForm(current => ({ ...current, team_name: event.target.value }))} />
          <FInput label="Data de admissão" type="date" value={form.admission_date} onChange={(event: any) => setForm(current => ({ ...current, admission_date: event.target.value }))} />
        </div>

        {fieldTrackingAvailable && <label className="mt-5 flex items-start gap-3 border-t border-[#0d1b2e]/8 pt-5">
          <Checkbox
            checked={form.field_tracking_prompt_on_login}
            disabled={!canModify}
            onCheckedChange={checked => setForm(current => ({ ...current, field_tracking_prompt_on_login: checked === true }))}
          />
          <span className="min-w-0">
            <span className="block text-sm font-black text-foreground dark:text-foreground">Exigir compartilhamento de localização</span>
            <span className="mt-1 block text-xs leading-5 text-muted-foreground dark:text-muted-foreground">
              Ao entrar no sistema, este usuário deverá autorizar a localização pelo navegador. Se recusar a permissão, a sessão será encerrada imediatamente. Se não ativar em até 1 minuto, o sistema fará logout automaticamente.
            </span>
          </span>
        </label>}

        <label className="mt-5 flex items-start gap-3 border-t border-[#0d1b2e]/8 pt-5">
          <Checkbox
            checked={form.disable_inactivity_logout}
            disabled={!canModify || !canModifyAccess}
            onCheckedChange={checked => setForm(current => ({ ...current, disable_inactivity_logout: checked === true }))}
          />
          <span className="min-w-0">
            <span className="block text-sm font-black text-foreground dark:text-foreground">Desativar logout por inatividade</span>
            <span className="mt-1 block text-xs leading-5 text-muted-foreground dark:text-muted-foreground">
              Para técnicos em campo: desativa o encerramento automático após 20 minutos sem uso.
              Logout manual, controle de acesso e exigências de localização continuam funcionando.
            </span>
          </span>
        </label>

        {canShowAccess && <div className="mt-5 border-t border-[#0d1b2e]/8 pt-5">
          <div className="mb-4 text-sm font-black text-foreground">Acesso ao sistema</div>
          {driverQuickCreate&&driverRoleError&&<div role="alert" className="mb-3 text-sm text-destructive">{driverRoleError} <button type="button" className="underline" onClick={onRetryDriverRole}>Tentar novamente</button></div>}
          <UserAccessSection
            embedded
            organizationId={organizationId}
            value={accessForm}
            onChange={onAccessChange}
            existingAccess={accessExisting}
            registrationEmail={form.email}
            disabled={!canModifyAccess}
            loading={accessLoading||driverRoleLoading}
            fixedRoleLabel={driverQuickCreate?"Motorista":undefined}
          />
        </div>}
      </Section>}

      {form.roles.includes("employee") && <EmployeeSignatureSection organizationId={organizationId} entityId={registrationId} canManage={canManageEmployeeSignature} />}

      {!supplierQuickCreate && form.roles.includes("supplier") && <SupplierItemsEditor organizationId={organizationId} value={supplierItems} onChange={setSupplierItems} disabled={!canModify} />}
    </div>
  </>;

  const editorActions = <>
    {supplierQuickCreate && quickCreateRole === "partner"
      ? <AdminButton variant="secondary" onClick={onClose} disabled={saving}>Fechar</AdminButton>
      : supplierQuickCreate
      ? <AdminButton variant={inlineSupplier ? "secondary" : "quaternary"} onClick={onClose} disabled={saving}>
          {inlineSupplier ? "Voltar" : "Cancelar"}
        </AdminButton>
      : <BtnSecondary onClick={onClose} disabled={saving}>Cancelar</BtnSecondary>}
    <BtnPrimary disabled={!canModify||Boolean(driverQuickCreate&&(driverRoleLoading||driverRoleError||!accessForm.role_id))} onClick={onSave} loading={saving} loadingText="Salvando...">{creating ? <>{quickCreateRole === "partner" && supplierQuickCreate && <Plus size={16}/>} Criar</> : "Salvar alterações"}</BtnPrimary>
  </>;

  if (supplierQuickCreate && inlineSupplier) return <div className="space-y-1" aria-label={quickCreateRole === "partner" ? "Cadastro de parceiro no modal atual" : "Cadastro de fornecedor no modal atual"}>
    {editorBody}
    {inlineFooterTarget && createPortal(<div className="flex w-full justify-end gap-2">{editorActions}</div>, inlineFooterTarget)}
  </div>;

  if (driverQuickCreate) return <AdminDialog
    open onClose={onClose} title="Novo motorista" description="Cadastre o funcionário e configure seu acesso ao sistema."
    className="w-[min(96vw,960px)] !max-w-[960px]" bodyClassName="!p-0 min-h-0 overflow-y-auto"
    footer={<div className="flex w-full justify-end gap-2">{editorActions}</div>}
  >{editorBody}</AdminDialog>;

  if (supplierQuickCreate) return <AdminDialog
    open
    onClose={onClose}
    title={quickCreateRole === "partner" ? "Novo parceiro" : "Novo fornecedor"}
    description="Preencha CPF ou CNPJ, consulte os dados e conclua o cadastro."
    className="w-[min(96vw,960px)] !max-w-[960px]"
    bodyClassName="min-h-0 overflow-y-auto"
    footer={<div className="flex w-full justify-end gap-2">{editorActions}</div>}
  >{editorBody}</AdminDialog>;

  return <AdminPage
    open
    onClose={onClose}
    breadcrumb={employeeOnly ? "Usuários" : "Cadastros"}
    title={creating ? (employeeOnly ? "Novo usuário" : "Novo cadastro") : registrationDisplayName(form) || (employeeOnly ? "Editar usuário" : "Editar cadastro")}
    subtitle={creating
      ? (employeeOnly ? "Cadastre um funcionário e configure seu acesso à Union World." : "Cadastre uma pessoa ou empresa e defina seus vínculos.")
      : (employeeOnly ? "Atualize os dados do funcionário e seu acesso ao sistema." : "Atualize dados pessoais, endereços, serviços prestados e acessos quando permitido.")}
    maxW="max-w-6xl"
  >
    {editorBody}
    <AdminStickyToolbar className="flex-wrap justify-end gap-2">
      {editorActions}
    </AdminStickyToolbar>
  </AdminPage>;
}
