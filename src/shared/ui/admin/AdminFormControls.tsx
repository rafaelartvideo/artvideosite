import { LoadingSpinner } from "./AdminLoadingSpinner";
import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Send } from "lucide-react";
import type { CustomerType } from "@/features/customers/domain/customer-form";
import {
  cn,
  formatBrazilianDateInput,
  formatCnpj,
  formatCpf,
  formatCurrency,
  formatPhone,
  formatPhoneInput,
  isValidBrazilianPhone,
  normalizeDecimalInput,
  normalizeIntegerInput,
} from "@/shared/domain/formatters";
import { Switch } from "@/shared/ui/primitives/switch";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/primitives/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/primitives/select";

export const INPUT = "admin-input w-full min-w-0 rounded-lg border border-border bg-input-background px-3 py-2 text-sm text-foreground outline-none motion-interactive placeholder:text-muted-foreground/80 hover:border-primary/30 focus:border-primary focus:bg-card focus:ring-2 focus:ring-primary/20 disabled:cursor-default disabled:opacity-60";
const EMPTY_SELECT_VALUE = "__admin_select_empty__";

// Shared required-field indicator for light and dark themes. Accepts both
// required={true} and legacy labels ending in "*" without doubling the mark.
export function RequiredFieldLabel({ label, required = false }: { label: string; required?: boolean }) {
  const hasAsterisk = /\s*\*$/.test(label);
  return <>{hasAsterisk ? label.replace(/\s*\*$/, "") : label}
    {(required || hasAsterisk) && <span data-admin-required-indicator="true"
      className="ml-0.5 font-black text-red-600 dark:text-red-400" aria-hidden="true">*</span>}
  </>;
}

/** Rótulo reutilizável de campos do CRM; o indicador obrigatório fica vermelho em ambos os temas. */
export function AdminFieldLabel({ label, required = false, htmlFor, className }: {
  label: string;
  required?: boolean;
  htmlFor?: string;
  className?: string;
}) {
  return <label htmlFor={htmlFor}
    className={cn("mb-1.5 block min-w-0 break-words text-[11px] font-bold uppercase tracking-wider text-muted-foreground", className)}>
    <RequiredFieldLabel label={label} required={required} />
  </label>;
}


type AdminSelectOptionBadge = { text: string; description?: string };
type AdminSelectOption = { value: string | number; label: string; badge?: AdminSelectOptionBadge; colorDot?: string | null };

