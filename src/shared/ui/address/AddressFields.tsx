import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import {
  emptyAddress, fetchAddressByZipCode, formatZipCode,
  type Address, type CustomerAddressField, type CustomerAddressFieldErrors,
} from "@/lib/address";

export function AddressFields({
  value,
  onChange,
  inputClassName,
  labelClassName = "text-xs font-bold text-[#5a6a82] uppercase tracking-wide",
  twoColumns = false,
  required = false,
  errors = {},
  disabled = false,
  lookupInitialZip = true,
}: {
  value: Address;
  onChange: (value: Address) => void;
  inputClassName: string;
  labelClassName?: string;
  twoColumns?: boolean;
  required?: boolean;
  errors?: CustomerAddressFieldErrors;
  disabled?: boolean;
  lookupInitialZip?: boolean;
}) {
  const [loadingZip, setLoadingZip] = useState(false);
  const [zipError, setZipError] = useState("");
  const latest = useRef({value,onChange});
  latest.current = {value,onChange};
  const initialZip = useRef(value.zip_code.replace(/\D/g, ""));
  const zipEdited = useRef(false);

  useEffect(() => {
    const zipCode = value.zip_code.replace(/\D/g, "");
    setLoadingZip(false);
    setZipError("");
    if (zipCode !== initialZip.current) zipEdited.current = true;
    if (zipCode.length !== 8 || disabled || (!lookupInitialZip && !zipEdited.current)) return;
    let active = true;
    setLoadingZip(true);
    setZipError("");
    fetchAddressByZipCode(zipCode)
      .then((address) => {
        if (!active || latest.current.value.zip_code.replace(/\D/g, "") !== zipCode) return;
        if (!address) {setZipError("CEP não encontrado. Preencha o endereço manualmente.");return;}
        // Preserve fields typed while the request was running. A generic CEP
        // can fill city/UF even when no street or neighborhood is returned.
        const current=latest.current.value;
        const next={...current};
        for(const key of ["street","neighborhood","city","state"] as const){
          if(current[key]===value[key] && address[key]) next[key]=address[key]!;
        }
        latest.current.onChange(next);
      })
      .catch(() => { if (active) setZipError("Não foi possível consultar este CEP."); })
      .finally(() => { if (active) setLoadingZip(false); });
    return () => { active = false; };
  }, [value.zip_code,disabled,lookupInitialZip]);

  const update = (key: keyof Address, nextValue: string) => onChange({ ...value, [key]: nextValue });
  const label = (title: string, key: keyof Address) => <label className={`${labelClassName} mb-1.5 block`}>
    {title}{required && key !== "complement" && <span className="ml-0.5 text-red-600 dark:text-red-400" aria-hidden="true">*</span>}
  </label>;
  const errorText = (key: keyof Address) => {
    const message = errors[key as CustomerAddressField];
    return message ? <p className="mt-1 text-[10px] font-semibold text-red-600" role="alert">{message}</p> : null;
  };
  const field = (key: keyof Address, title: string, className = "") => (
    <div className={className || "min-w-0"}>
      {label(title, key)}
      <input
        className={inputClassName}
        value={value[key] || ""}
        aria-invalid={Boolean(errors[key as CustomerAddressField]) || undefined}
        onChange={(event) => update(key, event.target.value)}
        disabled={disabled}
        required={required && key !== "complement"}
        autoComplete="off"
      />
      {errorText(key)}
    </div>
  );
  const zipField = <div className="min-w-0">
    {label("CEP", "zip_code")}
    <div className="relative min-w-0">
    <input
      className={`${inputClassName}${loadingZip ? " pr-10" : ""}`}
      aria-busy={loadingZip}
      value={value.zip_code}
      aria-invalid={Boolean(errors.zip_code) || undefined}
      disabled={disabled}
      required={required}
      inputMode="numeric"
      maxLength={9}
      placeholder="00000-000"
      onChange={(event) => update("zip_code", formatZipCode(event.target.value))}
      autoComplete="postal-code"
    />
    {loadingZip && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-primary" role="status" aria-label="Consultando CEP"><LoaderCircle size={16} className="animate-spin" aria-hidden="true"/></span>}
    </div>
    {zipError && <p className="mt-1 text-[10px] text-amber-700">{zipError}</p>}
    {errorText("zip_code")}
  </div>;

  if (twoColumns) return <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
    {zipField}
    {field("street", "Rua / Logradouro", "min-w-0")}
    {field("number", "Número", "min-w-0")}
    {field("complement", "Complemento", "min-w-0")}
    {field("neighborhood", "Bairro", "min-w-0")}
    {field("city", "Cidade", "min-w-0")}
    {field("state", "Estado (UF)", "min-w-0 sm:col-span-2")}
  </div>;

  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      {zipField}
      {field("number", "Número")}
    </div>
    {field("street", "Rua / Logradouro")}
    <div className="grid gap-4 sm:grid-cols-2">
      {field("complement", "Complemento")}
      {field("neighborhood", "Bairro")}
      {field("city", "Cidade")}
      {field("state", "Estado (UF)")}
    </div>
  </div>;
}

export function normalizeAddress(value?: Partial<Address> | null): Address {
  return { ...emptyAddress, ...(value || {}) };
}
