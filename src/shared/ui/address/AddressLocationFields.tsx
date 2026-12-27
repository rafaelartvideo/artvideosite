import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { CatalogCombobox, normalizeCatalogValue } from "@/shared/ui/admin/CatalogCombobox";
import type { CustomerAddressFieldErrors } from "@/lib/address";

const states = [
  ["AC","Acre"],["AL","Alagoas"],["AP","Amapá"],["AM","Amazonas"],["BA","Bahia"],["CE","Ceará"],
  ["DF","Distrito Federal"],["ES","Espírito Santo"],["GO","Goiás"],["MA","Maranhão"],["MT","Mato Grosso"],
  ["MS","Mato Grosso do Sul"],["MG","Minas Gerais"],["PA","Pará"],["PB","Paraíba"],["PR","Paraná"],
  ["PE","Pernambuco"],["PI","Piauí"],["RJ","Rio de Janeiro"],["RN","Rio Grande do Norte"],
  ["RS","Rio Grande do Sul"],["RO","Rondônia"],["RR","Roraima"],["SC","Santa Catarina"],
  ["SP","São Paulo"],["SE","Sergipe"],["TO","Tocantins"],
].map(([id, name]) => ({id, name: id + " — " + name, meta: name}));

function ufOf(value: string) {
  const normalized = normalizeCatalogValue(value);
  return states.find(item => [item.id, item.meta, item.name].some(text => normalizeCatalogValue(text) === normalized))?.id || "";
}

function textOptions(values: string[]) {
  const options = new Map<string, {id: string; name: string}>();
  for (const name of values) {
    const id = normalizeCatalogValue(name);
    if (id && !options.has(id)) options.set(id, {id, name: name.trim()});
  }
  return [...options.values()];
}

type Location = {state: string; city: string; neighborhood: string};

/** Shared, optional suggestions; manual values remain valid when a service is unavailable. */
export function AddressLocationFields({value,onChange,disabled=false,required=false,neighborhoodRequired=required,errors={},inputClassName}: {
  value: Location;
  onChange: (value: Location) => void;
  disabled?: boolean;
  required?: boolean;
  neighborhoodRequired?: boolean;
  errors?: CustomerAddressFieldErrors;
  inputClassName?: string;
}) {
  const {activeOrganizationId} = useAuth();
  const uf = ufOf(value.state);
  const city = value.city.trim();
  const [settledCity,setSettledCity] = useState(city);
  useEffect(() => {
    const timer = setTimeout(() => setSettledCity(city), 350);
    return () => clearTimeout(timer);
  }, [city]);
  const cities = useQuery({
    queryKey: ["address-locations","ibge-cities",uf],
    enabled: Boolean(uf) && !disabled,
    staleTime: 24 * 60 * 60 * 1000,
    retry: false,
    queryFn: async ({signal}) => {
      const response = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios?orderBy=nome`, {signal});
      if (!response.ok) throw new Error("Não foi possível carregar cidades.");
      const data = await response.json();
      return Array.isArray(data) ? data.map(row => String(row.nome || "")).filter(Boolean) as string[] : [];
    },
  });
  // Only neighborhood names, within the current tenant and existing customer-address RLS.
  // Do not load any personal customer details or depend on orders permissions.
  const neighborhoods = useQuery({
    queryKey: ["address-locations",activeOrganizationId,"neighborhoods",uf,city],
    enabled: Boolean(activeOrganizationId && uf && city && settledCity === city) && !disabled,
    retry: false,
    staleTime: 2 * 60 * 1000,
    queryFn: async ({signal}) => {
      const {data,error} = await supabase.from("customer_addresses").select("neighborhood")
        .eq("organization_id",activeOrganizationId!).eq("state",uf).eq("city",city)
        .not("neighborhood","is",null).limit(1000).abortSignal(signal);
      if (error) throw error;
      return (data || []).map(row => String(row.neighborhood || ""));
    },
  });
  const cityOptions = textOptions([...(cities.data || []),value.city]);
  const neighborhoodOptions = textOptions(["Zona rural",...(neighborhoods.data || []),value.neighborhood]);
  const changeState = (state: string) => {
    if (state === uf) {
      if (value.state !== state) onChange({...value,state});
      return;
    }
    onChange({state,city:"",neighborhood:""});
  };
  const changeCity = (next: string) => {
    if (next === value.city) return;
    onChange({...value,city:next,neighborhood:""});
  };
  return <>
    <CatalogCombobox label="Estado (UF)" required={required} error={errors.state}
      value={states.find(item=>item.id===uf)?.name || value.state} selectedId={uf}
      options={states} selectionOnly allowClear={!required} allowCreate={false}
      disabled={disabled} placeholder="Digite ou selecione..." inputClassName={inputClassName}
      onChange={()=>{}} onSelect={option=>changeState(option?.id || "")}/>
    <CatalogCombobox label="Cidade" required={required} error={errors.city}
      value={value.city} selectedId={normalizeCatalogValue(value.city)} options={cityOptions}
      freeText allowCreate={false} disabled={disabled || !uf} inputClassName={inputClassName}
      placeholder={uf ? "Digite ou selecione..." : "Selecione o estado"}
      emptyText={cities.isFetching ? "Consultando cidades..." : "Digite a cidade manualmente."}
      onSelect={()=>{}} onChange={changeCity}/>
    <CatalogCombobox label="Bairro" required={neighborhoodRequired} error={errors.neighborhood}
      value={value.neighborhood} selectedId={normalizeCatalogValue(value.neighborhood)} options={neighborhoodOptions}
      freeText allowCreate={false} disabled={disabled} inputClassName={inputClassName}
      placeholder="Digite ou selecione..." emptyText="Digite o bairro manualmente."
      onSelect={()=>{}} onChange={neighborhood=>onChange({...value,neighborhood})}/>
  </>;
}