export function AdminSelect({ value, defaultValue, onValueChange, options, disabled, required, name, className, ariaLabel, dropdownClassName, loading = false }: { value?: string | number; defaultValue?: string | number; onValueChange: (value: string) => void; options: AdminSelectOption[]; disabled?: boolean; required?: boolean; name?: string; className?: string; ariaLabel?: string; dropdownClassName?: string; loading?: boolean }) {
  const toSelectValue = (optionValue: unknown) => optionValue === "" || optionValue == null ? EMPTY_SELECT_VALUE : String(optionValue);
  return <Select value={value !== undefined ? toSelectValue(value) : undefined} defaultValue={defaultValue !== undefined ? toSelectValue(defaultValue) : undefined} onValueChange={nextValue => onValueChange(nextValue === EMPTY_SELECT_VALUE ? "" : nextValue)} disabled={disabled || loading} required={required} name={name}>
    <SelectTrigger className={cn(INPUT, "h-auto min-h-10 cursor-default text-left", options.some(option => option.badge || option.colorDot) && "[&>[data-slot=select-value]]:min-w-0 [&>[data-slot=select-value]]:flex-1", className)} aria-label={ariaLabel} loading={loading}><SelectValue /></SelectTrigger>
    <SelectContent position="popper" side="bottom" align="start" sideOffset={4} collisionPadding={8} className={cn("z-[300] max-h-[min(20rem,var(--radix-select-content-available-height))] w-[var(--radix-select-trigger-width)] border-border bg-popover text-popover-foreground shadow-xl", dropdownClassName)}>{options.map(option => <SelectItem key={String(option.value) || EMPTY_SELECT_VALUE} value={toSelectValue(option.value)} textValue={option.label} className="cursor-default focus:bg-primary-soft focus:text-primary">{option.badge || option.colorDot ? <span className={cn("flex min-w-0 max-w-full items-center gap-x-2 gap-y-1", option.badge && "flex-wrap")}>{option.colorDot && <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-foreground/15" style={{ backgroundColor: option.colorDot }} />}<span className="min-w-0 truncate">{option.label}</span>{option.badge && <span title={option.badge.description} className="shrink-0 rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold leading-none text-blue-700 ring-1 ring-inset ring-blue-500/30 dark:text-blue-300">{option.badge.text}</span>}</span> : option.label}</SelectItem>)}</SelectContent>
  </Select>;
}

export function FInput({ label, required, hint, error, disabled = false, loading = false, ...props }: { label?: string; required?: boolean; hint?: string; error?: string; disabled?: boolean; loading?: boolean; [key: string]: any }) {
  const isColorInput = props.type === "color";
  const { className, type, onChange, value, rightAction, rightActionWide = false, rightText, submitAction, onKeyDown, ...restProps } = props;
  // Botão de envio incorporado ao campo, como o do compositor de Atendimentos. Enter envia sem submeter o formulário pai.
  const submitBlocked = Boolean(disabled || submitAction?.disabled || submitAction?.loading);
  const handleKeyDown = submitAction ? (event: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!submitBlocked) submitAction.onClick();
  } : onKeyDown;
  const commonClassName = cn(INPUT, "min-h-10", disabled && "disabled:cursor-default disabled:bg-muted disabled:text-muted-foreground disabled:opacity-65 disabled:hover:bg-muted disabled:focus:ring-0", error && "border-red-500 dark:border-red-400 focus:border-red-500 dark:focus:border-red-400 focus:ring-red-500/40 dark:focus:ring-red-400/40", className);
  const colorText = String(value ?? "");
  const pickerColor = /^#[0-9A-Fa-f]{6}$/.test(colorText.trim()) ? colorText.trim() : "#1032DC";

  return <div className="min-w-0">
    {label && <AdminFieldLabel label={label} required={required} htmlFor={props.id} />}
    {isColorInput ? <div className="flex min-w-0 items-stretch gap-2">
      <input
        aria-invalid={Boolean(error) || undefined}
        className={commonClassName}
        disabled={disabled}
        {...restProps}
        type="text"
        maxLength={7}
        placeholder="#2563EB"
        value={colorText}
        onChange={onChange}
      />
      <input
        type="color"
        aria-label={label ? `Selecionar ${label.toLowerCase()}` : "Selecionar cor"}
        title="Selecionar cor"
        disabled={disabled}
        value={pickerColor}
        onChange={(event) => onChange?.({ target: { value: event.target.value.toUpperCase() } })}
        className="h-10 w-14 shrink-0 cursor-pointer rounded-lg border border-border bg-card p-1 disabled:cursor-default disabled:opacity-60"
      />
    </div> : <div className="relative min-w-0"><input aria-invalid={Boolean(error) || undefined} aria-busy={loading || undefined} className={cn(commonClassName, loading ? cn("pr-12", type === "date" && "[&::-webkit-calendar-picker-indicator]:opacity-0") : rightText ? "pr-[55%]" : submitAction ? "pr-14" : rightAction && (rightActionWide ? "pr-[194px] max-[430px]:pr-[145px]" : "pr-12"))} disabled={disabled} {...restProps} type={type} value={value} onChange={onChange} onKeyDown={handleKeyDown} />{submitAction ? <button type="button" aria-label={submitAction.label} title={submitAction.label} aria-busy={submitAction.loading || undefined} disabled={submitBlocked} onClick={submitAction.onClick} className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-lg border-l border-primary/20 bg-primary text-primary-foreground motion-interactive hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-45">{submitAction.loading ? <LoadingSpinner size="sm" /> : <Send size={18} aria-hidden="true" />}</button> : loading ? <span role="status" aria-label="Consultando" className="pointer-events-none absolute inset-y-0 right-3 flex items-center justify-center text-primary"><LoadingSpinner size="sm" /></span> : rightText ? <span className="pointer-events-none absolute inset-y-0 right-3 flex max-w-[50%] items-center text-xs text-muted-foreground"><span className="truncate" title={rightText}>{rightText}</span></span> : rightAction && <div className="absolute inset-y-0 right-1 flex items-center">{rightAction}</div>}</div>}
    {error ? <p className="mt-1 break-words text-[10px] font-semibold leading-relaxed text-red-600 dark:text-red-400">{error}</p> : (hint || isColorInput) && <p className="mt-1 break-words text-[10px] leading-relaxed text-muted-foreground">{hint || "Digite o HEX ou clique no seletor de cor."}</p>}
  </div>;
}

export function FPhoneInput({
  value, onChange, mobile = false, copyFromPhone, onCopyPhone, copyFromWhatsapp, onCopyWhatsapp, statusAccessory, ...props
}: {
  value: unknown;
  onChange: (event: { target: { value: string } }) => void;
  mobile?: boolean;
  copyFromPhone?: string;
  onCopyPhone?: (phone: string) => void;
  copyFromWhatsapp?: string;
  onCopyWhatsapp?: (whatsapp: string) => void;
  statusAccessory?: React.ReactNode;
  [key: string]: any;
}) {
  // A mesma ação funciona nos dois sentidos. No WhatsApp copiamos o telefone;
  // no Telefone copiamos o WhatsApp, mantendo DDD, máscara e fixos válidos.
  const source = mobile ? copyFromPhone : copyFromWhatsapp;
  const copy = mobile ? onCopyPhone : onCopyWhatsapp;
  const raw = String(source ?? "").replace(/\D/g, "");
  const normalized = raw.startsWith("55") && (raw.length === 12 || raw.length === 13) ? raw.slice(2) : raw;
  const canCopy = isValidBrazilianPhone(normalized);
  const current = String(value ?? "").replace(/\D/g, "");
  const alreadyCopied = canCopy && (current === normalized || current === "55" + normalized);
  const action = copy ? <button
    type="button"
    onClick={() => copy(formatPhone(normalized))}
    disabled={props.disabled || !canCopy || alreadyCopied}
    title={alreadyCopied ? "Números iguais" : mobile ? "Usar telefone como WhatsApp" : "Usar WhatsApp como telefone"}
    aria-label={alreadyCopied ? "Números iguais" : mobile ? "Preencher WhatsApp com o telefone" : "Preencher telefone com o WhatsApp"}
    className="inline-flex h-9 w-9 items-center justify-center rounded-md text-primary hover:bg-primary-soft disabled:cursor-default disabled:text-muted-foreground/60 disabled:hover:bg-transparent"
  >{alreadyCopied ? <Check size={16}/> : <Copy size={16}/>}</button> : undefined;
  const rightAction = statusAccessory ? <div className="flex items-center gap-1">{statusAccessory}{action}</div> : action;
  return <FInput {...props} rightAction={rightAction} rightActionWide={Boolean(statusAccessory)} type="tel" inputMode="tel" autoComplete="tel" maxLength={16}
    placeholder={props.placeholder || (mobile ? "(79) 9 9999-9999" : "(79) 3333-3333")}
    value={formatPhone(value as any)}
    onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({
      target: { value: formatPhoneInput(event.target.value, value as any, event.target.selectionStart) },
    })}
  />;
}

/** Radio buttons usados somente na edicao; a consulta de CPF preenche o genero silenciosamente. */
export function FGenderRadio({ value, onChange, disabled = false, inline = false }: {
  value: "M" | "F" | "I" | ""; onChange: (value: "M" | "F" | "I" | "") => void; disabled?: boolean; inline?: boolean;
}) {
  const options = [
    { value: "M", label: "Masculino" },
    { value: "F", label: "Feminino" },
    { value: "I", label: "Outro / Indefinido" },
    { value: "", label: "Não informado" },
  ] as const;
  return <div className={cn("min-w-0", !inline && "sm:col-span-2")}>
    <AdminFieldLabel label="Gênero"/>
    <RadioGroup value={value || "none"} onValueChange={next => onChange(next === "none" ? "" : next as "M" | "F" | "I")} disabled={disabled}
      className="grid min-h-[42px] grid-cols-2 gap-1.5 rounded-lg border border-border bg-input-background p-1.5 sm:grid-cols-2 xl:grid-cols-4">
      {options.map(option => {
        const checked = (value || "none") === (option.value || "none");
        return <label key={option.value || "none"} className={cn(
          "flex min-w-0 cursor-pointer items-center justify-start gap-1.5 rounded-md border px-2 py-2 text-[11px] font-semibold leading-tight transition-colors",
          "focus-within:ring-2 focus-within:ring-primary/30",
          checked
            ? "border-primary/65 bg-primary/10 text-foreground"
            : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:bg-muted",
          disabled && "cursor-default opacity-60",
        )}>
          <RadioGroupItem value={option.value || "none"}
            className="size-[17px] border-[1.5px] border-slate-400 bg-card text-primary shadow-none data-[state=checked]:border-primary data-[state=checked]:bg-primary/10 dark:border-slate-500 dark:data-[state=checked]:border-blue-400 [&_[data-slot=radio-group-indicator]_svg]:fill-primary dark:[&_[data-slot=radio-group-indicator]_svg]:fill-blue-400"/>
          <span className="min-w-0 break-words">{option.label}</span>
        </label>;
      })}
    </RadioGroup>
  </div>;
}

export function FCpfInput({ value, onChange, ...props }: { value: unknown; onChange: (event: { target: { value: string } }) => void; [key: string]: any }) {
  return <FInput {...props} type="text" inputMode="numeric" autoComplete="off" maxLength={14} placeholder={props.placeholder || "000.000.000-00"} value={formatCpf(String(value ?? ""))} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ target: { value: formatCpf(event.target.value) } })} />;
}

export function FCnpjInput({ value, onChange, ...props }: { value: unknown; onChange: (event: { target: { value: string } }) => void; [key: string]: any }) {
  return <FInput {...props} type="text" inputMode="numeric" autoComplete="off" maxLength={18} placeholder={props.placeholder || "00.000.000/0000-00"} value={formatCnpj(String(value ?? ""))} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ target: { value: formatCnpj(event.target.value) } })} />;
}

