import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdminFieldLabel, AdminSelect, FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { searchFiscalRecipients, getFiscalRecipient } from "../../infrastructure/fiscal-recipient.repository";
import { FiscalContactFields } from "../FiscalContactFields";
import { registryContacts } from "../../../../../supabase/functions/_shared/fiscal/customer-contacts.mjs";
import { DirectAddressFields } from "./DirectAddressFields";
import { emptyAddress, type DirectAddress } from "./direct-types";

export type DirectParty = { name: string; tax_id: string; ie_indicator: "1" | "2" | "9"; ie: string; email?: string; phone?: string; address: DirectAddress };
export const emptyParty = (): DirectParty => ({ name: "", tax_id: "", ie_indicator: "9", ie: "", address: emptyAddress() });

// Participante a partir do cadastro central; a edição vale só para este documento.
export function DirectPartyFields({ organizationId, value, onChange, disabled, fiscalFields }: {
  organizationId: string; value: DirectParty; onChange: (next: DirectParty) => void; disabled?: boolean;
  /** CT-e pede inscrição estadual e contatos; a NFC-e não. */
  fiscalFields?: boolean;
}) {
  const [term, setTerm] = useState("");
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState("");
  const request = useRef(0);
  const search = useQuery({
    queryKey: ["fiscal-direct-recipient", organizationId, term], enabled: term.trim().length >= 3, retry: false, staleTime: 30000,
    queryFn: async ({ signal }) => {
      const result = await searchFiscalRecipients(organizationId, term, signal);
      if (result.error) throw Error("Não foi possível consultar o cadastro.");
      return (result.data ?? []) as { id: string; name: string | null; legal_name: string | null; trade_name: string | null; document: string | null; person_type: string | null }[];
    },
  });
  async function pick(id: string) {
    const token = ++request.current;
    setLoading(true); setFailure(""); setTerm("");
    const result = await getFiscalRecipient(organizationId, id, "entity");
    if (token !== request.current) return;
    setLoading(false);
    const data = result.data as any;
    if (result.error || !data) { setFailure("Não foi possível abrir o cadastro."); return; }
    const addresses: any[] = Array.isArray(data.addresses) ? data.addresses : [];
    const saved = addresses.find(a => a.is_primary) ?? (addresses.length === 1 ? addresses[0] : null);
    onChange({
      ...emptyParty(), ...registryContacts(data),
      name: String((data.person_type === "PJ" ? data.legal_name || data.name || data.trade_name : data.name) || "").slice(0, 60),
      tax_id: String(data.document || ""),
      address: { ...emptyAddress(), street: saved?.street ?? "", number: saved?.number ?? "", district: saved?.neighborhood ?? "", city: saved?.city ?? "", uf: String(saved?.state ?? "").toUpperCase(), postal_code: String(saved?.zip_code ?? "") },
    });
  }
  const text = (key: "name" | "tax_id" | "ie", label: string, max: number) =>
    <FInput label={label} required maxLength={max} disabled={disabled} value={value[key]} onChange={(e: { target: { value: string } }) => onChange({ ...value, [key]: e.target.value })} />;

  return <div className="space-y-3">
    <FInput label="Buscar no cadastro" placeholder="Nome, CPF/CNPJ ou telefone" disabled={disabled} loading={loading || search.isFetching} value={term} error={failure || (search.isError ? "Não foi possível consultar o cadastro." : undefined)} onChange={(e: { target: { value: string } }) => setTerm(e.target.value)} />
    {term.trim().length >= 3 && search.data && <div className="divide-y divide-border rounded-lg border border-border">
      {!search.data.length && <p className="p-3 text-xs text-muted-foreground">Nenhum cadastro encontrado. Preencha os dados abaixo.</p>}
      {search.data.map(r => <button key={r.id} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-muted/45" onClick={() => void pick(r.id)}>
        <span className="font-semibold">{r.name || r.legal_name || r.trade_name}</span>{r.document && <span className="ml-2 text-xs text-muted-foreground">{r.document}</span>}
      </button>)}
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
      {text("name", "Nome ou razão social", 60)}
      {text("tax_id", "CPF ou CNPJ", 18)}
      {fiscalFields && <div className="min-w-0">
        <AdminFieldLabel label="Inscrição estadual" />
        <AdminSelect ariaLabel="Situação da inscrição estadual" disabled={disabled} value={value.ie_indicator} onValueChange={v => onChange({ ...value, ie_indicator: v as DirectParty["ie_indicator"] })} options={[{ value: "9", label: "Não contribuinte" }, { value: "1", label: "Contribuinte" }, { value: "2", label: "Isento" }]} />
      </div>}
      {fiscalFields && value.ie_indicator === "1" && text("ie", "Número da inscrição estadual", 14)}
    </div>
    {fiscalFields && <FiscalContactFields value={value} disabled={disabled} onChange={contacts => onChange({ ...value, ...contacts })} />}
    {fiscalFields && <FToggle label="Endereço no exterior" checked={value.address.foreign === true} disabled={disabled} onChange={foreign => onChange({ ...value, address: { ...value.address, foreign, municipality: "" } })} />}
    {value.address.foreign
      ? <div className="grid gap-3 sm:grid-cols-2">{([["street", "Logradouro", 60], ["number", "Número", 30], ["district", "Bairro", 60], ["country", "País", 60], ["country_code", "Código do país (BACEN)", 4]] as const).map(([key, label, max]) =>
          <FInput key={key} label={label} required maxLength={max} disabled={disabled} value={value.address[key] ?? ""} onChange={(e: { target: { value: string } }) => onChange({ ...value, address: { ...value.address, [key]: e.target.value } })} />)}</div>
      : <DirectAddressFields value={value.address} disabled={disabled} onChange={address => onChange({ ...value, address })} />}
  </div>;
}
