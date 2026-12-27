import { completeServiceAddress } from "../domain/order-automatic-flow.mjs";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  fetchAddressByZipCode,
  formatZipCode,
  type Address,
} from "@/lib/address";

export type IbgeState = { sigla: string; nome: string };
type IbgeCity = { nome: string };

const FALLBACK_STATES: IbgeState[] = [
  { sigla: "AC", nome: "Acre" }, { sigla: "AL", nome: "Alagoas" },
  { sigla: "AP", nome: "Amapá" }, { sigla: "AM", nome: "Amazonas" },
  { sigla: "BA", nome: "Bahia" }, { sigla: "CE", nome: "Ceará" },
  { sigla: "DF", nome: "Distrito Federal" }, { sigla: "ES", nome: "Espírito Santo" },
  { sigla: "GO", nome: "Goiás" }, { sigla: "MA", nome: "Maranhão" },
  { sigla: "MT", nome: "Mato Grosso" }, { sigla: "MS", nome: "Mato Grosso do Sul" },
  { sigla: "MG", nome: "Minas Gerais" }, { sigla: "PA", nome: "Pará" },
  { sigla: "PB", nome: "Paraíba" }, { sigla: "PR", nome: "Paraná" },
  { sigla: "PE", nome: "Pernambuco" }, { sigla: "PI", nome: "Piauí" },
  { sigla: "RJ", nome: "Rio de Janeiro" }, { sigla: "RN", nome: "Rio Grande do Norte" },
  { sigla: "RS", nome: "Rio Grande do Sul" }, { sigla: "RO", nome: "Rondônia" },
  { sigla: "RR", nome: "Roraima" }, { sigla: "SC", nome: "Santa Catarina" },
  { sigla: "SP", nome: "São Paulo" }, { sigla: "SE", nome: "Sergipe" },
  { sigla: "TO", nome: "Tocantins" },
];

let cachedIbgeStates: IbgeState[] = FALLBACK_STATES;
let ibgeStatesRequest: Promise<IbgeState[]> | null = null;

const normalizeDigits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const normalizeLookup = (value: unknown) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