export function FEmailInput({ value, onChange, ...props }: { value: unknown; onChange: (event: { target: { value: string } }) => void; [key: string]: any }) {
  return <FInput {...props} type="email" inputMode="email" autoComplete="email" value={String(value ?? "")} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ target: { value: event.target.value.replace(/\s/g, "") } })} />;
}

export function FBrazilianDateInput({ value, onChange, ...props }: { value: unknown; onChange: (event: { target: { value: string } }) => void; [key: string]: any }) {
  return <FInput {...props} type="text" inputMode="numeric" maxLength={10} placeholder={props.placeholder || "dd/mm/aaaa"} value={formatBrazilianDateInput(String(value ?? ""))} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ target: { value: formatBrazilianDateInput(event.target.value) } })} />;
}

export function FIntegerInput({ value, onChange, allowNegative = false, ...props }: { value: unknown; onChange: (event: { target: { value: string } }) => void; allowNegative?: boolean; [key: string]: any }) {
  return <FInput {...props} type="text" inputMode="numeric" value={String(value ?? "")} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ target: { value: normalizeIntegerInput(event.target.value, { allowNegative }) } })} />;
}

export function FDecimalInput({ value, onChange, allowNegative = false, decimalPlaces = 2, ...props }: { value: unknown; onChange: (event: { target: { value: string } }) => void; allowNegative?: boolean; decimalPlaces?: number; [key: string]: any }) {
  const displayValue = String(value ?? "").replace(".", ",");
  return <FInput {...props} type="text" inputMode="decimal" value={displayValue} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ target: { value: normalizeDecimalInput(event.target.value, { allowNegative, decimalPlaces }) } })} />;
}

