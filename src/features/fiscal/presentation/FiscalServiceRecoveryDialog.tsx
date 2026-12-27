import {AdminButton,AdminDialog} from "@/shared/ui/admin/AdminLayout";
export type FiscalServiceRecoveryPreview={fingerprint:string;revision:number};
export function FiscalServiceRecoveryDialog({total,onClose,onConfirm}:{total:string;onClose:()=>void;onConfirm:()=>void}){
 return <AdminDialog open title="Corrigir serviços" description="Consolidar itens do rascunho fiscal" className="max-w-md" minimizable={false} onClose={onClose} footer={<div className="flex w-full flex-wrap justify-end gap-2"><AdminButton variant="secondary" onClick={onClose}>Cancelar</AdminButton><AdminButton onClick={onConfirm}>Confirmar correção</AdminButton></div>}>
  <div className="space-y-3 text-sm">
   <p>Os serviços do mesmo perfil fiscal serão agrupados em um único item, mantendo a descrição dos serviços, o tomador e a tributação.</p>
   <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"><span className="text-muted-foreground">Valor total preservado</span><strong className="text-emerald-700 dark:text-emerald-400">{total}</strong></div>
   <p className="text-xs text-muted-foreground">A correção será feita no mesmo rascunho. Nenhuma nota será emitida nesta etapa.</p>
  </div>
 </AdminDialog>;
}
