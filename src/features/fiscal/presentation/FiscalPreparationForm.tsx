import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AdminButton, AdminDialog, Section } from "@/shared/ui/admin/AdminLayout";
import { FSelect, FInput } from "@/shared/ui/admin/AdminFormControls";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { fieldOptions, validateGuidedForm, visibleFields } from "../../../../supabase/functions/_shared/fiscal/guided-form.mjs";

type Options = Record<string, string>;
export type GuidedField = { name: string; label: string; type: "text" | "select" | "rate" | "date" | "checkbox"; step: number; group?: string; required?: boolean; help?: string; maxLength?: number; inputMode?: "numeric"; wide?: boolean; locked?: boolean; options?: Options; optionsBy?: { field: string; map: Record<string, Options>; fallback?: Options }; suggestFrom?: string };
export type PreparationForm = { model: "55" | "65" | "57" | "NFSE"; version: number; definition: { steps: { title: string; intro: string }[]; derived: unknown[]; fields: GuidedField[] }; values: Record<string, string | boolean>; today: string | null; warnings: string[] };
export class PreparationSaveError extends Error {
  constructor(message: string, readonly fieldMessages: Record<string, string> = {}) { super(message); }
}

// Ao criar outro perfil, a tributação do produto anterior nunca é reaproveitada.
const KEPT_ON_NEW_PROFILE = ["operation_kind", "recipient_kind", "final_consumer", "payment_policy"];