/** `decimalPlaces` acima de 2 serve a custos unitários (combustível, custo por km), sem arredondar. */
function currencyInputDisplay(value: unknown, decimalPlaces = 2) {
  if (value == null || value === "") return "R$ ";
  const raw = String(value);
  const numericValue = /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : Number(raw.replace(/[^\d-]/g, "")) / 10 ** decimalPlaces;
  if (!Number.isFinite(numericValue)) return "R$ ";
  if (decimalPlaces === 2) return formatCurrency(numericValue, "R$ ");
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: decimalPlaces, maximumFractionDigits: decimalPlaces }).format(numericValue);
}
function currencyInputValue(value: string, allowNegative = false, decimalPlaces = 2) {
  const digits = value.replace(/\D/g, "");
  // Sinal digitado antes dos números não pode se perder.
  if (!digits) return allowNegative && value.includes("-") ? `-${(0).toFixed(decimalPlaces)}` : "";
  const normalized = (Number(digits) / 10 ** decimalPlaces).toFixed(decimalPlaces);
  return allowNegative && value.includes("-") ? `-${normalized}` : normalized;
}
export function FCurrencyInput({ value, onChange, allowNegative = false, decimalPlaces = 2, ...props }: { value: unknown; onChange: (event: { target: { value: string } }) => void; allowNegative?: boolean; decimalPlaces?: number; [key: string]: any }) {
  return <FInput
    {...props}
    type="text"
    inputMode={allowNegative ? "decimal" : "numeric"}
    value={currencyInputDisplay(value, decimalPlaces)}
    onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
      const typed = event.target.value;
      // Apagar até sobrar só zeros limpa o campo: "R$ 0,00" não vira um valor informado.
      const erased = typed.length < currencyInputDisplay(value, decimalPlaces).length && !/[1-9]/.test(typed);
      onChange({ target: { value: erased ? "" : currencyInputValue(typed, allowNegative, decimalPlaces) } });
    }}
  />;
}

