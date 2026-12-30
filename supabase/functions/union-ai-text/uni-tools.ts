// Ferramentas do CRM. Regras:
// - leitura sempre pelo cliente do próprio usuário (RLS), com a empresa filtrada de novo;
// - cada ferramenta exige a mesma permissão da tela correspondente;
// - nenhuma ferramenta altera dados: as de efeito "proposta" criam uma pendência para o funcionário confirmar.
import type { ToolSpec } from "./uni-provider.ts";
import { redact } from "./uni-redact.ts";
import { prepareExpense } from "./uni-expense.ts";
import { financeReport, PERIODS } from "./uni-finance.ts";
import { CARD_ROWS, type UniCard } from "./uni-cards.ts";
import { formatBRL } from "./uni-expense-rules.ts";
import type { FeatureKey } from "./uni-licensing.ts";

export type ToolContext={db:any;userClient:any;organizationId:string;userId:string;permissions:Set<unknown>;threadId:string|null;findKnowledge:(query:string)=>Promise<any[]>;channel?:string;expenseProposed?:boolean;company?:{name:string;timeZone:string};features?:Record<FeatureKey,boolean>};
/** Pergunta com respostas prontas, devolvida por uma ferramenta. `draft` é o que já foi informado. */
export type ToolPrompt={tool:string;field:string;title:string;type:"options"|"date";options:{value:string;label:string}[];draft:Record<string,unknown>};
export type ToolOutcome={data:unknown;label:string;action?:ProposedAction;prompt?:ToolPrompt;card?:UniCard};
export type ProposedAction={id:string;kind:string;summary:string;payload:Record<string,unknown>;status:string;expires_at:string;fingerprint?:string};
// leitura: só consulta. proposta: prepara uma operação que só a confirmação do funcionário executa.
type Tool=ToolSpec&{status:string;effect?:"proposta";allowed:(p:Set<unknown>)=>boolean;run:(context:ToolContext,args:any)=>Promise<ToolOutcome>};

const has=(p:Set<unknown>,...keys:string[])=>keys.every(key=>p.has(key));
const any=(p:Set<unknown>,...keys:string[])=>keys.some(key=>p.has(key));
const text=(value:unknown,max:number)=>redact(value,max).trim();
// Texto de busca seguro para os filtros do PostgREST: sem curingas, vírgulas ou parênteses.
export const searchTerm=(value:unknown)=>String(value??"").normalize("NFKC").replace(/[^\p{L}\p{N} ._/-]/gu," ").replace(/\s+/g," ").trim().slice(0,60);
const schema=(properties:Record<string,unknown>,required:string[]=[])=>({type:"object",properties,required,additionalProperties:false});
const str=(description:string)=>({type:"string",description});
async function rows(query:PromiseLike<{data:any;error:any}>){
 const {data,error}=await query;
 if(error)throw new Error("tool_query_failed");
 return Array.isArray(data)?data:[];
}
const ORDER_COLUMNS="id,os_number,priority,created_at,completed_at,cancelled_at,is_solved,cannot_be_solved,closure_outcome,model,customer_notes,diagnosis,solution,return_reason,return_root_id,customer_id,order_status:order_statuses(name),situation:os_situations(name),equipment_type:equipment_types(name),equipment_brand:equipment_brands(name),equipment_model:equipment_models(name)";
const canReadOrders=(p:Set<unknown>)=>has(p,"orders.view","orders.details.view");

const PRIORITY:Record<string,string>={baixa:"Baixa",normal:"Normal",alta:"Alta",urgente:"Urgente"};

