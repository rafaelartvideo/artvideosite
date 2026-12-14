// Commercial preview only. No tax calculation, provider request, or issuance.
// Use persisted OS totals; do not recalculate from current catalogue prices.
import {assessOrderFiscalOperation,planOrderDocuments} from "../../../../supabase/functions/_shared/fiscal/source-fiscal-plan.mjs";
export function fiscalCents(value){
  if(value===null||value===undefined||value===""||typeof value==="boolean")return null;
  const s=String(value);
  if(!/^\d{1,11}(?:\.\d{1,2})?$/.test(s))return null;
  const [whole,decimal=""]=s.split(".");
  const cents=Number(whole)*100+Number(decimal.padEnd(2,"0"));
  return Number.isSafeInteger(cents)?cents:null;
}
export function buildOrderFiscalPreview(order,items,usedItems){
  const issues=[];
  const operation=assessOrderFiscalOperation(order);
  let fiscalPlan=null;
  if(operation.eligible)try{fiscalPlan=planOrderDocuments(order);}catch{/* Commercial totals require review. */}
  const service=fiscalCents(order.service_price);
  const products=fiscalCents(order.parts_total);
  const warranty=fiscalCents(order.warranty_amount??0);
  const subtotal=fiscalCents(order.subtotal);
  const discount=fiscalCents(order.discount_amount);
  const final=fiscalCents(order.final_total);
  if(!order.completed_at)issues.push("A OS ainda não foi concluída. Valores podem mudar.");
  if(["disposal","unrepaired_return","return_or_warranty","special_billing"].includes(operation.code))issues.push("Atendimento especial: confira o tomador e a natureza da operação antes de qualquer emissão.");
  if(operation.code==="paid_warranty_review")issues.push("Garantia adicional cobrada: confirme o tratamento fiscal da cobertura antes de emitir uma nota. A cobrança não será classificada automaticamente como produto ou reparo.");
  if([service,products,warranty,subtotal,discount,final].some(v=>v===null))issues.push("Valores comerciais incompletos. Não é possível confirmar a composição fiscal.");
  else if(service+products+warranty!==subtotal||discount>subtotal||subtotal-discount!==final)issues.push("Os totais gravados na OS não fecham. Revise a composição comercial.");
  if(final===0)issues.push("OS sem valor a cobrar. Avalie o tratamento fiscal aplicável.");
  const grouped={service:[],product:[]};
  for(const item of items){
    if(!["service","custom_service","product"].includes(item.item_type)){issues.push("Tipo de item comercial não reconhecido.");continue;}
    const kind=item.item_type==="product"?"product":"service";
    const amount=fiscalCents(item.subtotal);
    if(amount===null)issues.push("Item sem preço final definido: "+String(item.title_snapshot||"Item"));
    grouped[kind].push({id:item.id,title:item.title_snapshot||"Item",quantity:item.quantity,unit:item.unit_snapshot||"",amount,catalogId:item.general_service_id??item.inventory_item_id??null});
  }
  const sums=Object.fromEntries(Object.entries(grouped).map(([key,rows])=>[key,rows.every(r=>r.amount!==null)?rows.reduce((a,r)=>a+r.amount,0):null]));
  // A resolution part may already be included in the persisted products total.
  // Never add consumed parts to the commercial total or infer they are sold.
  if(service!==null&&sums.service!==null&&sums.service!==service)issues.push("O total de serviços inclui valores fora dos itens comerciais listados. Confira os serviços vinculados.");
  if(products!==null&&sums.product!==null&&sums.product!==products)issues.push("O total de peças pode incluir itens da resolução. Confira quais são efetivamente vendidos.");
  if(discount!==null&&discount>0&&service!==null&&products!==null&&service>0&&products>0)issues.push("Há desconto global em uma OS mista. A divisão fiscal do desconto precisa ser revisada.");
  const customer=order.customer;
  const company=customer?.customer_type==="PJ";
  const document=String((company?customer?.cnpj:customer?.document)??"").replace(/\D/g,"");
  const name=String((company?customer?.legal_name:customer?.full_name)??"").trim();
  if(!name||!new RegExp(company?"^\\d{14}$":"^\\d{11}$").test(document))issues.push("Confira o nome e CPF/CNPJ no cadastro do cliente.");
  const addresses=Array.isArray(customer?.addresses)?customer.addresses:[];
  // Never silently choose an arbitrary address when several exist.
  const primary=addresses.filter(a=>a.is_default===true);
  const address=primary.length===1?primary[0]:primary.length===0&&addresses.length===1?addresses[0]:null;
  if(!address||!["street","number","neighborhood","city","state","zip_code"].every(k=>String(address[k]??"").trim())||!(/^\d{8}$/.test(String(address?.zip_code??"").replace(/\D/g,""))))issues.push("Confira o endereço fiscal do cliente.");
  return {service,products,warranty,subtotal,discount,final,grouped,sums,issues,operation,fiscalPlan,customer:{name,document,company,ie:company?customer?.state_registration??null:null,address},consumedCount:Array.isArray(usedItems)?usedItems.length:0};
}
