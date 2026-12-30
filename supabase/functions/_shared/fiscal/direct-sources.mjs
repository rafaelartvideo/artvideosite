// Vendas do PDV e pedidos de venda como origem da NFC-e. Só leitura: preenche o
// formulário e confere a venda antes de criar ou transmitir o documento.
import {allocateFiscalDiscount,moneyCents} from "./source-fiscal-plan.mjs";
import {money} from "./direct-payloads.mjs";

const fail=code=>{throw Error(code)};
const rows=r=>{if(r.error)fail("FISCAL_DIRECT_PERSISTENCE_UNAVAILABLE");return r.data};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAYMENT_CODES={cash:"01",pix:"17",credit_card:"03",debit_card:"04",boleto:"15"};
const CUSTOMER="customer_type,full_name,legal_name,document,cnpj,addresses:customer_addresses(street,number,neighborhood,city,state,zip_code,is_default)";
export const SOURCE_PERMISSIONS={pdv:["pdv.view","customers.view"],sale:["sales.view","customers.view","customers.addresses.view"]};

export function sourceAccess(type,permitted){
 if(!Object.hasOwn(SOURCE_PERMISSIONS,type??""))fail("FISCAL_SALE_REVIEW_REQUIRED");
 if(!SOURCE_PERMISSIONS[type].every(permitted))fail("FISCAL_ACCESS_DENIED");
 return type;
}

// Situação que permite emitir: paga, não cancelada e sem acréscimo.
// Pedido segue as condições da NF-e: pago e entregue (a devolução é conferida à parte).
export function eligibleSource(type,sale){
 if(!sale||sale.cancelled_at)return false;
 if(type==="pdv")return sale.status==="completed"&&moneyCents(sale.surcharge_amount)===0;
 return sale.status==="confirmed"&&sale.payment_status==="paid"&&sale.fulfillment_status==="delivered"&&!!sale.fulfilled_at;
}
const header=type=>type==="pdv"
 ?{table:"pdv_sales",columns:"id,organization_id,sale_number,status,customer_id,subtotal,discount_amount,surcharge_amount,total_amount,sold_at,cancelled_at",date:"sold_at",number:"sale_number"}
 :{table:"sales_orders",columns:"id,organization_id,order_number,status,payment_status,fulfillment_status,fulfilled_at,customer_id,subtotal,discount_amount,total_amount,financial_entry_id,updated_at,cancelled_at",date:"updated_at",number:"order_number"};

async function readSale(acting,organizationId,type,id){
 if(!UUID.test(id??""))fail("FISCAL_SALE_REVIEW_REQUIRED");
 const spec=header(type);
 const sale=rows(await acting.from(spec.table).select(spec.columns).eq("organization_id",organizationId).eq("id",id).maybeSingle());
 if(!sale||sale.organization_id!==organizationId)fail("FISCAL_ACCESS_DENIED");
 return sale;
}

async function returnedSales(admin,organizationId,ids){
 if(!ids.length)return new Set();
 return new Set(rows(await admin.from("sales_order_returns").select("order_id").eq("organization_id",organizationId).in("order_id",ids)).map(r=>r.order_id));
}
// NFC-e de produção que já ocupa o pedido: impede uma NF-e da mesma venda.
export async function activeSaleNfce({admin,organizationId,saleIds}){
 if(!saleIds.length)return [];
 const found=rows(await admin.from("fiscal_direct_documents").select("source_id,state").eq("organization_id",organizationId).eq("source_type","sale").eq("environment",1).in("source_id",saleIds));
 return found.filter(d=>!["discarded","cancelled","rejected"].includes(d.state));
}
const lineSignature=list=>list.map(x=>Number(x.quantity)+":"+moneyCents(x.unit_price)).sort().join("|");

export async function assertSource({acting,admin,organizationId,type,id,totalCents,items}){
 const sale=await readSale(acting,organizationId,type,id);
 if(!eligibleSource(type,sale)||moneyCents(sale.total_amount)!==totalCents)fail("FISCAL_SALE_REVIEW_REQUIRED");
 // Os itens do documento precisam ser os da venda, não só o total.
 const lines=rows(await acting.from(type==="pdv"?"pdv_sale_items":"sales_order_items").select("quantity,unit_price").eq("organization_id",organizationId).eq(type==="pdv"?"sale_id":"order_id",id).limit(11));
 if(!items||lineSignature(lines)!==lineSignature(items))fail("FISCAL_SALE_REVIEW_REQUIRED");
 if(type==="sale"){
  if((await returnedSales(admin,organizationId,[id])).size)fail("FISCAL_SALE_REVIEW_REQUIRED");
  const goods=rows(await admin.from("fiscal_goods_production_operations").select("id,state").eq("organization_id",organizationId).eq("sales_order_id",id).limit(20));
  if(goods.some(g=>!["discarded","deleted","cancelled"].includes(g.state)))fail("FISCAL_SALE_ALREADY_INVOICED");
 }
 return sale.id;
}

export async function listSources({acting,admin,organizationId,type,search}){
 const spec=header(type);
 let query=acting.from(spec.table).select(spec.columns+",customer:customers(full_name,legal_name)").eq("organization_id",organizationId).is("cancelled_at",null);
 query=type==="pdv"?query.eq("status","completed"):query.eq("status","confirmed").eq("payment_status","paid").eq("fulfillment_status","delivered");
 const number=String(search??"").trim();
 if(/^\d{1,12}$/.test(number))query=query.eq(spec.number,Number(number));
 const list=rows(await query.order(spec.date,{ascending:false}).limit(30));
 const returned=type==="sale"?await returnedSales(admin,organizationId,list.map(s=>s.id)):new Set();
 return {rows:list.filter(s=>eligibleSource(type,s)&&!returned.has(s.id)).map(s=>({id:s.id,number:String(s[spec.number]??""),date:s[spec.date]??null,totalCents:moneyCents(s.total_amount),customer:s.customer?.legal_name||s.customer?.full_name||null}))};
}