// Prazo da OS: o limite da situação em que ela está agora (SLA), no fuso da empresa.
async function orderDeadlines(context:ToolContext,orders:any[]){
 const open=orders.filter(o=>!o.completed_at&&!o.cancelled_at).map(o=>o.id);
 const result=new Map<string,string>();
 if(!open.length)return result;
 let visits:any[]=[];
 try{visits=await rows(context.userClient.from("service_order_situation_visits").select("service_order_id,sla_due_at").eq("organization_id",context.organizationId).in("service_order_id",open).is("exited_at",null));}
 catch{return result;/* Sem acesso ao prazo, a OS é listada sem ele. */}
 const format=new Intl.DateTimeFormat("pt-BR",{timeZone:context.company?.timeZone||"America/Sao_Paulo",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
 for(const visit of visits){
  const due=Date.parse(visit.sla_due_at||"");
  if(Number.isFinite(due))result.set(visit.service_order_id,format.format(due).replace(",","")+(due<Date.now()?" (vencido)":""));
 }
 return result;
}
const equipmentLabel=(view:any)=>[view.equipamento,view.marca,view.modelo].filter(Boolean).join(" ")||"—";
const ORDER_CARD_COLUMNS=["OS","Equipamento","Situação","Prioridade","Prazo"];
const orderCells=(view:any)=>[String(view.numero??""),equipmentLabel(view),view.situacao||view.status||"—",view.prioridade||"—",view.prazo||"—"];

function orderView(order:any,p:Set<unknown>){
 const equipment=p.has("orders.section.equipment");
 return {
  numero:order.os_number,
  prioridade:PRIORITY[order.priority]||null,
  aberta_em:order.created_at?.slice(0,10),
  concluida_em:order.completed_at?.slice(0,10)||null,
  cancelada:Boolean(order.cancelled_at),
  status:order.order_status?.name||null,
  situacao:order.situation?.name||null,
  equipamento:equipment?text(order.equipment_type?.name,80):undefined,
  marca:equipment?text(order.equipment_brand?.name,80):undefined,
  modelo:equipment?text(order.equipment_model?.name||order.model,120):undefined,
  sintoma:p.has("orders.section.problem")?text(order.return_reason||order.customer_notes,500):undefined,
  diagnostico:p.has("orders.solve")?text(order.diagnosis,600):undefined,
  solucao:p.has("orders.solve")?text(order.solution,600):undefined,
 };
}
export async function findOrder(context:ToolContext,number:unknown){
 const term=searchTerm(number).replace(/^os\s*/i,"");
 if(!term)return null;
 const [order]=await rows(context.userClient.from("service_orders").select(ORDER_COLUMNS)
  .eq("organization_id",context.organizationId).eq("os_number",term).limit(1));
 return order||null;
}
export async function insertAction(context:ToolContext,kind:"order_history_note"|"knowledge_draft",orderId:string,summary:string,payload:Record<string,unknown>):Promise<ProposedAction>{
 const {data,error}=await context.db.from("uni_actions").insert({organization_id:context.organizationId,user_id:context.userId,thread_id:context.threadId,order_id:orderId,kind,summary:summary.slice(0,300),payload})
  .select("id,kind,summary,payload,status,expires_at").single();
 if(error||!data)throw new Error("tool_query_failed");
 return data;
}
const pending=(action:ProposedAction,label:string):ToolOutcome=>({label,action,data:{situacao:"aguardando_confirmacao",aviso:"Nada foi gravado. O funcionário precisa confirmar no cartão exibido."}});

const TOOLS:Tool[]=[
 {
  name:"buscar_ordens_servico",status:"Consultando ordens de serviço",
  description:"Procura ordens de serviço da empresa por número, modelo, sintoma ou nome do cliente.",
  parameters:schema({termo:str("Número da OS, modelo, trecho do sintoma ou nome do cliente"),somente_abertas:{type:"boolean"}},["termo"]),
  allowed:canReadOrders,
  async run(context,args){
   const term=searchTerm(args?.termo);
   if(!term)return {label:"Busca de OS sem termo",data:{ordens:[]}};
   const p=context.permissions;
   const base=()=>{
    let query=context.userClient.from("service_orders").select(ORDER_COLUMNS).eq("organization_id",context.organizationId);
    if(args?.somente_abertas===true)query=query.is("completed_at",null).is("cancelled_at",null);
    return query;
   };
   const filters=[`os_number.eq.${term.replace(/[. ]/g,"")}`];
   if(p.has("orders.section.equipment"))filters.push(`model.ilike.*${term}*`);
   if(p.has("orders.section.problem"))filters.push(`customer_notes.ilike.*${term}*`);
   if(p.has("customers.view")){
    const customers=await rows(context.userClient.from("customers").select("id").eq("organization_id",context.organizationId).ilike("full_name",`%${term}%`).limit(20));
    if(customers.length)filters.push(`customer_id.in.(${customers.map((c:any)=>c.id).join(",")})`);
   }
   const found=await rows(base().or(filters.join(",")).order("created_at",{ascending:false}).limit(8));
   const deadlines=await orderDeadlines(context,found);
   const views=found.map((o:any)=>({...orderView(o,p),prazo:deadlines.get(o.id)||null}));
   const card:UniCard|undefined=found.length?{title:"Ordens de serviço",subtitle:term,columns:ORDER_CARD_COLUMNS,
    rows:views.map((view:any,i:number)=>({cells:orderCells(view),
     href:"/admin/orders/"+found[i].id,...(found.length>1?{pick:"Considere a OS "+view.numero+"."}:{})})),link:{label:"Abrir Ordens de Serviço",href:"/admin/orders"}}:undefined;
   return {label:`Ordens de serviço: ${term}`,data:{ordens:views,limite:8},...(card?{card}:{})};
  },
 },
 {
  name:"detalhar_ordem_servico",status:"Lendo a ordem de serviço",
  description:"Detalhes de uma OS: equipamento, sintoma, diagnóstico, itens, histórico e retornos, conforme o acesso do funcionário.",
  parameters:schema({numero:str("Número da OS")},["numero"]),
  allowed:canReadOrders,
  async run(context,args){
   const order=await findOrder(context,args?.numero);
   if(!order)return {label:"OS não encontrada",data:{erro:"OS não encontrada ou sem acesso."}};
   const p=context.permissions,result:Record<string,unknown>=orderView(order,p);
   const org=context.organizationId;
   const [items,notes,media,related,customer]=await Promise.all([
    p.has("orders.section.parts")?rows(context.userClient.from("service_order_items").select("title_snapshot,item_type,quantity").eq("organization_id",org).eq("service_order_id",order.id).limit(30)):null,
    p.has("orders.section.history")?rows(context.userClient.from("service_order_history_notes").select("content,created_at").eq("organization_id",org).eq("service_order_id",order.id).order("created_at",{ascending:false}).limit(8)):null,
    rows(context.userClient.from("service_order_media").select("id").eq("organization_id",org).eq("service_order_id",order.id).limit(60)),
    rows(context.userClient.from("service_orders").select("os_number,created_at").eq("organization_id",org).eq("return_root_id",order.return_root_id||order.id).limit(10)),
    p.has("customers.view")&&order.customer_id?rows(context.userClient.from("customers").select("full_name").eq("organization_id",org).eq("id",order.customer_id).limit(1)):null,
   ]);
   if(customer)result.cliente=text(customer[0]?.full_name,120);
   if(items)result.itens=items.map((i:any)=>({nome:text(i.title_snapshot,120),tipo:i.item_type,quantidade:i.quantity}));
   if(notes)result.historico=notes.map((n:any)=>({data:n.created_at?.slice(0,10),nota:text(n.content,400)}));
   result.anexos=media.length;
   result.retornos=related.map((r:any)=>r.os_number);
   result.prazo=(await orderDeadlines(context,[order])).get(order.id)||null;
   const card:UniCard={title:`OS ${order.os_number}`,columns:ORDER_CARD_COLUMNS,rows:[{cells:orderCells(result),href:"/admin/orders/"+order.id}],link:{label:"Abrir a OS",href:"/admin/orders/"+order.id}};
   return {label:`OS ${order.os_number}`,data:result,card};
  },
 },
 {
  name:"historico_reparos",status:"Procurando reparos anteriores",
  description:"Reparos já solucionados na empresa para a mesma marca ou modelo, com diagnóstico e solução. Sem dados de clientes.",
  parameters:schema({marca:str("Marca"),modelo:str("Modelo ou chassi")},["modelo"]),
  allowed:p=>canReadOrders(p)&&has(p,"orders.solve","orders.section.equipment"),
  async run(context,args){
   const model=searchTerm(args?.modelo),brand=searchTerm(args?.marca);
   if(!model)return {label:"Histórico sem modelo",data:{reparos:[]}};
   const org=context.organizationId;
   const [brands,models]=await Promise.all([
    brand?rows(context.userClient.from("equipment_brands").select("id").eq("organization_id",org).ilike("name",brand).limit(5)):[],
    rows(context.userClient.from("equipment_models").select("id").eq("organization_id",org).ilike("name",`%${model}%`).limit(20)),
   ]);
   const filters=[`model.ilike.*${model}*`];
   if(models.length)filters.push(`equipment_model_id.in.(${models.map((m:any)=>m.id).join(",")})`);
   let query=context.userClient.from("service_orders").select(ORDER_COLUMNS).eq("organization_id",org).eq("is_solved",true).is("cancelled_at",null).or(filters.join(","));
   if(brands.length)query=query.in("equipment_brand_id",brands.map((b:any)=>b.id));
   const found=await rows(query.order("completed_at",{ascending:false}).limit(6));
   return {label:`Reparos anteriores: ${[brand,model].filter(Boolean).join(" ")}`,data:{reparos:found.map((o:any)=>orderView(o,context.permissions)),observacao:"Reparo semelhante não confirma a causa deste equipamento."}};
  },
 },
 {
  name:"consultar_estoque",status:"Consultando o estoque",
  description:"Itens e peças do estoque por nome ou SKU, com quantidade e localização.",
  parameters:schema({termo:str("Nome ou SKU da peça")},["termo"]),
  allowed:p=>p.has("inventory.view"),
  async run(context,args){
   const term=searchTerm(args?.termo),p=context.permissions;
   if(!term)return {label:"Estoque sem termo",data:{itens:[]}};
   const columns=["name","sku","unit","quantity","min_quantity","storage_shelf","storage_level","storage_compartment"];
   if(p.has("inventory.table.sale_price"))columns.push("sale_price");
   if(p.has("inventory.costs.view"))columns.push("purchase_price","average_cost");
   const found=await rows(context.userClient.from("inventory_items").select(columns.join(",")).eq("organization_id",context.organizationId).eq("is_active",true).is("archived_at",null)
    .or(`name.ilike.*${term}*,sku.ilike.*${term}*`).order("name").limit(10));
   const place=(item:any)=>[item.storage_shelf,item.storage_level,item.storage_compartment].filter(Boolean).join(" / ")||"—";
   const card:UniCard|undefined=found.length?{title:"Estoque",subtitle:term,columns:["Item","Código","Disponível","Localização",...(p.has("inventory.table.sale_price")?["Preço"]:[])],
    rows:found.slice(0,CARD_ROWS).map((item:any)=>({cells:[text(item.name,120),text(item.sku,60)||"—",`${Number(item.quantity||0)} ${text(item.unit,12)}`.trim(),place(item),...(p.has("inventory.table.sale_price")?[item.sale_price==null?"—":formatBRL(Number(item.sale_price))]:[])],
     ...(found.length>1?{pick:"Considere o item de estoque "+(text(item.sku,60)||text(item.name,120))+"."}:{})})),link:{label:"Abrir Estoque",href:"/admin/inventory"}}:undefined;
   return {label:`Estoque: ${term}`,data:{itens:found,limite:10},...(card?{card}:{})};
  },
 },
 {
  name:"consultar_produtos",status:"Pesquisando produtos",
  description:"Catálogo de produtos da empresa por nome, SKU, modelo ou código do fabricante.",
  parameters:schema({termo:str("Nome, SKU, modelo ou código")},["termo"]),
  allowed:p=>p.has("products.view"),
  async run(context,args){
   const term=searchTerm(args?.termo);
   if(!term)return {label:"Produtos sem termo",data:{produtos:[]}};
   const columns=["name","sku","model","manufacturer_code","is_active"];
   if(context.permissions.has("products.table.price"))columns.push("price");
   const found=await rows(context.userClient.from("products").select(columns.join(",")).eq("organization_id",context.organizationId)
    .or(`name.ilike.*${term}*,sku.ilike.*${term}*,model.ilike.*${term}*,manufacturer_code.ilike.*${term}*`).order("name").limit(10));
   const priced=context.permissions.has("products.table.price");
   const card:UniCard|undefined=found.length?{title:"Produtos",subtitle:term,columns:["Produto","Código","Modelo",...(priced?["Preço"]:[]),"Situação"],
    rows:found.slice(0,CARD_ROWS).map((item:any)=>({cells:[text(item.name,120),text(item.sku,60)||"—",text(item.model,80)||"—",...(priced?[item.price==null?"—":formatBRL(Number(item.price))]:[]),item.is_active===false?"Inativo":"Ativo"],
     ...(found.length>1?{pick:"Considere o produto "+(text(item.sku,60)||text(item.name,120))+"."}:{})})),link:{label:"Abrir Produtos",href:"/admin/products"}}:undefined;
   return {label:`Produtos: ${term}`,data:{produtos:found,limite:10},...(card?{card}:{})};
  },
 },
 {
  name:"consultar_clientes",status:"Consultando clientes",
  description:"Localiza clientes pelo nome. Retorna nome, tipo e ordens recentes. Telefone, documento, e-mail e endereço não são fornecidos.",
  parameters:schema({nome:str("Nome ou parte do nome")},["nome"]),
  allowed:p=>p.has("customers.view"),
  async run(context,args){
   const term=searchTerm(args?.nome);
   if(term.length<3)return {label:"Clientes sem termo",data:{erro:"Informe ao menos três letras do nome."}};
   const found=await rows(context.userClient.from("customers").select("id,full_name,customer_type,created_at").eq("organization_id",context.organizationId).ilike("full_name",`%${term}%`).order("full_name").limit(5));
   const result=await Promise.all(found.map(async(c:any)=>({
    nome:text(c.full_name,120),tipo:c.customer_type,cadastrado_em:c.created_at?.slice(0,10),
    ordens:canReadOrders(context.permissions)?(await rows(context.userClient.from("service_orders").select("os_number,created_at,completed_at").eq("organization_id",context.organizationId).eq("customer_id",c.id).order("created_at",{ascending:false}).limit(5)))
     .map((o:any)=>({numero:o.os_number,aberta_em:o.created_at?.slice(0,10),concluida:Boolean(o.completed_at)})):undefined,
   })));
   const card:UniCard|undefined=result.length?{title:"Clientes",subtitle:term,columns:["Cliente","Cadastrado em","Ordens recentes"],
    rows:result.map((c:any)=>({cells:[c.nome,c.cadastrado_em?c.cadastrado_em.split("-").reverse().join("/"):"—",c.ordens?.map((o:any)=>o.numero).join(", ")||"—"],
     ...(result.length>1?{pick:"Considere o cliente "+c.nome+"."}:{})})),link:{label:"Abrir Clientes",href:"/admin/customers"}}:undefined;
   return {label:`Clientes: ${term}`,data:{clientes:result,contato:"Para telefone ou endereço, abra o cadastro no CRM."},...(card?{card}:{})};
  },
 },
 {
  name:"consultar_financeiro",status:"Consultando o financeiro",
  description:"Saldo em aberto a receber ou a pagar num período, com vencidas e parcelas. Use 'semana' para esta semana e 'proximos_7_dias' para os próximos sete dias.",
  parameters:schema({tipo:{type:"string",enum:["receber","pagar"]},periodo:{type:"string",enum:[...PERIODS]},de:str("Início AAAA-MM-DD, só em período personalizado"),ate:str("Fim AAAA-MM-DD, só em período personalizado")},["tipo","periodo"]),
  allowed:p=>any(p,"finance.receivables.view","finance.payables.view"),
  async run(context,args){
   const payable=args?.tipo==="pagar";
   if(!context.permissions.has(payable?"finance.payables.view":"finance.receivables.view"))return {label:"Financeiro sem acesso",data:{erro:"Sem permissão para este tipo de lançamento."}};
   const report=await financeReport(context.userClient,context.organizationId,args,context.company?.timeZone);
   return report||{label:"Período inválido",data:{erro:"Informe o início e o fim do período no formato AAAA-MM-DD."}};
  },
 },
 {
  name:"consultar_logistica",status:"Consultando a logística",
  description:"Coletas e entregas em andamento ou previstas: situação, tipo, OS e janela de horário. Sem endereço ou contato.",
  parameters:schema({numero_os:str("Filtrar pelo número da OS (opcional)")}),
  allowed:p=>any(p,"field_tracking.view","field_tracking.jobs.view"),
  async run(context,args){
   const number=searchTerm(args?.numero_os);
   let query=context.userClient.from("logistics_jobs").select("kind,status,order_number,window_start,window_end,assigned_at,finished_at").eq("organization_id",context.organizationId);
   query=number?query.eq("order_number",number):query.is("finished_at",null);
   const found=await rows(query.order("created_at",{ascending:false}).limit(15));
   return {label:number?`Logística da OS ${number}`:"Logística em andamento",data:{deslocamentos:found,limite:15}};
  },
 },
 {
  name:"buscar_base_tecnica",status:"Pesquisando a base técnica",
  description:"Pesquisa manuais, boletins, procedimentos e reparos validados aprovados. Cite o título do que usar.",
  parameters:schema({consulta:str("Equipamento, modelo, sintoma ou procedimento")},["consulta"]),
  allowed:p=>p.has("uni.use"),
  async run(context,args){
   const query=text(args?.consulta,400);
   const found=query?await context.findKnowledge(query):[];
   return {label:`Base técnica: ${searchTerm(query)||"consulta"}`,data:{registros:found.map((k:any)=>({titulo:text(k.title,180),conteudo:text(k.body,1200),tipo:k.source_kind,origem:k.scope==="union"?"Base Union":"Base da empresa"}))},
    // As fontes encontradas entram nas referências da resposta.
    ...(found.length?{knowledge:found}:{})} as ToolOutcome;
  },
 },
 {
  name:"propor_nota_os",effect:"proposta",status:"Preparando a ação",
  description:"Prepara uma nota para o histórico de uma OS. Só é gravada depois que o funcionário confirmar. Use apenas quando ele pedir o registro.",
  parameters:schema({numero:str("Número da OS"),texto:str("Texto exato da nota, sem dados pessoais")},["numero","texto"]),
  allowed:p=>canReadOrders(p)&&has(p,"orders.history.create"),
  async run(context,args){
   const order=await findOrder(context,args?.numero),note=text(args?.texto,1500);
   if(!order||!note)return {label:"Nota não preparada",data:{erro:"OS não encontrada ou texto vazio."}};
   const action=await insertAction(context,"order_history_note",order.id,`Registrar nota no histórico da OS ${order.os_number}`,{os_number:order.os_number,content:note});
   return pending(action,`Ação preparada para a OS ${order.os_number}`);
  },
 },
 {
  name:"propor_memoria_tecnica",effect:"proposta",status:"Preparando a ação",
  description:"Prepara o rascunho de memória técnica de um reparo concluído. Use somente com testes, causa e solução confirmados pelo técnico.",
  parameters:schema({numero:str("Número da OS"),categoria:str("Equipamento"),marca:str("Marca"),modelo:str("Modelo ou chassi"),componente:str("Componente"),sintomas:str("Sintomas"),testes:str("Testes e resultados"),causa:str("Causa confirmada"),solucao:str("Solução aplicada")},["numero","categoria","marca","modelo","sintomas","testes","causa","solucao"]),
  allowed:p=>canReadOrders(p)&&has(p,"uni.knowledge.manage"),
  async run(context,args){
   const order=await findOrder(context,args?.numero);
   const fields={category:text(args?.categoria,100),brand:text(args?.marca,100),model:text(args?.modelo,120),component:text(args?.componente,120),symptoms:text(args?.sintomas,1200),tests:text(args?.testes,1600),cause:text(args?.causa,1200),solution:text(args?.solucao,1600)};
   if(!order)return {label:"Memória não preparada",data:{erro:"OS não encontrada."}};
   if(order.is_solved!==true||!order.completed_at||order.cancelled_at||order.closure_outcome||order.cannot_be_solved===true)return {label:"Memória não preparada",data:{erro:"Somente reparos concluídos e solucionados geram memória técnica."}};
   if(Object.entries(fields).some(([key,value])=>key!=="component"&&!value))return {label:"Memória não preparada",data:{erro:"Faltam campos obrigatórios. Pergunte ao técnico."}};
   const action=await insertAction(context,"knowledge_draft",order.id,`Enviar o reparo da OS ${order.os_number} para revisão na base técnica`,{os_number:order.os_number,...fields});
   return pending(action,`Ação preparada para a OS ${order.os_number}`);
  },
 },
 {
  name:"preparar_despesa",effect:"proposta",status:"Preparando a despesa",
  description:"Prepara o lançamento de UMA despesa no Financeiro para o funcionário conferir e confirmar. Envie somente o que ele informou, sem deduzir forma de pagamento, conta, datas ou se foi paga. A ferramenta confere categorias, contas e formas reais e diz o que falta.",
  parameters:schema({
   descricao:str("Do que é a despesa, em poucas palavras"),
   valor:str("Valor em reais, exatamente como informado, ex.: 150,00"),
   categoria:str("Categoria citada ou o assunto da despesa, ex.: combustível"),
   pago:{type:"boolean",description:"true se já foi paga; false se fica em aberto. Omita se não foi dito."},
   data:str("Data da despesa: hoje, ontem ou AAAA-MM-DD"),
   data_pagamento:str("Data do pagamento, se diferente da despesa"),
   vencimento:str("Vencimento, quando fica em aberto"),
   forma_pagamento:str("Pix, dinheiro, cartão de débito, cartão de crédito, boleto, transferência"),
   conta:str("Conta ou caixa de onde saiu o dinheiro, se citado"),
   fornecedor:str("Fornecedor, se citado"),
   observacao:str("Observação, se citada"),
   corrigir_anterior:{type:"boolean",description:"true para ajustar a prévia pendente: envie só o que mudou"},
  }),
  allowed:p=>p.has("finance.payables.create"),
  run:prepareExpense,
 },
];
export const toolEffect=(name:string)=>TOOLS.find(tool=>tool.name===name)?.effect||"leitura";
// Cada ferramenta pertence a um recurso contratável; sem o recurso ela não é oferecida nem executada.
export const TOOL_FEATURE:Record<string,FeatureKey>={
 buscar_ordens_servico:"orders_query",detalhar_ordem_servico:"orders_query",historico_reparos:"orders_query",
 consultar_estoque:"stock_tools",consultar_produtos:"stock_tools",consultar_clientes:"customer_tools",
 consultar_financeiro:"finance_query",consultar_logistica:"logistics_tools",buscar_base_tecnica:"knowledge_base",
 propor_nota_os:"orders_operations",propor_memoria_tecnica:"technical_memory",preparar_despesa:"finance_operations",
};
const licensed=(name:string,features?:Record<FeatureKey,boolean>)=>!features||features[TOOL_FEATURE[name]]===true;
export function availableTools(permissions:Set<unknown>,features?:Record<FeatureKey,boolean>):ToolSpec[]{
 return TOOLS.filter(tool=>tool.allowed(permissions)&&licensed(tool.name,features)).map(({name,description,parameters})=>({name,description,parameters}));
}
export const toolStatus=(name:string)=>TOOLS.find(tool=>tool.name===name)?.status||"Consultando o CRM";
export async function runTool(context:ToolContext,name:string,rawArgs:string):Promise<ToolOutcome&{knowledge?:any[]}>{
 const tool=TOOLS.find(item=>item.name===name);
 // A permissão é conferida de novo na execução: o modelo não escolhe o que pode chamar.
 if(!tool||!tool.allowed(context.permissions)||!licensed(name,context.features))return {label:"Consulta não autorizada",data:{erro:"Ferramenta indisponível para este perfil."}};
 let args:unknown;
 try{args=JSON.parse(rawArgs);}catch{return {label:"Consulta inválida",data:{erro:"Argumentos inválidos."}};}
 try{return await tool.run(context,args);}
 catch{return {label:"Consulta indisponível",data:{erro:"Não foi possível consultar o CRM agora. Não presuma o resultado."}};}
}
