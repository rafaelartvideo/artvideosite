import { useRef, useState } from "react";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { FCurrencyInput, FInput, FSelect, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { formatCurrency } from "@/shared/domain/formatters";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { getInstallmentPaymentPreference, getOrderReportedReceipts, getSettlementInstallmentAllocations } from "../domain/finance-reported-receipts";
import type {FinancialEntryDetail,FinancialAccount,FinancialPaymentMethod,FinancialPaymentCorrectionDraft} from "../domain/finance.types";

type Row={amount:string;due_date:string;payment_method_id:string;financial_account_id:string;received:boolean;received_at:string};
const cents=(value:unknown)=>Math.round(Number(value||0)*100);
const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
const dateAt=(base:string,offset:number)=>{const [y,m,d]=base.split("-").map(Number);const first=new Date(Date.UTC(y,m-1+offset,1));const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();first.setUTCDate(Math.min(d,last));return first.toISOString().slice(0,10);};
export function FinancePaymentCorrection({detail,accounts,paymentMethods,saving,onClose,onSave}:{detail:FinancialEntryDetail;accounts:FinancialAccount[];paymentMethods:FinancialPaymentMethod[];saving:boolean;onClose:()=>void;onSave:(draft:FinancialPaymentCorrectionDraft)=>Promise<void>}){
 const methods=paymentMethods.filter(m=>m.is_active), activeAccounts=accounts.filter(a=>a.is_active);
 const referenced=new Set(detail.settlements.flatMap(s=>[s.financial_installment_id,...getSettlementInstallmentAllocations(s,detail.events).map(a=>a.installment_id)]));
 const lockedCount=Math.max(0,...detail.installments.filter(i=>Number(i.settled_amount)>0||referenced.has(i.id)).map(i=>i.installment_number));
 const locked=detail.installments.filter(i=>i.installment_number<=lockedCount);
 const pending=detail.installments.filter(i=>i.installment_number>lockedCount).sort((a,b)=>a.installment_number-b.installment_number);
 const total=cents(detail.original_amount), protectedTotal=locked.reduce((sum,i)=>sum+cents(i.original_amount),0), editableTotal=total-protectedTotal;
 const reportable=detail.entry_type==="receivable"&&detail.origin_type==="service_order";
 const reports=getOrderReportedReceipts(detail.source_details);
 const [rows,setRows]=useState<Row[]>(()=>pending.map(i=>{const pref=getInstallmentPaymentPreference(detail.source_details,i.installment_number);const report=reports.find(r=>r.installment_number===i.installment_number);return {amount:String(i.original_amount),due_date:i.due_date,payment_method_id:pref.payment_method_id,financial_account_id:pref.financial_account_id,received:Boolean(reportable&&report&&cents(report.principal_amount)===cents(i.original_amount)),received_at:pref.occurred_at?pref.occurred_at.slice(0,10):today()};}));
 const [expectedUpdatedAt]=useState(detail.updated_at);
 const [expectedLockedCount]=useState(lockedCount);
 const changed=expectedUpdatedAt!==detail.updated_at||expectedLockedCount!==lockedCount;
 const [reason,setReason]=useState("");const [error,setError]=useState("");const gate=useRef(false);
 const busy=saving; const sum=rows.reduce((acc,row)=>acc+cents(row.amount),0);
 const valid=!changed&&editableTotal>0&&rows.length>0&&sum===editableTotal&&rows.every(r=>cents(r.amount)>0&&r.due_date&&methods.some(m=>m.id===r.payment_method_id)&&(!r.financial_account_id||activeAccounts.some(a=>a.id===r.financial_account_id))&&(!r.received||r.financial_account_id&&r.received_at&&r.received_at<=today()))&&Boolean(reason.trim());
 const patch=(idx:number,value:Partial<Row>)=>setRows(current=>current.map((r,i)=>i===idx?{...r,...value}:r));
 const split=(count:number)=>{if(count<1||count>60-lockedCount||count>editableTotal)return;const first=rows[0];const base=first?.due_date||today();const unit=Math.floor(editableTotal/count);setRows(Array.from({length:count},(_,i)=>({amount:String((unit+(i<editableTotal%count?1:0))/100),due_date:dateAt(base,i),payment_method_id:first?.payment_method_id||"",financial_account_id:first?.financial_account_id||"",received:false,received_at:today()})));setError("");};
 const save=async()=>{if(!valid||busy||gate.current)return;gate.current=true;setError("");try{await onSave({entryId:detail.id,expectedUpdatedAt,lockedCount:expectedLockedCount,reason:reason.trim(),rows:rows.map(r=>({amount:cents(r.amount)/100,due_date:r.due_date,payment_method_id:r.payment_method_id,financial_account_id:r.financial_account_id,received:r.received,occurred_at:r.received?new Date(r.received_at===today()?Date.now():new Date(r.received_at+"T12:00:00").getTime()).toISOString():null}))});}catch(e){setError(systemErrorMessage(e,"Não foi possível corrigir o pagamento."));}finally{gate.current=false;}};
 return <section aria-label="Corrigir pagamento" className="min-w-0 space-y-4">
 <div className="flex items-center gap-2"><AdminButton variant="secondary" size="sm" disabled={busy} onClick={onClose}><ArrowLeft size={15}/> Voltar</AdminButton><h3 className="text-base font-bold">Corrigir pagamento</h3></div>
 <div className="grid grid-cols-2 gap-3 rounded-lg border border-border p-3"><div><p className="text-xs text-muted-foreground">Valor original</p><strong>{formatCurrency(total/100)}</strong></div><div><p className="text-xs text-muted-foreground">Valor a redistribuir</p><strong>{formatCurrency(editableTotal/100)}</strong></div></div>
 {locked.length>0&&<p className="text-xs text-muted-foreground">As primeiras {lockedCount} parcelas possuem ou antecedem histórico financeiro e serão preservadas integralmente.</p>}
 {changed&&<p role="alert" className="text-xs text-destructive">O lançamento mudou durante a edição. Volte e abra a correção novamente.</p>}
 {editableTotal>0&&lockedCount<60?<><FSelect label="Quantidade de parcelas a corrigir" value={String(rows.length)} disabled={busy} options={Array.from({length:Math.min(60-lockedCount,editableTotal)},(_,i)=>({value:String(i+1),label:String(i+1)}))} onChange={(e:any)=>split(Number(e.target.value))}/>
 {reportable&&<p className="text-xs text-muted-foreground">Confira quais parcelas foram recebidas. Esta correção substitui as informações de recebimento não baixadas das parcelas editáveis.</p>}
 {rows.map((r,i)=><div key={i} className="space-y-3 rounded-lg border border-border p-3"><p className="text-xs font-bold">Parcela {lockedCount+i+1}/{lockedCount+rows.length}</p><div className="grid gap-3 sm:grid-cols-2">
 <FCurrencyInput label="Valor" value={r.amount} disabled={busy} onChange={(e:any)=>patch(i,{amount:e.target.value})}/>
 <FInput label="Vencimento" type="date" value={r.due_date} disabled={busy} onChange={(e:any)=>patch(i,{due_date:e.target.value})}/>
 <FSelect label="Forma de pagamento" required value={r.payment_method_id} disabled={busy} options={[{value:"",label:"Selecionar..."},...methods.map(m=>({value:m.id,label:m.name}))]} onChange={(e:any)=>{const id=e.target.value;patch(i,{payment_method_id:id,financial_account_id:activeAccounts.find(a=>a.id===methods.find(m=>m.id===id)?.default_financial_account_id)?.id||""});}}/>
 <FSelect label="Conta financeira" value={r.financial_account_id} disabled={busy} options={[{value:"",label:"A definir"},...activeAccounts.map(a=>({value:a.id,label:a.name}))]} onChange={(e:any)=>patch(i,{financial_account_id:e.target.value})}/>
 {reportable&&<><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={r.received} disabled={busy} onChange={e=>patch(i,{received:e.target.checked})}/> Recebido</label>{r.received&&<FInput label="Data de recebimento" type="date" max={today()} value={r.received_at} disabled={busy} onChange={(e:any)=>patch(i,{received_at:e.target.value})}/>}</>}
 </div></div>)}
 <p className={sum===editableTotal?"text-xs text-muted-foreground":"text-xs text-destructive"}>Total distribuído: {formatCurrency(sum/100)} {sum!==editableTotal&&" · Diferença: "+formatCurrency((editableTotal-sum)/100)}</p>
 <FTextarea label="Motivo da correção" required value={reason} rows={2} disabled={busy} onChange={(e:any)=>setReason(e.target.value)}/>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 <div className="flex justify-end border-t border-border pt-3"><AdminButton loading={busy} loadingText="Salvando..." disabled={!valid||busy} onClick={()=>void save()}><CheckCircle2 size={16}/> Salvar correção</AdminButton></div></>:<p className="text-sm text-muted-foreground">Não há parcelas sem histórico disponíveis para redistribuição.</p>}
 </section>;
}
