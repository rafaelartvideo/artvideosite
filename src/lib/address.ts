export type Address = {
  id?: string;
  customer_id?: string;
  zip_code: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  reference?: string;
  shared_map_url?: string;
  is_default?: boolean;
};

export const emptyAddress: Address = {
  zip_code: "",
  street: "",
  number: "",
  complement: "",
  neighborhood: "",
  city: "",
  state: "",
  shared_map_url: "",
};

export function formatZipCode(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
}

export type CepAddress = Pick<Address, "zip_code"> & Partial<Pick<Address, "street" | "neighborhood" | "city" | "state">>;

export async function fetchAddressByZipCode(value: string): Promise<CepAddress | null> {
  const zipCode = value.replace(/\D/g, "");
  if (zipCode.length !== 8) return null;

  const response = await fetch(`https://viacep.com.br/ws/${zipCode}/json/`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Não foi possível consultar o CEP.");
  const data = await response.json();
  if (data.erro) return null;

  // CEPs gerais podem retornar apenas parte do endereço. Não invente
  // valores nem apague campos manuais com strings vazias da API.
  const result: CepAddress = { zip_code: formatZipCode(zipCode) };
  const fields = {
    street: data.logradouro,
    neighborhood: data.bairro,
    city: data.localidade,
    state: typeof data.uf === "string" ? data.uf.toUpperCase() : data.uf,
  };
  for (const key of ["street", "neighborhood", "city", "state"] as const) {
    const field = fields[key];
    if (typeof field === "string" && field.trim()) result[key] = field.trim();
  }
  // ViaCEP.complemento descreve o trecho postal, não apartamento/unidade.
  return result;
}

export function normalizeSharedMapUrl(value?: string | null) {
  const url = value?.trim() || "";
  if (!url) return "";
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

export function getAddressMapUrl(address?: Partial<Address> | null) {
  const sharedUrl = normalizeSharedMapUrl(address?.shared_map_url);
  if (sharedUrl) return sharedUrl;

  const clean = (value?: string | null) => String(value ?? "").trim();
  const zip = clean(address?.zip_code).replace(/\D/g, "");
  const postal = zip.length === 8 ? formatZipCode(zip) : "";
  const street = [clean(address?.street), clean(address?.number)].filter(Boolean).join(", ");
  const query = [
    postal,
    street,
    clean(address?.neighborhood),
    [clean(address?.city), clean(address?.state)].filter(Boolean).join(" - "),
  ].filter(Boolean);
  // O CEP vem antes dos logradouros ambíguos (Rua A, Rua J etc.).
  return query.length
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([...query, "Brasil"].join(", "))}`
    : "";
}

export type CustomerAddressField = "zip_code" | "street" | "number" | "neighborhood" | "city" | "state";
export type CustomerAddressFieldErrors = Partial<Record<CustomerAddressField, string>>;

export function hasCustomerAddressData(address: Partial<Address>): boolean {
  return Boolean([address.zip_code, address.street, address.number, address.complement,
    address.neighborhood, address.city, address.state, address.reference, address.shared_map_url]
    .some(value => String(value || "").trim()));
}

/** Valida os campos visíveis do endereço; complemento e localização são opcionais. */
export function validateCustomerAddress(address: Partial<Address>): CustomerAddressFieldErrors {
  const errors: CustomerAddressFieldErrors = {};
  const zip = String(address.zip_code || "").replace(/\D/g, "");
  if (zip.length !== 8) errors.zip_code = "Informe um CEP válido com 8 dígitos.";
  for (const [key, label] of [
    ["street", "Rua / Logradouro"], ["number", "Número"], ["neighborhood", "Bairro"],
    ["city", "Cidade"], ["state", "Estado (UF)"],
  ] as const) {
    if (!String(address[key] || "").trim()) errors[key] = `${label} é obrigatório.`;
  }
  if (!errors.state && !/^[A-Z]{2}$/.test(String(address.state).trim().toUpperCase())) {
    errors.state = "Informe a sigla do estado (UF) com 2 letras.";
  }
  return errors;
}
