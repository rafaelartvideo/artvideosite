import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { fetchAddressByZipCode, formatZipCode } from "@/lib/address";
import { validFiscalMunicipality } from "../../../../../supabase/functions/_shared/fiscal/nfe-homologation.mjs";
import type { DirectAddress } from "./direct-types";

const normalize = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toLowerCase();

// O código IBGE do município é obtido pelo nome da cidade, sem digitação.
function useMunicipality(uf: string, city: string, municipality: string, onResolve: (code: string) => void) {
  const query = useQuery({
    queryKey: ["ibge", "fiscal-cities", uf], enabled: /^[A-Z]{2}$/.test(uf) && !!city.trim(), retry: false, staleTime: 86400000,
    queryFn: async ({ signal }) => {
      const response = await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/estados/" + uf + "/municipios", { signal });
      if (!response.ok) throw Error("Consulta IBGE indisponível.");
      const rows: unknown = await response.json();
      if (!Array.isArray(rows)) throw Error("Consulta IBGE indisponível.");
      return rows as { id: number; nome: string }[];
    },
  });
  useEffect(() => {
    if (municipality || !city.trim()) return;
    const match = query.data?.filter(c => normalize(c.nome) === normalize(city) && validFiscalMunicipality(uf, String(c.id)));
    if (match?.length === 1) onResolve(String(match[0].id));
  }, [query.data, uf, city, municipality]); // eslint-disable-line react-hooks/exhaustive-deps
  const error = query.isError ? "Não foi possível consultar o município. Informe o código IBGE." : !municipality && city.trim() && query.data ? "Cidade não encontrada nesta UF." : undefined;
  return { loading: query.isFetching, error };
}

export function DirectPlaceFields({ value, onChange, disabled }: { value: { uf: string; city: string; municipality: string }; onChange: (patch: Partial<{ uf: string; city: string; municipality: string }>) => void; disabled?: boolean }) {
  const city = useMunicipality(value.uf, value.city, value.municipality, municipality => onChange({ municipality }));
  return <div className="grid gap-3 sm:grid-cols-[5rem_1fr_9rem]">
    <FInput label="UF" required maxLength={2} disabled={disabled} value={value.uf} onChange={(e: { target: { value: string } }) => onChange({ uf: e.target.value.toUpperCase().replace(/[^A-Z]/g, ""), municipality: "" })} />
    <FInput label="Cidade" required maxLength={60} disabled={disabled} value={value.city} error={city.error} onChange={(e: { target: { value: string } }) => onChange({ city: e.target.value, municipality: "" })} />
    <FInput label="Código IBGE" inputMode="numeric" maxLength={7} disabled={disabled} loading={city.loading} value={value.municipality} onChange={(e: { target: { value: string } }) => onChange({ municipality: e.target.value.replace(/\D/g, "") })} />
  </div>;
}

export function DirectAddressFields({ value, onChange, disabled }: { value: DirectAddress; onChange: (next: DirectAddress) => void; disabled?: boolean }) {
  const latest = useRef(value);
  latest.current = value;
  const request = useRef(0);
  const [cep, setCep] = useState({ loading: false, error: "" });
  const patch = (changes: Partial<DirectAddress>) => onChange({ ...latest.current, ...changes });

  async function changeZip(raw: string) {
    const postal_code = formatZipCode(raw);
    patch({ postal_code, municipality: "" });
    const token = ++request.current;
    if (postal_code.replace(/\D/g, "").length !== 8) { setCep({ loading: false, error: "" }); return; }
    setCep({ loading: true, error: "" });
    try {
      const found = await fetchAddressByZipCode(postal_code);
      if (token !== request.current) return;
      if (!found) { setCep({ loading: false, error: "CEP não encontrado. Informe o endereço manualmente." }); return; }
      const current = latest.current;
      patch({ postal_code: found.zip_code, street: found.street || current.street, district: found.neighborhood || current.district, city: found.city || current.city, uf: found.state || current.uf, municipality: "" });
      setCep({ loading: false, error: "" });
    } catch {
      if (token === request.current) setCep({ loading: false, error: "Não foi possível consultar o CEP." });
    }
  }
  const field = (key: "street" | "number" | "district" | "complement", label: string, max: number, required = true) =>
    <FInput label={label} required={required} maxLength={max} disabled={disabled} value={value[key] ?? ""} onChange={(e: { target: { value: string } }) => patch({ [key]: e.target.value })} />;

  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <FInput label="CEP" required inputMode="numeric" disabled={disabled} loading={cep.loading} error={cep.error || undefined} value={value.postal_code} onChange={(e: { target: { value: string } }) => void changeZip(e.target.value)} />
      {field("street", "Logradouro", 60)}
      {field("number", "Número", 30)}
      {field("district", "Bairro", 60)}
      {field("complement", "Complemento", 60, false)}
    </div>
    <DirectPlaceFields value={value} disabled={disabled} onChange={patch} />
  </div>;
}
