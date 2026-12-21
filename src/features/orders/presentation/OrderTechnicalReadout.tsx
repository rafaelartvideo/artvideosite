import { AdminFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { parseTechnicalPairs } from "@/features/equipment/domain/technical-catalog-text.mjs";

function Field({label,value}: {label:string;value?:string|null}) {
  if (!value) return null;
  return <div className="min-w-0"><AdminFieldLabel label={label}/><p className="whitespace-pre-line break-words text-sm text-foreground">{value}</p></div>;
}

/** Read-only layout; preserve the stored snapshot and all legacy text. */
export function OrderTechnicalReadout({diagnosis,solution}: {diagnosis?:string|null;solution?:string|null}) {
  const parsed = parseTechnicalPairs(diagnosis,solution);
  if (!parsed.relational || parsed.invalid || !parsed.pairs.length) return <div className="min-w-0 space-y-3"><Field label="Diagnóstico" value={diagnosis}/><Field label="Solução" value={solution}/></div>;
  const label = (value:string) => value.replace(/^Outro: /,"");
  return <div className="min-w-0 space-y-3">
    {parsed.pairs.map((pair,index) => <div key={index} className="grid min-w-0 gap-3 rounded-lg border border-border p-3 sm:grid-cols-3">
      <Field label="Componente" value={label(pair.component)}/>
      <Field label="Defeito constatado" value={label(pair.defect)}/>
      <Field label="Solução executada" value={label(pair.action)}/>
    </div>)}
    <Field label="Observação do diagnóstico" value={parsed.diagnosisNote}/>
    <Field label="Observação da solução" value={parsed.solutionNote}/>
  </div>;
}
