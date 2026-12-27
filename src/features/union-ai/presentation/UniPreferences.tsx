import { useState } from "react";
import { Save, Trash2 } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { ConfirmDialog, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FToggle } from "@/shared/ui/admin/AdminFormControls";
import { invokeUni } from "../infrastructure/uni-client";

export type UniPrefs={notes:string;auto_speak:boolean;image_consent:boolean;retention_days:number;can_configure_retention:boolean};
export function UniPreferences({organizationId,value,onClose,onSaved,onPurged}:{organizationId:string;value:UniPrefs;onClose:()=>void;onSaved:(value:UniPrefs)=>void;onPurged:()=>void}){
 const [form,setForm]=useState(value),[error,setError]=useState(""),[confirmPurge,setConfirmPurge]=useState(false);
 const save=async()=>{
  setError("");
  try{
   await invokeUni({action:"uni_preferences_save",organization_id:organizationId,notes:form.notes,auto_speak:form.auto_speak});
   if(value.can_configure_retention&&form.retention_days!==value.retention_days)await invokeUni({action:"uni_settings_save",organization_id:organizationId,retention_days:form.retention_days});
   onSaved(form);notifyAdmin("Preferências salvas.");onClose();
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível salvar.");}
 };
 const purge=async()=>{
  setError("");
  try{await invokeUni({action:"uni_history_purge",organization_id:organizationId,confirm:true});onPurged();notifyAdmin("Histórico excluído.");onClose();}
  catch(e){setConfirmPurge(false);setError(e instanceof Error?e.message:"Não foi possível excluir o histórico.");}
 };
 return <AdminDialog open onClose={onClose} title="Preferências do Uni" className="max-w-lg">
  <div className="space-y-4">
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   <label className="block space-y-1 text-xs font-medium"><span>Como o Uni deve responder (somente o que você escrever aqui é lembrado)</span>
    <textarea rows={3} maxLength={500} value={form.notes} onChange={e=>setForm(old=>({...old,notes:e.target.value}))} placeholder="Ex.: respostas curtas; trabalho principalmente com TVs." className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"/></label>
   <FToggle label="Ler respostas em voz alta" description="Usa a voz em português do dispositivo." checked={form.auto_speak} onChange={auto_speak=>setForm(old=>({...old,auto_speak}))}/>
   {value.can_configure_retention&&<label className="block space-y-1 text-xs font-medium"><span>Guardar conversas da empresa por (dias)</span>
    <input type="number" min={7} max={730} value={form.retention_days} onChange={e=>setForm(old=>({...old,retention_days:Number(e.target.value)}))} className="w-32 rounded-md border border-border bg-background px-3 py-2 text-sm"/></label>}
   <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-3">
    <AdminButton variant="danger" size="sm" onClick={()=>setConfirmPurge(true)}><Trash2 size={14}/> Excluir meu histórico</AdminButton>
    <AdminButton size="sm" onClick={save}><Save size={14}/> Salvar</AdminButton>
   </div>
  </div>
  {confirmPurge&&<ConfirmDialog message="Excluir permanentemente todas as suas conversas com o Uni nesta empresa?" onConfirm={purge} onCancel={()=>setConfirmPurge(false)}/>}
 </AdminDialog>;
}