export function sourceRecipient(customer){
 if(!customer)return null;
 const addresses=Array.isArray(customer.addresses)?customer.addresses:[];
 const defaults=addresses.filter(a=>a.is_default===true);
 const address=defaults.length===1?defaults[0]:defaults.length===0&&addresses.length===1?addresses[0]:null;
 const company=customer.customer_type==="PJ";
 return {name:String((company?customer.legal_name:customer.full_name)??"").trim().slice(0,60),tax_id:String((company?customer.cnpj:customer.document)??"").replace(/\D/g,""),
  address:{street:address?.street??"",number:address?.number??"",district:address?.neighborhood??"",city:address?.city??"",uf:String(address?.state??"").toUpperCase(),municipality:"",postal_code:String(address?.zip_code??"").replace(/\D/g,"")}};
}

// Quantidade precisa ser inteira; o desconto geral do pedido é rateado por item.
export function sourceItems(type,lines,discountCents,links){
 if(!Array.isArray(lines)||!lines.length||lines.length>10)fail("FISCAL_DIRECT_ITEMS_INVALID");
 const parsed=lines.map(line=>{
  const quantity=Number(line.quantity),unit=moneyCents(line.unit_price);
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>9999)fail("FISCAL_DIRECT_ITEMS_INVALID");
  const gross=unit*quantity;
  if(moneyCents(type==="pdv"?line.line_subtotal:line.line_total)!==gross)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
  return {line,quantity,unit,gross};
 });
 const discounts=type==="pdv"?parsed.map(x=>moneyCents(x.line.discount_amount)):allocateFiscalDiscount(parsed.map(x=>x.gross),discountCents);
 return parsed.map((x,i)=>{
  const matches=links.filter(l=>l.target_id===x.line.inventory_item_id&&l.catalog_code);
  return {catalog_code:matches.length===1?matches[0].catalog_code:"",profile_id:matches.length===1?matches[0].profile_id:null,
   description:String(x.line.product_name_snapshot??"").trim().slice(0,120),quantity:String(x.quantity),unit_price:money(x.unit),discount:money(discounts[i])};
 });
}

export async function loadSource({acting,admin,organizationId,type,id,resolveLinks,environment}){
 const sale=await readSale(acting,organizationId,type,id);
 if(!eligibleSource(type,sale)||type==="sale"&&(await returnedSales(admin,organizationId,[id])).size)fail("FISCAL_SALE_REVIEW_REQUIRED");
 const lines=rows(type==="pdv"
  ?await acting.from("pdv_sale_items").select("id,inventory_item_id,product_name_snapshot,quantity,unit_price,line_subtotal,discount_amount,line_total").eq("organization_id",organizationId).eq("sale_id",id).order("id").limit(11)
  :await acting.from("sales_order_items").select("id,inventory_item_id,product_name_snapshot,quantity,unit_price,line_total").eq("organization_id",organizationId).eq("order_id",id).order("id").limit(11));
 let payments;
 if(type==="pdv"){
  payments=rows(await acting.from("pdv_sale_payments").select("method_type_snapshot,amount").eq("organization_id",organizationId).eq("sale_id",id).order("id").limit(11)).map(p=>({type:p.method_type_snapshot,amount:p.amount}));
 }else{
  const paid=rows(await admin.from("financial_settlements").select("payment_method_id,principal_amount").eq("organization_id",organizationId).eq("financial_entry_id",sale.financial_entry_id??"00000000-0000-0000-0000-000000000000").is("reversed_at",null).limit(11));
  const methods=paid.length?rows(await admin.from("financial_payment_methods").select("id,method_type").eq("organization_id",organizationId).in("id",[...new Set(paid.map(p=>p.payment_method_id))])):[];
  payments=paid.map(p=>({type:methods.find(m=>m.id===p.payment_method_id)?.method_type,amount:p.principal_amount}));
 }
 const ids=[...new Set(lines.map(l=>l.inventory_item_id).filter(Boolean))];
 const links=ids.length?await resolveLinks(ids,environment):[];
 const items=sourceItems(type,lines,moneyCents(sale.discount_amount),links);
 const customer=sale.customer_id?rows(await acting.from("customers").select(CUSTOMER).eq("organization_id",organizationId).eq("id",sale.customer_id).maybeSingle()):null;
 const alerts=[];
 if(!customer)alerts.push("A venda não tem cliente. Informe o destinatário: a NFC-e exige CPF ou CNPJ e endereço.");
 if(items.some(i=>!i.catalog_code))alerts.push("Há produtos sem vínculo fiscal de NFC-e. Escolha o perfil de cada item.");
 if(payments.some(p=>!PAYMENT_CODES[p.type]))alerts.push("Confira a forma de pagamento: a original não tem código fiscal correspondente.");
 return {sourceType:type,sourceId:sale.id,totalCents:moneyCents(sale.total_amount),customer:sourceRecipient(customer),items,
  payments:payments.map(p=>({type:PAYMENT_CODES[p.type]??"",amount:money(moneyCents(p.amount))})),alerts};
}
