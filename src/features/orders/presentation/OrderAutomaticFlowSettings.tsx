import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Checkbox} from "@/shared/ui/primitives/checkbox";
import {Plus,Trash2} from "lucide-react";
import {AdminButton,AdminIconButton,Section} from "@/shared/ui/admin/AdminLayout";
import {FSelect} from "@/shared/ui/admin/AdminFormControls";
import {CrmHelp} from "@/features/customers/presentation/CrmUi";
const states="AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");
export function OrderAutomaticFlowSettings({automatic,cities,companyCity,companyState,disabled,onAutomaticChange,onCitiesChange}:{automatic:boolean;cities:string[];companyCity:string;companyState:string;disabled:boolean;onAutomaticChange:(value:boolean)=>void;onCitiesChange:(value:string[])=>void}){
 const [uf,setUf]=useState("");
 const [city,setCity]=useState("");
 const selectedState=uf||companyState||"";
 const query=useQuery({queryKey:["ibge","municipalities",selectedState],enabled:Boolean(automatic&&selectedState),staleTime:24*60*60*1000,retry:false,queryFn:async()=>{const response=await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/estados/"+selectedState+"/municipios?orderBy=nome",{signal:AbortSignal.timeout(8000)});if(!response.ok)throw Error("Não foi possível carregar municípios.");return await response.json() as {nome:string}[];}});
 const entry=selectedState+"|"+city;
 return <Section title="Fluxo automático">
 <div className="space-y-3">
 <div className="flex items-center gap-2"><label className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground"><Checkbox checked={automatic} onCheckedChange={value=>onAutomaticChange(value===true)} disabled={disabled}/>Automatizar situações da OS</label><CrmHelp label="Automatizar situações da OS">Atualiza a situação conforme os eventos reais de entrada, logística, orçamento e solução. Não altera o status financeiro nem reclassifica OS antigas automaticamente.</CrmHelp></div>
 {automatic && <div className="space-y-3 border-t border-border pt-3"><div className="flex items-center gap-1"><strong className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Região de capital</strong><CrmHelp label="Região de capital">Os municípios selecionados serão classificados como capital conforme a cidade e UF preenchidas pelo CEP. Os demais municípios serão interior. Sem lista, será usada a cidade da assistência.</CrmHelp></div>
 <div className="grid min-w-0 grid-cols-[5rem_minmax(0,1fr)_auto] items-end gap-2"><FSelect label="UF" value={selectedState} disabled={disabled} options={[{value:"",label:"UF"},...states.map(value=>({value,label:value}))]} onChange={(e:any)=>{setUf(e.target.value);setCity("");}}/><FSelect label="Município" value={city} disabled={disabled||query.isFetching} options={[{value:"",label:"Selecione"},...(query.data||[]).map(row=>({value:row.nome,label:row.nome}))]} onChange={(e:any)=>setCity(e.target.value)}/><AdminButton variant="tertiary" size="sm" disabled={disabled||!city||cities.includes(entry)} onClick={()=>{onCitiesChange([...cities,entry]);setCity("");}}><Plus size={14}/> Adicionar</AdminButton></div>
 {query.isError && <p className="text-xs text-destructive">Não foi possível carregar municípios. <button className="underline" type="button" onClick={()=>void query.refetch()}>Tentar novamente</button></p>}
 {cities.length? <div className="divide-y divide-border">{cities.map(value=><div key={value} className="flex items-center justify-between py-2"><span className="text-sm">{value.split("|").reverse().join(" — ")}</span><AdminIconButton variant="danger" disabled={disabled} ariaLabel="Remover município" onClick={()=>onCitiesChange(cities.filter(item=>item!==value))}><Trash2 size={14}/></AdminIconButton></div>)}</div>:<p className="text-xs text-muted-foreground">Região padrão: {companyCity&&companyState?companyCity+" — "+companyState:"cadastre a cidade da assistência ou selecione um município"}.</p>}
 </div>}
 </div></Section>;
}
