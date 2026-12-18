import type { Address } from "@/lib/address";
import { AddressFields } from "@/shared/ui/address/AddressFields";
import { FEmailInput, FInput, FPhoneInput, INPUT } from "@/shared/ui/admin/AdminFormControls";

const ADDRESS_KEYS = ["zip_code", "number", "state", "city", "neighborhood", "street", "complement"] as const;

export type SiteContactGroup = "channels" | "social" | "address" | "hours" | "business";

export const siteContactGroups: { id: SiteContactGroup; title: string; description: string }[] = [
  { id: "channels", title: "Canais de contato", description: "Telefone, WhatsApp e e-mail" },
  { id: "social", title: "Redes sociais", description: "Instagram e links públicos" },
  { id: "address", title: "Endereço", description: "Localização e CEP da empresa" },
  { id: "hours", title: "Horário de funcionamento", description: "Dias e horários de atendimento" },
  { id: "business", title: "Identificação pública", description: "Nome exibido no site" },
];

export function SiteContactFields({
  group, settings, onChange, disabled,
}: {
  group: SiteContactGroup;
  settings: Record<string, unknown>;
  onChange: (key: string, value: string) => void;
  disabled: boolean;
}) {
  const value = (key: string) => String(settings[key] ?? "");
  if (group === "channels") return <div className="grid gap-3 sm:grid-cols-2">
    <FPhoneInput label="Telefone" copyFromWhatsapp={value("whatsapp") || value("whatsapp_number")} onCopyWhatsapp={phone => onChange("phone", phone)} value={value("phone")} disabled={disabled} onChange={(event: any) => onChange("phone", event.target.value)} />
    <FPhoneInput label="WhatsApp" mobile copyFromPhone={value("phone")} onCopyPhone={phone => onChange("whatsapp",phone)} value={value("whatsapp") || value("whatsapp_number")} disabled={disabled}
      onChange={(event: any) => { onChange("whatsapp", event.target.value); onChange("whatsapp_number", event.target.value); }} />
    <div className="sm:col-span-2"><FEmailInput label="E-mail" value={value("email")} disabled={disabled} onChange={(event: any) => onChange("email", event.target.value)} /></div>
  </div>;
  if (group === "social") return <FInput label="Instagram" value={value("instagram")} disabled={disabled}
    onChange={(event: any) => onChange("instagram", event.target.value)} placeholder="@empresa" />;
  if (group === "hours") return <FInput label="Horário" value={value("business_hours")} disabled={disabled}
    onChange={(event: any) => onChange("business_hours", event.target.value)} placeholder="Seg a Sex: 8h às 18h" />;
  if (group === "business") return <FInput label="Nome da empresa" value={value("company_name")} disabled={disabled}
    onChange={(event: any) => onChange("company_name", event.target.value)} placeholder="Eletrônica Artvideo" />;
  // Endereço da empresa no componente compartilhado: CEP com consulta, estado/cidade/bairro pesquisáveis,
  // digitação manual e zona rural, na mesma ordem dos demais cadastros.
  const address: Address = {
    zip_code: value("zip_code"), number: value("number"), state: value("state"), city: value("city"),
    neighborhood: value("neighborhood"), street: value("street"), complement: value("complement"),
  };
  return <AddressFields value={address} inputClassName={INPUT} disabled={disabled} lookupInitialZip={false}
    onChange={next => {
      for (const key of ADDRESS_KEYS) if (next[key] !== address[key]) onChange(key, String(next[key] ?? ""));
    }} />;
}
