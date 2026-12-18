import { useRef, useState } from "react";
import { BookOpen, Check, Save } from "lucide-react";
import { invokeUni } from "../infrastructure/uni-client";
import { BtnSecondary } from "@/shared/ui/admin/AdminLayout";

const initial={category:"",brand:"",model:"",component:"",symptoms:"",tests:"",cause:"",solution:""};
const labels={category:"Equipamento",brand:"Marca",model:"Modelo ou chassi",component:"Componente",symptoms:"Sintoma observado",tests:"Testes executados e resultados",cause:"Causa confirmada",solution:"Solução aplicada"};
export function UniRepairMemoryForm({organizationId,orderId,onClose}:{organizationId:string;orderId:string;onClose:()=>void}){
 const [form,setForm]=useState(initial),[validated,setValidated]=useState(false),[privateData,setPrivateData]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 const required=(Object.keys(initial) as (keyof typeof initial)[]).filter(k=>k!=="component");
 const ready=required.every(k=>form[k].trim())&&validated&&privateData;
 const change=(key:keyof typeof initial,value:string)=>{setForm(old=>({...old,[key]:value}));setValidated(false);setPrivateData(false);};
 const save=async()=>{
  if(!ready||lock.current||saved)return;lock.current=true;setBusy(true);setError("");
  try{await invokeUni({action:"uni_repair_draft",organization_id:organizationId,order_id:orderId,...form,confirm_validated:true,confirm_no_personal_data:true});setSaved(true);}
  catch(e){setError(e instanceof Error?e.message:"Não foi possível salvar a memória.");}
  finally{lock.current=false;setBusy(false);}
 };
 if(saved)return <div className="space-y-4 py-4 text-center"><Check size={32} className="mx-auto text-emerald-600"/><p className="font-semibold">Reparo enviado para revisão</p><p className="text-sm text-muted-foreground">O Uni só utilizará este caso após aprovação na base técnica da empresa.</p><BtnSecondary onClick={onClose}>Fechar</BtnSecondary></div>;
 const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
 return <form onSubmit={e=>{e.preventDefault();void save();}} className="space-y-4">
  <div className="flex items-start gap-2 text-sm text-muted-foreground"><BookOpen size={20} className="shrink-0 text-primary"/><p>Registre somente o que foi comprovado neste reparo. Não informe nome, telefone, CPF, número de série ou outros dados do cliente. Este rascunho é privado e não consome créditos de IA.</p></div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="grid gap-3 sm:grid-cols-2">{(["category","brand","model","component"] as const).map(k=><label key={k} className="space-y-1 text-xs font-medium"><span>{labels[k]}{k!=="component"?" *":""}</span><input className={field} maxLength={k==="model"||k==="component"?120:100} required={k!=="component"} disabled={busy} value={form[k]} onChange={e=>change(k,e.target.value)}/></label>)}</div>
  {(["symptoms","tests","cause","solution"] as const).map(k=><label key={k} className="block space-y-1 text-xs font-medium"><span>{labels[k]} *</span><textarea rows={3} required className={field} maxLength={k==="tests"||k==="solution"?1600:1200} disabled={busy} value={form[k]} onChange={e=>change(k,e.target.value)}/></label>)}
  <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={validated} disabled={busy} onChange={e=>setValidated(e.target.checked)}/> Confirmo os testes realizados, a causa e a solução aplicada.</label>
  <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={privateData} disabled={busy} onChange={e=>setPrivateData(e.target.checked)}/> Confirmo que o resumo não contém dados pessoais e pode integrar a base privada da empresa.</label>
  <div className="flex justify-end gap-2 border-t border-border pt-3"><BtnSecondary disabled={busy} onClick={onClose}>Voltar</BtnSecondary><button type="submit" disabled={!ready||busy} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Save size={15}/>{busy?"Salvando…":"Enviar para revisão"}</button></div>
 </form>;
}