export function FiscalPreparationForm({ form, environment, newProfile, onSave, onClose, inline = false, actionTarget }: {
  form: PreparationForm;
  environment: 1 | 2;
  newProfile: boolean;
  inline?: boolean;
  actionTarget?: HTMLElement | null;
  onSave: (values: Record<string, string | boolean>) => Promise<void>;
  onClose: () => void;
}) {
  const { definition } = form;
  const [values, setValues] = useState(() => {
    const initial = { ...form.values };
    if (newProfile) for (const field of definition.fields) if ((field.step === 1 || field.step === 2) && !KEPT_ON_NEW_PROFILE.includes(field.name)) initial[field.name] = "";
    return initial;
  });
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const inlineRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(inline)inlineRef.current?.scrollIntoView({block:"start",behavior:"smooth"});},[inline,step]);
  const visible = visibleFields(definition, values) as GuidedField[];
  const last = definition.steps.length - 1;
  const environmentName = environment === 1 ? "PRODUÇÃO" : "homologação";

  function change(field: GuidedField, value: string | boolean) {
    setValues(current => {
      const next = { ...current, [field.name]: value };
      // Alterar um dado desmarca as confirmações já feitas.
      if (field.type !== "checkbox") for (const f of definition.fields) if (f.type === "checkbox") next[f.name] = false;
      for (const f of definition.fields) {
        if (!f.optionsBy || f.name === field.name) continue;
        const allowed = Object.keys(fieldOptions(f, next));
        if (allowed.length === 1) next[f.name] = allowed[0];
        else if (next[f.name] && !allowed.includes(String(next[f.name]))) next[f.name] = "";
      }
      for (const f of definition.fields) {
        if (f.suggestFrom !== field.name || typeof value !== "string") continue;
        const source = definition.fields.find(x => x.name === field.name);
        const label = source ? (fieldOptions(source, next) as Options)[value] : undefined;
        if (label) next[f.name] = label.split(" — ").slice(1).join(" — ").toUpperCase().slice(0, 60);
      }
      return next;
    });
    setChanged(true); setFailure("");
    setErrors(current => { const { [field.name]: _removed, ...rest } = current; return rest; });
  }
  function next() {
    const found = validateGuidedForm(definition, values, { today: form.today, step }) as Record<string, string>;
    setErrors(found);
    if (!Object.keys(found).length) setStep(step + 1);
  }
  function showErrors(found: Record<string, string>) {
    setErrors(found);
    const first = definition.fields.find(f => found[f.name]);
    if (first) setStep(first.step);
  }
  async function save() {
    if (busy) return;
    const found = validateGuidedForm(definition, values, { today: form.today }) as Record<string, string>;
    if (Object.keys(found).length) { showErrors(found); return; }
    const numbering = values.series ? "\n\nSérie " + values.series + " · próximo número " + values.next_number + "." : "";
    if (!window.confirm("Salvar esta configuração fiscal em " + environmentName + "? Nenhuma nota será emitida." + numbering)) return;
    setBusy(true); setFailure("");
    try { await onSave(values); }
    catch (error) {
      if (error instanceof PreparationSaveError) {
        const known = Object.fromEntries(Object.entries(error.fieldMessages).filter(([name]) => definition.fields.some(f => f.name === name)));
        if (Object.keys(known).length) { showErrors(known); return; }
      }
      setFailure(error instanceof Error ? error.message : "Gravação não confirmada. Consulte antes de repetir.");
    } finally { setBusy(false); }
  }
  function close() {
    if (busy || changed && !window.confirm("Sair sem salvar esta configuração?")) return;
    onClose();
  }

  const fields = visible.filter(f => f.step === step);
  const groups = [...new Set(fields.map(f => f.group ?? ""))];
  const render = (field: GuidedField) => {
    const error = errors[field.name];
    const id = "fiscal-preparation-" + field.name;
    const span = (field.wide && field.name !== "origin") || field.type === "checkbox" ? "min-w-0 sm:col-span-2" : "min-w-0";
    if (field.type === "checkbox") return <div key={field.name} className={span}>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={values[field.name] === true} disabled={busy} onChange={e => change(field, e.target.checked)} /><span>{field.label}</span></label>
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
    </div>;
    const value = String(values[field.name] ?? "");
    if (field.type === "select") return <div key={field.name} className={span}>
      <FSelect label={field.label} required={field.required} value={value} disabled={busy||field.locked} error={error} onChange={(e:{target:{value:string}})=>change(field,e.target.value)} options={[{value:"",label:"Selecione"},...Object.entries(fieldOptions(field,values) as Options).map(([value,label])=>({value,label}))]}/>
      {!error&&field.help&&<p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{field.help}</p>}
    </div>;
    return <div key={field.name} className={span}>
      <FInput id={id} label={field.label} required={field.required} hint={field.help} error={error} type={field.type === "date" ? "date" : "text"} inputMode={field.type === "rate" ? "decimal" : field.inputMode} maxLength={field.maxLength} autoComplete="off" value={value} disabled={busy || field.locked} onChange={(e: { target: { value: string } }) => change(field, e.target.value)} />
    </div>;
  };

  const title=form.model==="55"?(newProfile?"Novo perfil de produto":"Editar preparação da NF-e"):form.model==="65"?"Preparação da NFC-e":form.model==="57"?"Preparação do CT-e":"Preparação da NFS-e";
  const actions=<div className="flex w-full flex-wrap items-center justify-between gap-2">
    <AdminButton variant="secondary" disabled={busy} onClick={close}><X size={16}/> Cancelar</AdminButton>
    <div className="flex gap-2">
      {step>0&&<AdminButton variant="secondary" disabled={busy} onClick={()=>{setStep(step-1);setErrors({});}}><ArrowLeft size={16}/> Anterior</AdminButton>}
      {step<last?<AdminButton variant="primary" disabled={busy} onClick={next}>Próximo <ArrowRight size={16}/></AdminButton>:<AdminButton variant="primary" loading={busy} disabled={busy} onClick={()=>void save()}><Check size={16}/> Salvar configuração</AdminButton>}
    </div>
  </div>;
  const body=(
    <div className="space-y-4">
      {/* Em telas estreitas os títulos não cabem lado a lado: a navegação é pelos botões do rodapé. */}
      <p className="text-sm font-semibold sm:hidden">Etapa {step + 1} de {definition.steps.length} · {definition.steps[step]?.title}</p>
      <div className="hidden sm:block">
        <AdminSubsectionTabs ariaLabel="Etapas da preparação" value={String(step)} items={definition.steps.map((s,i)=>({id:String(i),label:s.title,disabled:busy||i>step+1}))} onChange={v=>{const target=Number(v);if(target<=step){setStep(target);setErrors({});}else if(target===step+1)next();}}/>
      </div>
      {step === 0 && form.warnings.map(warning => <p key={warning} role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">{warning}</p>)}
      {groups.map(group => {const grid=<div className="grid items-start gap-x-4 gap-y-3 sm:grid-cols-2">{fields.filter(f => (f.group ?? "") === group).map(render)}</div>;return group&&group!==definition.steps[step]?.title?<Section key={group} title={group} className="!shadow-none">{grid}</Section>:<div key={group}>{grid}</div>;})}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
    </div>
  );
  if(inline)return <div ref={inlineRef} className="scroll-mt-4 space-y-4 border-t border-border pt-4"><h3 className="text-base font-semibold">{title}</h3>{body}{actionTarget?createPortal(actions,actionTarget):<div className="sticky bottom-0 z-20 border-t border-border bg-card py-3">{actions}</div>}</div>;
  return <AdminDialog open nestedScrollAssist minimizable={false} closable={!busy} onClose={close} className="max-w-3xl h-[min(760px,calc(100dvh-1.5rem))]" title={title} description={environment===1?"Produção: configuração de notas com validade fiscal.":"Homologação: somente notas de teste."} footer={actions}>{body}</AdminDialog>;
}
