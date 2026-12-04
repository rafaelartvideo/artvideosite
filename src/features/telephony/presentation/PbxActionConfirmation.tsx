import { useRef,useState } from 'react';
import { AdminButton,AdminDialog } from '@/shared/ui/admin/AdminLayout';

export function PbxActionConfirmation({title,description,confirmLabel,destructive=false,onConfirm,onCancel}:{
 title:string;description:string;confirmLabel:string;destructive?:boolean;onConfirm:()=>void|Promise<unknown>;onCancel:()=>void;
}){
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 const confirm=async()=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);
  try{await onConfirm();}finally{lock.current=false;setBusy(false);}
 };
 return <AdminDialog open title={title} onClose={()=>{if(!lock.current)onCancel();}} minimizable={false} closable={!busy}
  showOverlay={false} className="!max-w-[420px] !w-[calc(100vw-2rem)]"
  footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onCancel}>Cancelar</AdminButton><AdminButton variant={destructive?'danger':'primary'} loading={busy} onClick={()=>void confirm()}>{confirmLabel}</AdminButton></div>}>
  <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
 </AdminDialog>;
}
