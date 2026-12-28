import { useEffect, useState } from "react";
import { Save, Trash2, Volume2 } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { ConfirmDialog, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { invokeUni } from "../infrastructure/uni-client";
import type { UniLocalPrefs } from "../application/use-uni-local-prefs";

export type UniPrefs={notes:string;auto_speak:boolean;image_consent:boolean;retention_days:number;can_configure_retention:boolean};
const RATES=[{value:"0.8",label:"Mais devagar"},{value:"1",label:"Normal"},{value:"1.2",label:"Um pouco mais rápida"},{value:"1.4",label:"Rápida"}];

function usePortugueseVoices(){
 const [voices,setVoices]=useState<SpeechSynthesisVoice[]>([]);
 useEffect(()=>{
  const synth=window.speechSynthesis;if(!synth)return;
  const load=()=>setVoices(synth.getVoices().filter(voice=>/^pt([-_]|$)/i.test(voice.lang)));
  load();synth.addEventListener?.("voiceschanged",load);
  return ()=>synth.removeEventListener?.("voiceschanged",load);
 },[]);
 return voices;
}

/** Preferências pessoais: as de leitura valem neste aparelho; as de resposta acompanham o usuário na empresa. */
export function UniPreferences({organizationId,value,local,aiVoice=false,liveVoice=false,voiceTranscript=false,onLocal,onTestVoice,onSaved,onPurged}:{
 aiVoice?:boolean;liveVoice?:boolean;voiceTranscript?:boolean;
 organizationId:string;value:UniPrefs|null;local:UniLocalPrefs;onLocal:(patch:Partial<UniLocalPrefs>)=>void;onTestVoice:()=>void;
 onSaved:(value:UniPrefs)=>void;onPurged:()=>void;
}){
 const [form,setForm]=useState(value),[error,setError]=useState(""),[confirmPurge,setConfirmPurge]=useState(false);
 const voices=usePortugueseVoices();
 useEffect(()=>setForm(value),[value]);
 const save=async()=>{
  if(!form||!value)return;setError("");
  try{
   await invokeUni({action:"uni_preferences_save",organization_id:organizationId,notes:form.notes,auto_speak:form.auto_speak});
   if(value.can_configure_retention&&form.retention_days!==value.retention_days)await invokeUni({action:"uni_settings_save",organization_id:organizationId,retention_days:form.retention_days});
   onSaved(form);notifyAdmin("Preferências salvas.");
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível salvar.");}
 };
 const purge=async()=>{
  setError("");
  try{await invokeUni({action:"uni_history_purge",organization_id:organizationId,confirm:true});setConfirmPurge(false);onPurged();notifyAdmin("Histórico excluído.");}
  catch(e){setConfirmPurge(false);setError(e instanceof Error?e.message:"Não foi possível excluir o histórico.");}
 };
 return <div className="space-y-6">
  <section className="space-y-3">
   <h3 className="text-sm font-bold">Neste aparelho</h3>
   <div className="grid gap-3 sm:grid-cols-2">
    <FSelect label="Voz da leitura" value={local.voiceURI||"padrao"} options={[{value:"padrao",label:aiVoice?"Voz de IA do Uni":"Voz padrão do aparelho"},...(aiVoice?[{value:"device",label:"Voz do aparelho (sem custo)"}]:[]),...voices.map(voice=>({value:voice.voiceURI,label:voice.name}))]} onChange={(e:{target:{value:string}})=>onLocal({voiceURI:e.target.value==="padrao"?"":e.target.value})}/>
    <FSelect label="Velocidade da leitura" value={String(local.rate)} options={RATES} onChange={(e:{target:{value:string}})=>onLocal({rate:Number(e.target.value)})}/>
   </div>
   <AdminButton variant="secondary" size="sm" onClick={onTestVoice}><Volume2 size={14}/> Ouvir um exemplo</AdminButton>
   <div className="space-y-3">
    {liveVoice&&<FToggle label="Salvar conversas por voz no histórico" description="Guarda o que o Uni falou e os cartões consultados. O áudio não é guardado." checked={local.voiceHistory} onChange={voiceHistory=>onLocal({voiceHistory})}/>}
    {liveVoice&&voiceTranscript&&local.voiceHistory&&<FToggle label="Incluir a minha fala (conversa completa)" description="Transcreve o que você disser, sem passar pelo campo de mensagem. Tem custo extra no orçamento de IA da empresa e segue o prazo de retenção das conversas." checked={local.voiceTranscript} onChange={voiceTranscript=>onLocal({voiceTranscript})}/>}
    <FToggle label="Mostrar o mascote" checked={!local.hideMascot} onChange={show=>onLocal({hideMascot:!show})}/>
    <FToggle label="Reduzir as animações do Uni" description="Além da configuração do sistema." checked={local.calm} onChange={calm=>onLocal({calm})}/>
    <FToggle label="Manter o histórico aberto ao lado" description="Em telas largas." checked={local.historyOpen} onChange={historyOpen=>onLocal({historyOpen})}/>
   </div>
  </section>
  <section className="space-y-3 border-t border-border pt-4">
   <h3 className="text-sm font-bold">Respostas e histórico</h3>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   {!form?<p className="text-xs text-muted-foreground">Preferências indisponíveis no momento.</p>:<>
    <label className="block space-y-1 text-xs font-medium"><span>Como o Uni deve responder (somente o que você escrever aqui é lembrado)</span>
     <textarea rows={3} maxLength={500} value={form.notes} onChange={e=>setForm(old=>old&&{...old,notes:e.target.value})} placeholder="Ex.: respostas curtas; trabalho principalmente com TVs." className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"/></label>
    <FToggle label="Ler respostas em voz alta automaticamente" description={aiVoice&&!local.voiceURI?"Gera o áudio com voz de IA a cada resposta e consome o orçamento da empresa.":"Usa a voz em português do aparelho."} checked={form.auto_speak} onChange={auto_speak=>setForm(old=>old&&{...old,auto_speak})}/>
    {value?.can_configure_retention&&<label className="block space-y-1 text-xs font-medium"><span>Guardar conversas da empresa por (dias)</span>
     <input type="number" min={7} max={730} value={form.retention_days} onChange={e=>setForm(old=>old&&{...old,retention_days:Number(e.target.value)})} className="w-32 rounded-md border border-border bg-background px-3 py-2 text-sm"/></label>}
    <div className="flex flex-wrap justify-between gap-2">
     <AdminButton variant="danger" size="sm" onClick={()=>setConfirmPurge(true)}><Trash2 size={14}/> Excluir meu histórico</AdminButton>
     <AdminButton size="sm" onClick={save}><Save size={14}/> Salvar</AdminButton>
    </div>
   </>}
  </section>
  {confirmPurge&&<ConfirmDialog message="Excluir permanentemente todas as suas conversas com o Uni nesta empresa?" onConfirm={purge} onCancel={()=>setConfirmPurge(false)}/>}
 </div>;
}
