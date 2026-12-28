import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { invokeUni } from "../infrastructure/uni-client";

type Check={purpose:string;label:string;model:string|null;status:"listed"|"missing"|"not_configured"};
const STATUS={listed:"Listado na conta",missing:"Não encontrado",not_configured:"Não configurado"} as const;

/** Só a administração da plataforma: confere os identificadores por finalidade, sem gerar consumo. */
export function UniModelsPanel({organizationId}:{organizationId:string}){
 const [models,setModels]=useState<Check[]|null>(null);
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const verify=async()=>{
  setBusy(true);setError("");
  try{setModels((await invokeUni({action:"uni_platform_models",organization_id:organizationId})).models||[]);}
  catch(e){setModels(null);setError(e instanceof Error?e.message:"Não foi possível verificar os modelos.");}
  finally{setBusy(false);}
 };
 return <Section title="Modelos por finalidade" actions={<BtnSecondary disabled={busy} onClick={()=>void verify()}><RefreshCw size={14}/> Verificar no provedor</BtnSecondary>}>
  <p className="text-xs text-muted-foreground">A verificação consulta a lista de modelos da conta. Estar na lista não comprova o funcionamento: isso só uma chamada real confirma.</p>
  {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  {models&&<div className="mt-3 overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b border-border"><th className="p-2">Finalidade</th><th className="p-2">Modelo</th><th className="p-2">Situação</th></tr></thead><tbody>{models.map(m=><tr key={m.purpose} className="border-b border-border"><td className="p-2">{m.label}</td><td className="p-2 font-mono">{m.model||"—"}</td><td className={"p-2 "+(m.status==="missing"?"text-destructive":"")}>{STATUS[m.status]}</td></tr>)}</tbody></table></div>}
 </Section>;
}
