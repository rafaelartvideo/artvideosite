import {useState} from "react";
import {Plus} from "lucide-react";
import {FInput,FTextarea} from "@/shared/ui/admin/AdminFormControls";
import {useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminDialog} from "@/shared/ui/admin/AdminLayout";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {requestPreorderPickup,findPickupOrder,linkPickupOrder,jobReference,type LogisticsJob} from "../infrastructure/logistics-jobs.repository";
const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
export function NewPreorderPickup({org}:{org:string}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [name,setName]=useState(""),[phone,setPhone]=useState(""),[equipment,setEquipment]=useState(""),[address,setAddress]=useState(""),[start,setStart]=useState("");
 const qc=useQueryClient();
 const valid=name.trim().length>=2&&phone.replace(/\D/g,"").length>=8&&equipment.trim().length>=2&&address.trim().length>=5&&Number.isFinite(Date.parse(start))&&Date.parse(start)>Date.now();
 const save=async()=>{if(!valid||busy)return;setBusy(true);setError("");try{await requestPreorderPickup(org,{pickup_contact:name.trim(),pickup_phone:phone.trim(),pickup_equipment:equipment.trim(),address:address.trim(),window_start:new Date(start).toISOString(),window_end:new Date(Date.parse(start)+3600000).toISOString()});setOpen(false);setName("");setPhone("");setEquipment("");setAddress("");setStart("");await qc.invalidateQueries({queryKey:["logistics-jobs",org]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <><AdminButton variant="primary" onClick={()=>{setError("");setOpen(true);}}><Plus size={16}/> Nova coleta sem OS</AdminButton><AdminDialog open={open} onClose={()=>{if(!busy)setOpen(false);}} title="Solicitar coleta antes da OS" className="max-w-lg" footer={<div className="flex justify-end gap-2"><AdminButton variant="quaternary" disabled={busy} onClick={()=>setOpen(false)}>Cancelar</AdminButton><AdminButton type="submit" form="preorder-pickup-form" disabled={busy||!valid} loading={busy}>Registrar</AdminButton></div>}>
 <form id="preorder-pickup-form" className="space-y-3" onSubmit={e=>{e.preventDefault();void save();}}>
 <FInput label="Cliente" value={name} onChange={(e:any)=>setName(e.target.value)} maxLength={200} required/>
 <FInput label="Telefone" type="tel" value={phone} onChange={(e:any)=>setPhone(e.target.value)} maxLength={30} required/>
 <FTextarea label="Equipamento e motivo da coleta" value={equipment} onChange={(e:any)=>setEquipment(e.target.value)} maxLength={500} required/>
 <FTextarea label="Endereço completo" value={address} onChange={(e:any)=>setAddress(e.target.value)} maxLength={1000} required/>
 <FInput label="Data e horário da coleta" type="datetime-local" value={start} onChange={(e:any)=>setStart(e.target.value)} required/>
 <p className="text-xs text-muted-foreground">A coleta receberá uma referência própria. Depois do recebimento, abra a OS pelo fluxo normal e vincule-a à coleta.</p>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</form></AdminDialog></>;
}
export function LinkPreorderPickup({org,job}:{org:string;job:LogisticsJob}){
 const [open,setOpen]=useState(false),[number,setNumber]=useState(""),[found,setFound]=useState<{id:string;os_number:string}|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const qc=useQueryClient();
 if(job.order_id||job.status!=="received")return null;
 const find=async()=>{if(!number.trim()||busy)return;setBusy(true);setError("");setFound(null);setConfirmed(false);try{setFound(await findPickupOrder(org,number));}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const link=async()=>{if(!found||!confirmed||busy)return;setBusy(true);setError("");try{await linkPickupOrder(org,job.id,found.id);setOpen(false);await qc.invalidateQueries({queryKey:["logistics-jobs",org]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <><AdminButton variant="primary" onClick={()=>{setOpen(true);setError("");setFound(null);setNumber("");setConfirmed(false);}}>Vincular OS</AdminButton><AdminDialog open={open} onClose={()=>{if(!busy)setOpen(false);}} title={"Vincular OS · "+jobReference(job)} className="max-w-lg"><div className="space-y-3"><p className="text-sm">{job.pickup_contact} · {job.pickup_equipment}</p><label className="block text-xs">Número exato da OS já aberta<input className={field} value={number} onChange={e=>{setNumber(e.target.value);setFound(null);setConfirmed(false);}}/></label><AdminButton variant="secondary" disabled={!number.trim()||busy} onClick={()=>void find()}>Consultar OS</AdminButton>
 {found&&<><p className="text-sm">OS {found.os_number} localizada. Confira o cliente e o equipamento nos detalhes da OS antes de vincular.</p><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Conferi a OS e confirmo que corresponde ao equipamento coletado.</label><AdminButton variant="primary" disabled={!confirmed||busy} onClick={()=>void link()}>Confirmar vínculo definitivo</AdminButton></>}{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</div></AdminDialog></>;
}