function hoursInputDisplay(value: unknown) {
  if (value == null || value === "") return "";
  const numericHours = Number(value);
  if (!Number.isFinite(numericHours) || numericHours < 0) return "";
  const totalMinutes = Math.round(numericHours * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}
function normalizeHoursInputText(value: string) {
  const raw = String(value ?? "").replace(/[^\d:]/g, "");
  if (!raw.includes(":")) return raw.replace(/:/g, "");
  const [hoursPart = "", ...minuteParts] = raw.split(":");
  const hours = hoursPart.replace(/\D/g, "");
  const minutes = minuteParts.join("").replace(/\D/g, "").slice(0, 2);
  if (minutes && Number(minutes) > 59) return null;
  return `${hours}:${minutes}`;
}
function hoursInputValue(value: string) {
  const normalized = normalizeHoursInputText(value);
  if (normalized == null || normalized === "") return normalized === "" ? "" : null;
  if (!normalized.includes(":")) {
    const hours = Number(normalized);
    return Number.isFinite(hours) && hours >= 0 ? String(hours) : null;
  }
  const [hoursText = "", minutesText = ""] = normalized.split(":");
  const hours = Number(hoursText || 0);
  const minutes = Number(minutesText || 0);
  if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(minutes) || minutes < 0 || minutes > 59) return null;
  return String(hours + minutes / 60);
}
export function FHoursInput({ value, onChange, ...props }: { value: unknown; onChange: (event: { target: { value: string } }) => void; [key: string]: any }) {
  const [draft, setDraft] = useState(() => hoursInputDisplay(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(hoursInputDisplay(value));
  }, [value]);

  return <FInput
    {...props}
    type="text"
    inputMode="numeric"
    placeholder={props.placeholder || "00:00"}
    value={draft}
    onFocus={(event: React.FocusEvent<HTMLInputElement>) => {
      focused.current = true;
      props.onFocus?.(event);
    }}
    onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
      const nextDraft = normalizeHoursInputText(event.target.value);
      if (nextDraft == null) return;
      setDraft(nextDraft);
      const nextValue = hoursInputValue(nextDraft);
      if (nextValue != null) onChange({ target: { value: nextValue } });
    }}
    onBlur={(event: React.FocusEvent<HTMLInputElement>) => {
      focused.current = false;
      const parsed = hoursInputValue(draft);
      const committed = parsed == null ? String(value ?? "") : parsed;
      setDraft(hoursInputDisplay(committed));
      if (parsed != null) onChange({ target: { value: parsed } });
      props.onBlur?.(event);
    }}
  />;
}

