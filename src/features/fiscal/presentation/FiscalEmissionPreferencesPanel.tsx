import {useState,useRef} from "react";
import {Check} from "lucide-react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,Section} from "@/shared/ui/admin/AdminLayout";
import {AdminFieldLabel,AdminSelect} from "@/shared/ui/admin/AdminFormControls";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
type Model="55"|"65"|"NFSE";
type Profile={id:string|number;version:string|number;label?:string};
type Options={profiles:Profile[];series:string[];ready:boolean;stored:{profile_id:string|number|null;profile_version:string|number|null;series:string|null}|null;preference:{profile:Profile|null;series:string|null;reviewRequired:boolean}};
const key=(p:Profile)=>JSON.stringify([p.id,p.version]);
export function FiscalEmissionPreferencesPanel({organizationId,model,environment,writeBusy,onWriteBusyChange}:{organizationId:string;model:Model;environment:1|2;writeBusy:boolean;onWriteBusyChange:(v:boolean)=>void}){
 const qc=useQueryClient(),scope={model,environment},prefix=["fiscal-workspace",organizationId];
 const [choice,setChoice]=useState<string|null>(null),[seriesChoice,setSeriesChoice]=useState<string|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const lock=useRef(false);
 const q=useQuery({queryKey:[...prefix,"emission-preferences",model,environment],queryFn:()=>fiscalWorkspaceCall<Options>("emission_preferences_get",organizationId,scope),retry:false,staleTime:30000,refetchOnWindowFocus:false});
 const profiles=[...new Map((q.data?.profiles??[]).map(p=>[key(p),p])).values()];
 const profile=choice??(q.data?.preference.profile?key(q.data.preference.profile):"");
 const series=seriesChoice??q.data?.preference.series??"";
 const disabled=busy||writeBusy||q.isFetching||!q.isSuccess;
 const save=async()=>{
  if(lock.current||disabled)return;
  const selected=profiles.find(p=>key(p)===profile);
  if(profile&&!selected||series&&(!q.data?.ready||!q.data.series.includes(series)))return;
  lock.current=true;setBusy(true);onWriteBusyChange(true);setError("");setMessage("");
  try{const saved=await fiscalWorkspaceCall<Options>("emission_preferences_save",organizationId,{...scope,profileId:selected?.id??null,profileVersion:selected?.version??null,series:series||null,confirm:true});qc.setQueryData([...prefix,"emission-preferences",model,environment],saved);setChoice(null);setSeriesChoice(null);await qc.invalidateQueries({queryKey:prefix});setMessage("Preferências salvas. Nenhuma preparação fiscal ou numeração foi alterada no provedor.");}catch(e){setError(e instanceof Error?e.message:"Não foi possível salvar.");}finally{lock.current=false;setBusy(false);onWriteBusyChange(false);}
 };
 return <Section title="Padrões de emissão" contentClassName="space-y-3">
 <p className="text-xs text-muted-foreground">Escolha um perfil e uma série preferidos entre os autorizados no provedor. O vínculo específico do cadastro tem prioridade. A configuração não reserva numeração nem autoriza transmissão.</p>
 {q.isPending?<p role="status" className="py-8 text-center text-sm text-primary">Preparando padrões de emissão...</p>:q.isError?<p role="alert" className="text-xs text-destructive">{q.error.message}</p>:<><div className="grid gap-3 sm:grid-cols-2"><div><AdminFieldLabel label="Perfil padrão"/><AdminSelect ariaLabel="Perfil padrão" value={profile} loading={q.isFetching} disabled={disabled} options={[{value:"",label:"Automático quando único"},...profiles.map(p=>({value:key(p),label:(p.label||String(p.id))+" · v"+p.version}))]} onValueChange={setChoice}/></div><div><AdminFieldLabel label="Série padrão"/><AdminSelect ariaLabel="Série padrão" value={series} loading={q.isFetching} disabled={disabled||!q.data?.ready} options={[{value:"",label:"Automática quando única"},...(q.data?.series??[]).map(v=>({value:v,label:v}))]} onValueChange={setSeriesChoice}/></div></div>
 {q.data?.preference.reviewRequired&&<p className="text-xs text-amber-600 dark:text-amber-400">O padrão anterior não está mais vigente. Revise e salve uma nova preferência.</p>}{q.isSuccess&&!q.data.ready&&<p className="text-xs text-muted-foreground">O provedor não confirmou a emissão deste modelo. A série não pode ser selecionada.</p>}
 <div className="flex justify-end"><AdminButton variant="tertiary" size="sm" loading={busy} disabled={disabled||choice===null&&seriesChoice===null&&!q.data?.preference.reviewRequired} onClick={()=>void save()}><Check size={15}/> Salvar padrões</AdminButton></div></>}
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{message&&<p role="status" className="text-xs text-muted-foreground">{message}</p>}
 </Section>;
}