export function useOrderServiceAddress({
  form,
  setForm,
  selectedCustomer,
}: {
  form: Record<string, any>;
  setForm: Dispatch<SetStateAction<any>>;
  selectedCustomer: any;
}) {
  const [serviceUseCustomerAddress, setServiceUseCustomerAddress] = useState(false);
  const [serviceCustomerAddressOverride, setServiceCustomerAddressOverride] = useState(false);
  const [serviceAddressMessage, setServiceAddressMessage] = useState("");
  const [ibgeStates, setIbgeStates] = useState<IbgeState[]>(() => cachedIbgeStates);
  // Estados locais já disponíveis: o filtro nunca entra em loading.
  const ibgeStatesLoading = false;
  const [ibgeCities, setIbgeCities] = useState<IbgeCity[]>([]);
  const [ibgeCitiesLoading, setIbgeCitiesLoading] = useState(false);
  const [serviceZipLoading, setServiceZipLoading] = useState(false);
  const citiesCacheRef = useRef<Record<string, IbgeCity[]>>({});
  const citiesRequestRef = useRef(0);
  const zipRequestRef = useRef(0);

  const updateFields = (fields: Record<string, unknown>) => {
    setForm((current: any) => ({ ...current, ...fields }));
  };

  const customerAddresses = ((selectedCustomer?.addresses || []) as Address[]).filter(Boolean);
  const selectedServiceAddress =
    customerAddresses.find(address => address.id && address.id === form.service_customer_address_id) ||
    customerAddresses.find(address => address.is_default && completeServiceAddress(address)) ||
    customerAddresses.find(completeServiceAddress) ||
    customerAddresses.find(address => address.is_default) ||
    customerAddresses[0] ||
    null;

  const serviceAddressPreview: Address | null = serviceUseCustomerAddress
    ? serviceCustomerAddressOverride
      ? selectedServiceAddress
      : {
          id: form.service_customer_address_id || undefined,
          zip_code: form.service_zip_code,
          state: form.service_state,
          city: form.service_city,
          neighborhood: form.service_neighborhood,
          street: form.service_street,
          number: form.service_number,
          complement: form.service_complement,
        }
    : null;

  const clearServiceAddress = () => {
    updateFields({
      service_customer_address_id: "",
      service_zip_code: "",
      service_state: "",
      service_city: "",
      service_neighborhood: "",
      service_street: "",
      service_number: "",
      service_complement: "",
    });
  };

  const loadIbgeCities = async (state: string, preferredCity?: string) => {
    const uf = state.trim().toUpperCase();
    const requestId = ++citiesRequestRef.current;
    if (!uf) {
      setIbgeCities([]);
      setIbgeCitiesLoading(false);
      return [];
    }
    const cached = citiesCacheRef.current[uf];
    if (cached) {
      setIbgeCities(cached);
      setIbgeCitiesLoading(false);
      if (preferredCity) {
        const officialCity = cached.find(city => normalizeLookup(city.nome) === normalizeLookup(preferredCity));
        if (officialCity) updateFields({ service_city: officialCity.nome });
      }
      return cached;
    }

    setIbgeCities([]);
    setIbgeCitiesLoading(true);
    try {
      const response = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios?orderBy=nome`, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error("Falha ao carregar cidades.");
      const cities = await response.json() as IbgeCity[];
      if (requestId !== citiesRequestRef.current) return [];
      citiesCacheRef.current[uf] = cities;
      setIbgeCities(cities);
      if (preferredCity) {
        const officialCity = cities.find(city => normalizeLookup(city.nome) === normalizeLookup(preferredCity));
        if (officialCity) updateFields({ service_city: officialCity.nome });
      }
      return cities;
    } catch {
      if (requestId === citiesRequestRef.current) setIbgeCities([]);
      return [];
    } finally {
      if (requestId === citiesRequestRef.current) setIbgeCitiesLoading(false);
    }
  };

  const copyCustomerAddressToForm = (address: Address | null) => {
    updateFields({
      service_customer_address_id: address?.id || "",
      service_zip_code: address?.zip_code || "",
      service_state: address?.state || "",
      service_city: address?.city || "",
      service_neighborhood: address?.neighborhood || "",
      service_street: address?.street || "",
      service_number: address?.number || "",
      service_complement: address?.complement || "",
    });
    if (address?.state) void loadIbgeCities(address.state, address.city);
  };

  const selectServiceAddress = (address: Address) => {
    setServiceUseCustomerAddress(true);
    setServiceCustomerAddressOverride(true);
    setServiceAddressMessage("");
    copyCustomerAddressToForm(address);
  };

  const resetServiceAddressState = () => {
    setServiceUseCustomerAddress(false);
    setServiceCustomerAddressOverride(false);
    setServiceAddressMessage("");
    setIbgeCities([]);
  };

  const hydrateServiceAddress = ({
    useCustomerAddress,
    state,
    city,
  }: {
    useCustomerAddress: boolean;
    state?: string;
    city?: string;
  }) => {
    setServiceUseCustomerAddress(useCustomerAddress);
    setServiceCustomerAddressOverride(false);
    setServiceAddressMessage("");
    setIbgeCities([]);
    if (state) void loadIbgeCities(state, city);
  };

  useEffect(() => {
    let active = true;
    // Os 27 estados já estão disponíveis localmente: nunca bloquear o filtro
    // com loading, nem disparar a mesma chamada do IBGE a cada visita.
    if (!ibgeStatesRequest) {
      ibgeStatesRequest = fetch("https://servicodados.ibge.gov.br/api/v1/localidades/estados?orderBy=nome")
        .then(response => response.ok ? response.json() as Promise<IbgeState[]> : FALLBACK_STATES)
        .then(states => {
          cachedIbgeStates = states.length === 27 ? states : FALLBACK_STATES;
          return cachedIbgeStates;
        })
        .catch(() => FALLBACK_STATES);
    }
    void ibgeStatesRequest.then(states => { if (active) setIbgeStates(states); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (form.order_type !== "external" || serviceUseCustomerAddress || normalizeDigits(form.service_zip_code).length !== 8) { setServiceZipLoading(false); return; }

    const requestId = ++zipRequestRef.current;
    setServiceAddressMessage("");
    const zipCode = formatZipCode(form.service_zip_code);
    setServiceZipLoading(true);
    fetchAddressByZipCode(zipCode)
      .then(async address => {
        if (requestId !== zipRequestRef.current) return;
        setServiceZipLoading(false);
        if (!address) {
          setServiceAddressMessage("CEP não encontrado. Verifique ou preencha o endereço manualmente.");
          return;
        }
        const uf = String(address.state || "").trim().toUpperCase();
        const city = String(address.city || "").trim();
        // ViaCEP identifies municipality and UF independently of logradouro.
        // The IBGE list is a convenience, not a prerequisite for filling them.
        updateFields({
          ...(uf ? {service_state:uf} : {}),
          ...(city ? {service_city:city} : {}),
          ...(address.neighborhood ? {service_neighborhood:address.neighborhood} : {}),
          ...(address.street ? {service_street:address.street} : {}),
        });
        const cities = uf ? await loadIbgeCities(uf) : [];
        if (requestId !== zipRequestRef.current) return;
        const officialCity = cities.find(item => normalizeLookup(item.nome) === normalizeLookup(city));
        if (officialCity && officialCity.nome !== city) {
          setForm((current:any) => current.service_state===uf && current.service_city===city &&
            normalizeDigits(current.service_zip_code)===normalizeDigits(zipCode)
            ? {...current,service_city:officialCity.nome} : current);
        }
        setServiceAddressMessage("");
      })
      .catch(() => {
        if (requestId === zipRequestRef.current) setServiceAddressMessage("Não foi possível consultar o CEP agora. Preencha o endereço manualmente.");
      })
      .finally(() => { if (requestId === zipRequestRef.current) setServiceZipLoading(false); });

    return () => { zipRequestRef.current += 1; };
  }, [form.order_type, form.service_zip_code, serviceUseCustomerAddress]);

  return {
    serviceUseCustomerAddress,
    setServiceUseCustomerAddress,
    serviceCustomerAddressOverride,
    setServiceCustomerAddressOverride,
    serviceAddressMessage,
    setServiceAddressMessage,
    ibgeStates,
    ibgeStatesLoading,
    ibgeCities,
    ibgeCitiesLoading,
    serviceZipLoading,
    customerAddresses,
    selectedServiceAddress,
    serviceAddressPreview,
    clearServiceAddress,
    copyCustomerAddressToForm,
    selectServiceAddress,
    loadIbgeCities,
    resetServiceAddressState,
    hydrateServiceAddress,
  };
}
