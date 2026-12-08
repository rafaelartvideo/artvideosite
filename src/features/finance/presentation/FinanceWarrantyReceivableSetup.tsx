import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import { FCurrencyInput, FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useAuth } from "@/lib/auth";
import { SupplierQuickCreateDialog } from "@/features/registrations/presentation/SupplierQuickCreateDialog";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import {
  listFinanceWarrantyPartners, getWarrantyDefaultPartner, getWarrantyServiceAmount,
  prepareFinanceWarrantyReceivable,
  type FinanceWarrantyPartner,
} from "../infrastructure/finance-warranty-receivables.repository";

function todayDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
}

// Etapa inicial da própria ação Dar baixa. A OS não solicita dados de cobrança.
export function FinanceWarrantyReceivableSetup({
  organizationId, entryId, completionDate, defaultPartnerId, onClose, onPrepared,
}:{
  organizationId:string;
  entryId:string;
  completionDate:string;
  defaultPartnerId?: string | null;
  onClose:()=>void;
  onPrepared:()=>Promise<void>;
}){
  const { hasPermission } = useAuth();
  const canCreatePartner = hasPermission("customers.create");
  const [creatingPartner,setCreatingPartner]=useState(false);
  const [partners,setPartners]=useState<FinanceWarrantyPartner[]>([]);
  const [loading,setLoading]=useState(true);
  const [loadError,setLoadError]=useState("");
  const [partnerId,setPartnerId]=useState("");
  const [amount,setAmount]=useState("");
  const amountEdited=useRef(false);
  const [amountLoading,setAmountLoading]=useState(true);
  const [amountLookupFailed,setAmountLookupFailed]=useState(false);
  const [dueDate,setDueDate]=useState(()=>completionDate || todayDate());
  const [notes,setNotes]=useState("");
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [retry,setRetry]=useState(0);

  useEffect(()=>{
    let cancelled=false;
    setLoading(true);setLoadError("");
    void Promise.all([listFinanceWarrantyPartners(organizationId), defaultPartnerId ? Promise.resolve(defaultPartnerId) : getWarrantyDefaultPartner(organizationId,entryId)])
      .then(([items,suggested])=>{if(!cancelled){setPartners(items);setPartnerId(current=>current||items.find(item=>item.id===suggested)?.id||"");}})
      .catch(reason=>{if(!cancelled)setLoadError(systemErrorMessage(reason,"Não foi possível consultar os parceiros."));})
      .finally(()=>{if(!cancelled)setLoading(false);});
    return()=>{cancelled=true;};
  },[organizationId,entryId,retry,defaultPartnerId]);

  useEffect(()=>{
    let cancelled=false;
    setAmountLoading(true);setAmountLookupFailed(false);
    void getWarrantyServiceAmount(organizationId,entryId)
      .then(value=>{if(!cancelled&&!amountEdited.current&&value!==null)setAmount(value.toFixed(2));})
      .catch(()=>{if(!cancelled)setAmountLookupFailed(true);})
      .finally(()=>{if(!cancelled)setAmountLoading(false);});
    return()=>{cancelled=true;};
  },[organizationId,entryId]);

  const save=async()=>{
    if(saving||creatingPartner||loading||loadError)return;
    if(amountLoading)return;
    const value=Number(amount);
    if(!partnerId){setError("Selecione o fabricante ou parceiro responsável pelo pagamento.");return;}
    if(!Number.isFinite(value)||value<=0){setError("Informe o valor a receber, maior que zero.");return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)){setError("Informe uma data de vencimento válida.");return;}
    setSaving(true);setError("");
    try{
      await prepareFinanceWarrantyReceivable({
        organizationId,entryId,partnerId,amount:Math.round(value*100)/100,
        dueDate,notes,
      });
      await onPrepared();
    }catch(reason){
      setError(systemErrorMessage(reason,"Não foi possível preparar a conta a receber."));
    }finally{
      setSaving(false);
    }
  };

  return <section aria-label="Preencher conta de garantia para dar baixa" className="space-y-4">
    <div className="space-y-4">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><FSelect label="Fabricante / parceiro responsável" required value={partnerId}
        loading={loading} disabled={saving||creatingPartner||Boolean(loadError)}
        onChange={(event:any)=>{setPartnerId(event.target.value);setError("");}}
        options={[{value:"",label:"Selecionar parceiro..."},
          ...partners.map(item=>({value:item.id,label:item.name}))]}/></div>
        {canCreatePartner && <AdminButton variant="primary" size="sm" type="button"
          ariaLabel="Cadastrar parceiro" title="Cadastrar parceiro" className="h-[42px] w-[42px] shrink-0 !p-0"
          disabled={loading||saving||creatingPartner} onClick={()=>setCreatingPartner(true)}><Plus size={18}/></AdminButton>}
      </div>
      {!loading&&!partners.length&&!loadError&&<p className="text-xs text-muted-foreground">
        Nenhum parceiro cadastrado. {canCreatePartner ? "Use o botão + para cadastrar um parceiro." : "Solicite o cadastro do fabricante a um usuário autorizado."}
      </p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div><FCurrencyInput label="Valor a receber" required value={amount} loading={amountLoading} disabled={saving||amountLoading}
          onChange={(event:any)=>{amountEdited.current=true;setAmount(event.target.value);setError("");}}/>
          {amountLookupFailed&&<p className="mt-1 text-xs text-muted-foreground">Não foi possível sugerir o valor dos serviços. Informe o valor manualmente.</p>}</div>
        <FInput label="Vencimento" type="date" required value={dueDate} disabled={saving}
          onChange={(event:any)=>{setDueDate(event.target.value);setError("");}}/>
      </div>
      <div className="space-y-1">
        <label htmlFor="finance-warranty-receivable-notes" className="block text-xs font-semibold text-foreground">
          Observações
        </label>
        <textarea id="finance-warranty-receivable-notes"
          className="w-full min-h-[76px] resize-y rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
          rows={3} maxLength={500} disabled={saving}
          placeholder="Autorização, referência do fabricante, informações do repasse..."
          value={notes} onChange={event=>setNotes(event.target.value)}/>
      </div>
    </div>
    {loadError&&<p role="alert" className="text-xs text-destructive">{loadError}{" "}
      <button type="button" className="font-bold underline" onClick={()=>setRetry(value=>value+1)}>
        Tentar novamente
      </button>
    </p>}
    {error&&<p role="alert" className="text-xs font-semibold text-destructive">{error}</p>}
    <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
      <AdminButton variant="secondary" disabled={saving} onClick={onClose}><ArrowLeft size={15}/> Voltar</AdminButton>
      <AdminButton disabled={loading||amountLoading||Boolean(loadError)||saving||creatingPartner||partners.length===0}
        loading={saving} onClick={()=>void save()}>
        Continuar para baixa <ArrowRight size={16}/>
      </AdminButton>
    </div>
    {creatingPartner && canCreatePartner && <SupplierQuickCreateDialog role="partner" organizationId={organizationId}
      onClose={()=>setCreatingPartner(false)} onCreated={partner=>{
        if(!partner.is_active){notifyAdmin("Parceiro cadastrado como inativo. Ative-o para vincular à garantia.", "success");return;}
        setLoading(true);setLoadError("");
        void listFinanceWarrantyPartners(organizationId).then(items=>{
          setPartners(items);
          if(items.some(item=>item.id===partner.id)){
            setPartnerId(partner.id);setError("");
            notifyAdmin("Parceiro cadastrado e selecionado.", "success");
          }else notifyAdmin("Parceiro cadastrado. Ative a modalidade Garantia para vinculá-lo a este título.", "success");
        }).catch(reason=>setLoadError(systemErrorMessage(reason,"Parceiro salvo, mas não foi possível atualizar a lista.")))
          .finally(()=>setLoading(false));
      }}/>} 
  </section>;
}
