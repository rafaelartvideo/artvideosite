import { AdminFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { technicalDisplay } from "@/features/equipment/domain/technical-catalog-text.mjs";

function Field({label,value}: {label:string;value?:string|null}) {
  if (!value?.trim()) return null;
  return <div className="min-w-0"><AdminFieldLabel label={label}/><p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-foreground">{value}</p></div>;
}

/** Shared read-only CRM layout; the stored technical snapshot is never rewritten. */
export function OrderTechnicalReadout({diagnosis,solution,solutionLabel="Solução executada",solutionVisible=true,showEmpty=false}: {
  diagnosis?:string|null;solution?:string|null;solutionLabel?:string;solutionVisible?:boolean;showEmpty?:boolean;
}) {
  const parsed = technicalDisplay(diagnosis,solution);
  if (!parsed.relational || parsed.invalid || !parsed.pairs.length) return <div className="grid min-w-0 gap-3 sm:grid-cols-2">
    <Field label="Diagnóstico" value={diagnosis?.trim() || (showEmpty?"Não informado":"")}/>
    {solutionVisible&&<Field label={solutionLabel} value={solution?.trim() || (showEmpty?"Não informada":"")}/>}
  </div>;

  const notesEqual=parsed.notesEqual;
  const components = new Map<string, typeof parsed.pairs>();
  for(const pair of parsed.pairs) {
    const group=components.get(pair.component) || [];
    group.push(pair);
    components.set(pair.component,group);
  }
  return <div className="min-w-0 space-y-3">
    {Array.from(components, ([component,pairs]) => <div key={component} className="min-w-0 overflow-hidden rounded-lg border border-border">
      <div className="min-w-0 border-b border-border bg-muted/40 px-3 py-2.5">
        <Field label="Componente" value={component}/>
      </div>
      <div className="divide-y divide-border">
        {pairs.map((pair,index) => {
          return <div key={index} className={"grid min-w-0 gap-3 px-3 py-3"+(solutionVisible?" sm:grid-cols-2":"")}>
            <Field label="Defeito constatado" value={pair.defect}/>
            {solutionVisible&&<Field label={solutionLabel} value={pair.action||"Não informada"}/>}
          </div>;
        })}
      </div>
    </div>)}
    {(parsed.diagnosisNote.trim()||(solutionVisible&&parsed.solutionNote.trim()))&&<div className="grid min-w-0 gap-3 rounded-lg border border-border bg-muted/20 p-3 sm:grid-cols-2">
      <Field label={solutionVisible&&notesEqual?"Observações do diagnóstico e da solução":"Observação do diagnóstico"} value={parsed.diagnosisNote}/>
      {solutionVisible&&!notesEqual&&<Field label="Observação da solução" value={parsed.solutionNote}/>}
    </div>}
  </div>;
}
