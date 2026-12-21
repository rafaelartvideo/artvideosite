import { useState } from "react";
import { ClipboardCheck, Play, ListChecks } from "lucide-react";
import { firstQuestion, resultQuestion, summaryQuestion, outcomes, outcomeLabels } from "../domain/uni-guided-diagnosis.mjs";

type Outcome="observed"|"not_observed"|"inconclusive"|"not_performed";
export function UniGuidedDiagnosis({disabled,hasMessages,onSend}:{disabled:boolean;hasMessages:boolean;onSend:(question:string)=>Promise<boolean>}){
 const [test,setTest]=useState(""),[result,setResult]=useState<Outcome>("inconclusive"),[observation,setObservation]=useState("");
 const question=resultQuestion({test,result,observation});
 const submit=async()=>{
  if(disabled||!question)return;
  if(await onSend(question)){setTest("");setObservation("");setResult("inconclusive");}
 };
 return <section className="mx-auto w-full max-w-3xl space-y-3 rounded-xl border border-border bg-card p-3">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <div className="flex items-center gap-2"><ClipboardCheck size={18} className="text-primary"/><h3 className="text-sm font-semibold">Diagnóstico guiado</h3></div>
   {!hasMessages?<button type="button" disabled={disabled} onClick={()=>void onSend(firstQuestion)} className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"><Play size={14}/> Iniciar diagnóstico</button>:<button type="button" disabled={disabled} onClick={()=>void onSend(summaryQuestion())} className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-xs disabled:opacity-50"><ListChecks size={14}/> Resumir diagnóstico</button>}
  </div>
  <p className="text-xs text-muted-foreground">Execute somente verificações seguras. Registre o que realmente observou; o Uni reavalia as hipóteses e sugere o próximo passo. Nada é gravado como diagnóstico definitivo na OS.</p>
  {hasMessages&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void submit();}}>
   <div className="grid gap-2 sm:grid-cols-2">
    <label className="space-y-1 text-xs font-medium">Verificação realizada<input required maxLength={400} value={test} disabled={disabled} onChange={e=>setTest(e.target.value)} placeholder="Ex.: inspeção externa" className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"/></label>
    <label className="space-y-1 text-xs font-medium">Resultado<select value={result} disabled={disabled} onChange={e=>setResult(e.target.value as Outcome)} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm">{(outcomes as Outcome[]).map(value=><option key={value} value={value}>{outcomeLabels[value]}</option>)}</select></label>
   </div>
   <label className="block space-y-1 text-xs font-medium">Observações e evidências<textarea required rows={2} maxLength={1400} value={observation} disabled={disabled} onChange={e=>setObservation(e.target.value)} placeholder="Informe o resultado real ou por que o teste não pôde ser realizado." className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"/></label>
   <div className="flex justify-end"><button type="submit" disabled={disabled||!question} className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">Registrar e analisar resultado</button></div>
  </form>}
 </section>;
}
