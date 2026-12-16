import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, CircleHelp } from "lucide-react";
import { FCurrencyInput, FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { FinanceCancellationReasonField } from "./FinanceCancellationReasonField";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { formatCurrency } from "@/shared/domain/formatters";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { getInstallmentPaymentPreference, getOrderReportedReceipts, getSettlementInstallmentAllocations } from "../domain/finance-reported-receipts";
import type {FinancialEntryDetail,FinancialAccount,FinancialPaymentMethod,FinancialPaymentCorrectionDraft} from "../domain/finance.types";

type Row={amount:string;due_date:string;payment_method_id:string;financial_account_id:string;received:boolean;received_at:string};
const cents=(value:unknown)=>Math.round(Number(value||0)*100);
const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
const localReceiptTime=(value?:string|null)=>{const d=value?new Date(value):new Date();return Number.isFinite(d.getTime())?new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16):"";};
const dateAt=(base:string,offset:number)=>{const [y,m,d]=base.split("-").map(Number);const first=new Date(Date.UTC(y,m-1+offset,1));const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();first.setUTCDate(Math.min(d,last));return first.toISOString().slice(0,10);};
export function FinancePaymentCorrection({detail,accounts,paymentMethods,saving,onSave,onValidityChange}:{detail:FinancialEntryDetail;accounts:FinancialAccount[];paymentMethods:FinancialPaymentMethod[];saving:boolean;onValidityChange:(valid:boolean)=>void;onSave:(draft:FinancialPaymentCorrectionDraft)=>Promise<void>}){
 const methods=paymentMethods.filter(m=>m.is_active), activeAccounts=accounts.filter(a=>a.is_active);
 const referenced=new Set(detail.settlements.flatMap(s=>[s.financial_installment_id,...getSettlementInstallmentAllocations(s,detail.events).map(a=>a.installment_id)]));
 const lockedCount=Math.max(0,...detail.installments.filter(i=>Number(i.settled_amount)>0||referenced.has(i.id)).map(i=>i.installment_number));
 const locked=detail.installments.filter(i=>i.installment_number<=lockedCount);
 const pending=detail.installments.filter(i=>i.installment_number>lockedCount).sort((a,b)=>a.installment_number-b.installment_number);
 const total=cents(detail.original_amount), protectedTotal=locked.reduce((sum,i)=>sum+cents(i.original_amount),0), editableTotal=total-protectedTotal;
 const reportable=detail.entry_type==="receivable"&&detail.origin_type==="service_order";
 const reports=getOrderReportedReceipts(detail.source_details);
 const [rows,setRows]=useState<Row[]>(()=>pending.map(i=>{const pref=getInstallmentPaymentPreference(detail.source_details,i.installment_number);const report=reports.find(r=>r.installment_number===i.installment_number);return {amount:String(i.original_amount),due_date:i.due_date,payment_method_id:pref.payment_method_id,financial_account_id:pref.financial_account_id,received:Boolean(reportable&&report&&cents(report.principal_amount)===cents(i.original_amount)),received_at:localReceiptTime(pref.occurred_at)};}));
 const [expectedUpdatedAt]=useState(detail.updated_at);
 const [expectedLockedCount]=useState(lockedCount);
 const changed=expectedUpdatedAt!==detail.updated_at||expectedLockedCount!==lockedCount;
 const [reason,setReason]=useState("");const [error,setError]=useState("");const gate=useRef(false);
 const busy=saving; const sum=rows.reduce((acc,row)=>acc+cents(row.amount),0);
 const valid=!changed&&editableTotal>0&&rows.length>0&&sum===editableTotal&&rows.every(r=>cents(r.amount)>0&&r.due_date&&methods.some(m=>m.id===r.payment_method_id)&&(!r.financial_account_id||activeAccounts.some(a=>a.id===r.financial_account_id))&&(!r.received||r.financial_account_id&&r.received_at&&Number.isFinite(new Date(r.received_at).getTime())&&new Date(r.received_at).getTime()<=Date.now()))&&Boolean(reason.trim());
 useEffect(()=>{onValidityChange(valid&&!busy);},[valid,busy,onValidityChange]);
 const patch=(idx:number,value:Partial<Row>)=>setRows(current=>current.map((r,i)=>i===idx?{...r,...value}:r));
 const split=(count:number)=>{if(count<1||count>60-lockedCount||count>editableTotal)return;const first=rows[0];const base=first?.due_date||today();const unit=Math.floor(editableTotal/count);setRows(Array.from({length:count},(_,i)=>({amount:String((unit+(i<editableTotal%count?1:0))/100),due_date:dateAt(base,i),payment_method_id:first?.payment_method_id||"",financial_account_id:first?.financial_account_id||"",received:false,received_at:localReceiptTime()})));setError("");};
 const save=async()=>{if(!valid||busy||gate.current)return;gate.current=true;setError("");try{await onSave({entryId:detail.id,expectedUpdatedAt,lockedCount:expectedLockedCount,reason:reason.trim(),rows:rows.map(r=>({amount:cents(r.amount)/100,due_date:r.due_date,payment_method_id:r.payment_method_id,financial_account_id:r.financial_account_id,received:r.received,occurred_at:r.received?new Date(r.received_at).toISOString():null}))});}catch(e){setError(systemErrorMessage(e,"Não foi possível corrigir o pagamento."));}finally{gate.current=false;}};
 const maxCount=Math.min(60-lockedCount,editableTotal);
 return <form id="finance-payment-correction" aria-label="Corrigir lançamento" noValidate onSubmit={event=>{event.preventDefault();void save();}} className="min-w-0 space-y-4">
 <div className="grid grid-cols-2 gap-3 rounded-lg border border-border p-3"><div><p className="text-xs text-muted-foreground">Valor original</p><strong className="text-emerald-700 dark:text-emerald-300">{formatCurrency(total/100)}</strong></div>{protectedTotal>0&&<div><p className="text-xs text-muted-foreground">Valor a redistribuir</p><strong>{formatCurrency(editableTotal/100)}</strong></div>}</div>
 {locked.length>0&&<p className="text-xs text-muted-foreground">As primeiras {lockedCount} parcelas possuem ou antecedem histórico financeiro e serão preservadas integralmente.</p>}
 {changed&&<p role="alert" className="text-xs text-destructive">O lançamento mudou durante a edição. Volte e abra a correção novamente.</p>}
 {editableTotal>0&&lockedCount<60?<><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Quantidade de parcelas</span>{reportable&&<Popover><PopoverTrigger asChild><button type="button" aria-label="Ajuda sobre correção das parcelas" className="inline-flex size-5 items-center justify-center text-muted-foreground"><CircleHelp size={16}/></button></PopoverTrigger><PopoverContent className="z-[350] w-72 max-w-[85vw] text-xs leading-relaxed">Confira quais parcelas foram recebidas. A correção substitui somente as informações de recebimento não baixadas das parcelas editáveis.</PopoverContent></Popover>}</div><div className="flex flex-wrap gap-1.5">{[1,2,3,4,5,6].filter(n=>n<=maxCount).map(n=><AdminButton key={n} type="button" size="sm" variant={rows.length===n?"primary":"secondary"} aria-pressed={rows.length===n} disabled={busy} onClick={()=>{if(rows.length!==n)split(n);}}>{n}x</AdminButton>)}{maxCount>6&&<Popover><PopoverTrigger asChild><AdminButton type="button" size="sm" variant={rows.length>6?"primary":"secondary"} disabled={busy}>{rows.length>6?`${rows.length}x`:"Mais"} <ChevronDown size={13}/></AdminButton></PopoverTrigger><PopoverContent className="z-[350] grid w-64 max-w-[85vw] grid-cols-4 gap-1.5 max-h-64 overflow-y-auto">{Array.from({length:maxCount-6},(_,i)=>i+7).map(n=><AdminButton key={n} size="sm" variant={rows.length===n?"primary":"secondary"} type="button" aria-pressed={rows.length===n} disabled={busy} onClick={()=>{if(rows.length!==n)split(n);}}>{n}x</AdminButton>)}</PopoverContent></Popover>}</div></div>
 {rows.map((r,i)=><div key={i} className="space-y-3 rounded-lg border border-border p-3"><div className="flex items-center justify-between gap-2"><p className="text-xs font-bold">Parcela {lockedCount+i+1}/{lockedCount+rows.length}</p>{reportable&&<button type="button" role="checkbox" aria-checked={r.received} aria-label={`Parcela ${lockedCount+i+1} recebida`} disabled={busy} onClick={()=>patch(i,{received:!r.received,...(!r.received?{received_at:localReceiptTime()}:{})})} className="inline-flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-semibold text-muted-foreground disabled:opacity-50"><span className={`flex size-6 items-center justify-center rounded-md border ${r.received?"border-emerald-500 bg-emerald-500 text-white":"border-border bg-card"}`}>{r.received&&<Check size={16} strokeWidth={3}/>}</span>Recebido</button>}</div><div className="grid gap-3 sm:grid-cols-2">
 <FCurrencyInput label="Valor" value={r.amount} disabled={busy} onChange={(e:any)=>patch(i,{amount:e.target.value})}/>
 <FInput label="Vencimento" type="date" value={r.due_date} disabled={busy} onChange={(e:any)=>patch(i,{due_date:e.target.value})}/>
 <FSelect label="Forma de pagamento" required value={r.payment_method_id} disabled={busy} options={[{value:"",label:"Selecionar..."},...methods.map(m=>({value:m.id,label:m.name}))]} onChange={(e:any)=>{const id=e.target.value;patch(i,{payment_method_id:id,financial_account_id:activeAccounts.find(a=>a.id===methods.find(m=>m.id===id)?.default_financial_account_id)?.id||""});}}/>
 <FSelect label="Conta financeira" value={r.financial_account_id} disabled={busy} options={[{value:"",label:"A definir"},...activeAccounts.map(a=>({value:a.id,label:a.name}))]} onChange={(e:any)=>patch(i,{financial_account_id:e.target.value})}/>
 {reportable&&r.received&&<FInput label="Data e hora do recebimento" type="datetime-local" max={localReceiptTime()} value={r.received_at} disabled={busy} onChange={(e:any)=>patch(i,{received_at:e.target.value})}/>}
 </div></div>)}
 <p className={sum===editableTotal?"text-xs text-muted-foreground":"text-xs text-destructive"}>Total distribuído: {formatCurrency(sum/100)} {sum!==editableTotal&&" · Diferença: "+formatCurrency((editableTotal-sum)/100)}</p>
 <FinanceCancellationReasonField kind="correction" value={reason} disabled={busy} onChange={setReason}/>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </>:<p className="text-sm text-muted-foreground">Não há parcelas sem histórico disponíveis para redistribuição.</p>}
 </form>;
}
