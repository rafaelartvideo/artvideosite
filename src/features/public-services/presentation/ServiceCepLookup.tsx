import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Info, Loader2, MapPin } from 'lucide-react';
import { fetchAddressByZipCode, formatZipCode, type Address } from '@/lib/address';
import { coverageForCep } from '../domain/service-booking.mjs';

export function ServiceCepLookup({config,value,onChange,onResolved,hideInput=false}:{config:any;value:string;onChange:(value:string)=>void;onResolved:(address:Partial<Address>|null,status:string)=>void;hideInput?:boolean}) {
 const [state,setState]=useState<{status:string;address:Partial<Address>|null;message:string}>({status:'idle',address:null,message:''});
 const resolveRef=useRef(onResolved); resolveRef.current=onResolved;
 const configKey=JSON.stringify(config);
 useEffect(()=>{
  let active=true; const code=value.replace(/\D/g,'');
  setState({status:'idle',address:null,message:''});
  if(code.length!==8) {resolveRef.current(null,'idle');return;}
  resolveRef.current(null,'loading');
  const timer=setTimeout(async()=>{
   const coverage=coverageForCep(config,code);
   if(coverage==='invalid'||coverage==='unavailable') {
    if(active) {setState({status:coverage,address:null,message:coverage==='invalid'?'Informe um CEP válido.':'Ainda não atendemos este CEP para este serviço.'});resolveRef.current(null,coverage);} return;
   }
   setState({status:'loading',address:null,message:''});
   try {
    const address=await fetchAddressByZipCode(code); if(!active)return;
    if(!address) {setState({status:'invalid',address:null,message:'CEP não encontrado. Confira o número.'});resolveRef.current(null,'invalid');return;}
    setState({status:coverage,address,message:coverage==='consult'?'A equipe confirmará a cobertura deste endereço.':'Atendimento disponível para este CEP.'});resolveRef.current(address,coverage);
   } catch {if(active){setState({status:'error',address:null,message:'Não foi possível consultar o CEP. Tente novamente.'});resolveRef.current(null,'error');}}
  },400);
  return ()=>{active=false;clearTimeout(timer);};
 },[value,configKey]);
 return <div className="space-y-3">{!hideInput && <label className="block text-sm font-medium">CEP <span className="text-red-600">*</span><div className="relative mt-2"><input aria-label="CEP do atendimento" inputMode="numeric" autoComplete="postal-code" value={value} onChange={e=>{setState({status:'idle',address:null,message:''});onChange(formatZipCode(e.target.value));}} placeholder="00000-000" maxLength={9} className="art-input pr-12"/>{state.status==='loading'&&<Loader2 size={19} className="absolute right-4 top-4 animate-spin text-[var(--art-primary)]"/>}</div></label>}
 {state.message && <div role="status" className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-[13px] leading-5 ${state.status==='available'?'border-emerald-200 bg-emerald-50 text-emerald-900':state.status==='consult'?'border-[#c8dafa] bg-[#f2f7ff] text-[#42556c]':'border-red-200 bg-red-50 text-red-700'}`}>{state.status==='available'?<CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600"/>:state.status==='consult'?<Info size={18} className="mt-0.5 shrink-0 text-[var(--art-primary)]"/>:<MapPin size={18} className="mt-0.5 shrink-0"/>}<div className="min-w-0">{state.address&&<p className="font-semibold text-[#172b45]">{[state.address.street,state.address.neighborhood,[state.address.city,state.address.state].filter(Boolean).join('/')].filter(Boolean).join(' · ')}</p>}<p>{state.message}</p>{state.status==='error'&&<button type="button" className="ml-2 underline" onClick={()=>{onChange('');}}>Consultar novamente</button>}</div></div>}
 </div>;
}
