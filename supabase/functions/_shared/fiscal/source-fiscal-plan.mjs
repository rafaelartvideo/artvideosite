// Read-only preflight for future CRM integration. No provider write, no fiscal
// classification inferred from a product's description or a payment's label.
const fail=code=>{throw Error(code)};
export function moneyCents(v){
 if(v==null||!/^\d{1,11}(?:\.\d{1,2})?$/.test(String(v)))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const [w,d=""]=String(v).split(".");const n=Number(w)*100+Number(d.padEnd(2,"0"));
 if(!Number.isSafeInteger(n))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");return n;
}
export function allocateFiscalDiscount(subtotals,discount){
 if(!Array.isArray(subtotals)||!subtotals.length||subtotals.length>100||subtotals.some(x=>!Number.isSafeInteger(x)||x<=0)||!Number.isSafeInteger(discount)||discount<0)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const sum=subtotals.reduce((a,b)=>a+BigInt(b),0n);
 if(BigInt(discount)>=sum||sum>BigInt(Number.MAX_SAFE_INTEGER))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const entries=subtotals.map((v,index)=>{const x=BigInt(v)*BigInt(discount);return {index,amount:Number(x/sum),rest:x%sum};});
 let left=discount-entries.reduce((a,b)=>a+b.amount,0);
 const sorted=[...entries].sort((a,b)=>a.rest===b.rest?a.index-b.index:a.rest>b.rest?-1:1);
 for(let i=0;i<left;i++)sorted[i].amount++;
 return entries.map(x=>x.amount);
}
// Classify the commercial source, not CFOP, tax treatment or destination.
// Never treat a warranty return, disposal or third-party billing as a normal sale.
export function assessOrderFiscalOperation(order){
 const blocked=(code)=>({code,eligible:false,requiresReview:true});
 if(!order?.completed_at)return blocked("incomplete");
 if(order.closure_outcome==="disposal_confirmed"||order.service_type?.is_disposal===true)return blocked("disposal");
 if(["returned_unrepaired","rejected_quote_return"].includes(order.closure_outcome))return blocked("unrepaired_return");
 if(order.return_root_id)return blocked("return_or_warranty");
 if(order.service_type?.charge_customer!==true)return blocked("special_billing");
 if(Number(order.warranty_amount||0)>0)return blocked("paid_warranty_review");
 let service,goods;
 try{service=moneyCents(order.service_price);goods=moneyCents(order.parts_total);}catch{return blocked("commercial_values");}
 if(service+goods===0)return blocked("no_charge");
 return {code:service>0&&goods>0?"mixed_repair":service>0?"service":"goods",eligible:true,requiresReview:service>0&&goods>0};
}
export function planOrderDocuments(order){
 const service=moneyCents(order?.service_price),goods=moneyCents(order?.parts_total),gross=moneyCents(order?.subtotal),discount=moneyCents(order?.discount_amount),total=moneyCents(order?.final_total);
 if(service+goods!==gross||gross-discount!==total||total<=0)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const operation=assessOrderFiscalOperation(order);
 if(!operation.eligible)fail("FISCAL_ORDER_REVIEW_REQUIRED");
 const parts=[{model:"55",gross:goods},{model:"NFSE",gross:service}].filter(x=>x.gross>0);
 const discounts=allocateFiscalDiscount(parts.map(x=>x.gross),discount);
 const documents=parts.map((x,i)=>({...x,discount:discounts[i],net:x.gross-discounts[i]}));
 return {gross,discount,total,mixed:parts.length>1,documents,operation,requiresFiscalReview:parts.length>1,transmissionEnabled:false};
}
const types=new Set(["cash","pix","credit_card","debit_card","boleto","transfer","other"]);
// The source system records payment type but may not distinguish PIX variants,
// card acquirer/authorization or other fiscal fields. Preserve source data.
export function planFiscalPayments(rows,total){
 if(!Array.isArray(rows)||!rows.length||rows.length>100||!Number.isSafeInteger(total)||total<=0)fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
 const payments=rows.map(row=>{
  const type=row.method_type_snapshot??row.method_type;
  if(!types.has(type))fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
  const amount=moneyCents(row.amount);
  if(amount<=0)fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
  return {type,amount,providerCode:type==="cash"?"01":null,requiresReview:type!=="cash"};
 });
 if(payments.reduce((sum,x)=>sum+BigInt(x.amount),0n)!==BigInt(total))fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
 return {payments,requiresReview:payments.length!==1||payments.some(x=>x.requiresReview),providerFormatVerified:payments.length===1&&payments[0].type==="cash"};
}
export function planPdvDocuments(sale,items,payments,links){
 if(sale?.status!=="completed"||sale.cancelled_at||!sale.sold_at)fail("FISCAL_SALE_REVIEW_REQUIRED");
 if(!Array.isArray(items)||!items.length||items.length>100||!Array.isArray(links))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const gross=moneyCents(sale.subtotal),discount=moneyCents(sale.discount_amount),surcharge=moneyCents(sale.surcharge_amount),total=moneyCents(sale.total_amount),change=moneyCents(sale.change_amount);
 if(gross-discount+surcharge!==total||total<=0)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const lines=items.map(i=>{
  const g=moneyCents(i.line_subtotal),d=moneyCents(i.discount_amount),net=moneyCents(i.line_total);
  if(!i.inventory_item_id||g-d!==net||net<=0)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
  const matches=links.filter(l=>l.model==="65"&&l.target_id===i.inventory_item_id&&l.profile_id!=null&&l.profile_version!=null&&l.catalog_code);
  const link=matches.length===1?matches[0]:null;
  return {targetId:i.inventory_item_id,gross:g,discount:d,net,profileId:link?.profile_id??null,profileVersion:link?.profile_version??null,catalogCode:link?.catalog_code??null};
 });
 const sum=(key)=>lines.reduce((a,b)=>a+BigInt(b[key]),0n);
 if(sum("gross")!==BigInt(gross)||sum("discount")!==BigInt(discount))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const paymentPlan=planFiscalPayments(payments,total);
 const profile=lines[0];
 const profileReady=lines.every(l=>l.profileId!=null&&l.profileId===profile.profileId&&l.profileVersion===profile.profileVersion);
 return {model:"65",gross,discount,surcharge,total,change,lines,paymentPlan,profileReady,requiresFiscalReview:true,transmissionEnabled:false};
}