export function CustomerTypeToggle({ value, onChange, disabled = false }: { value: CustomerType; onChange: (value: CustomerType) => void; disabled?: boolean }) {
  return <div className="min-w-0 sm:col-span-2">
    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Tipo de cliente</label>
    <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-border bg-card">
      {([{ value: "PF", label: "PESSOA FÍSICA" }, { value: "PJ", label: "PESSOA JURÍDICA" }] as const).map((option, index) => (
        <button key={option.value} type="button" disabled={disabled} onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={cn(
            "relative min-w-0 border-0 px-3 py-2.5 text-xs font-black tracking-wide transition-colors focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary",
            index === 0 ? "rounded-l-[7px] border-r border-r-border" : "rounded-r-[7px]",
            value === option.value
              ? "bg-primary-soft text-primary ring-1 ring-inset ring-primary"
              : "bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
            disabled && "opacity-70",
          )}>{option.label}</button>
      ))}
    </div>
  </div>;
}

export function FTextarea({ label, rows = 3, error, ...props }: { label?: string; rows?: number; error?: string; [key: string]: any }) { return <div className="min-w-0">{label && <AdminFieldLabel label={label} required={Boolean(props.required)} htmlFor={props.id} />}<textarea aria-invalid={Boolean(error) || undefined} rows={rows} className={cn(INPUT, "resize-none", error && "border-red-500 dark:border-red-400 focus:border-red-500 dark:focus:border-red-400 focus:ring-red-500/40 dark:focus:ring-red-400/40")} {...props} />{error && <p className="mt-1 break-words text-[10px] font-semibold leading-relaxed text-red-600 dark:text-red-400">{error}</p>}</div>; }

export function FSelect({ label, options, error, loading = false, ...props }: { label?: string; options: (AdminSelectOption & { value: string })[]; error?: string; loading?: boolean; [key: string]: any }) { const { value, defaultValue, onChange, disabled, required, name, className } = props; return <div className="min-w-0">{label && <AdminFieldLabel label={label} required={required} />}<AdminSelect value={value} defaultValue={defaultValue} onValueChange={nextValue => onChange?.({ target: { value: nextValue } })} options={options} disabled={disabled} loading={loading} required={required} name={name} className={cn(error && "border-red-500 dark:border-red-400 focus:ring-red-500/40 dark:focus:ring-red-400/40", className)} ariaLabel={label} />{error && <p className="mt-1 break-words text-[10px] font-semibold leading-relaxed text-red-600 dark:text-red-400">{error}</p>}</div>; }

export function FToggle({ label, description, checked, onChange, disabled = false }: { label: string; description?: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <label className={cn("flex min-w-0 items-center gap-3 text-left", disabled ? "cursor-default opacity-65" : "cursor-default")}><Switch disabled={disabled} checked={checked} onCheckedChange={onChange} className="h-6 w-11 shrink-0 data-[state=checked]:bg-primary data-[state=unchecked]:bg-[#0d1b2e]/20" /><div className="min-w-0"><span className="break-words text-sm font-semibold text-foreground">{label}</span>{description && <p className="mt-0.5 break-words text-xs leading-relaxed text-muted-foreground">{description}</p>}</div></label>;
}
