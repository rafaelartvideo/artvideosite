// Ferramenta de despesa: consulta os cadastros com o acesso do próprio funcionário e cria uma
// proposta. Gravar no Financeiro só acontece na confirmação (RPC uni_confirm_expense).
import { buildExpense, EXPENSE_TEXT_FIELDS, formatBRL, type ExpenseInput, type Foundation } from "./uni-expense-rules.ts";
import { redact } from "./uni-redact.ts";
import { auditUni } from "./uni-storage.ts";
import type { ToolContext, ToolOutcome } from "./uni-tools.ts";

export const EXPENSE_KIND="finance_expense_create";
const VALID_MS=10*60_000;
const SUPERSEDED="Substituída por uma prévia mais nova. Nada foi gravado.";

export async function pendingExpense(db:any,organizationId:string,userId:string):Promise<any|null>{
 const {data}=await db.from("uni_actions").select("id,payload").eq("organization_id",organizationId).eq("user_id",userId)
  .eq("kind",EXPENSE_KIND).eq("status","pending").gt("expires_at",new Date().toISOString()).order("created_at",{ascending:false}).limit(1);
 return Array.isArray(data)?data[0]||null:null;
}
export function readInput(args:any):ExpenseInput{
 const input:ExpenseInput={};
 for(const field of EXPENSE_TEXT_FIELDS){
  const value=args?.[field];
  if((typeof value==="string"||typeof value==="number")&&String(value).trim())input[field]=redact(value,500).trim();
 }
 if(typeof args?.pago==="boolean")input.pago=args.pago;
 return input;
}
export async function prepareExpense(context:ToolContext,args:any):Promise<ToolOutcome>{
 const {db,userClient,organizationId,userId,permissions}=context;
 if(context.expenseProposed)return {label:"Uma despesa por vez",data:{erro:"Já há uma prévia nesta resposta. Peça a confirmação dela antes de preparar outra."}};
 let input=readInput(args);
 if(args?.corrigir_anterior===true){
  const previous=await pendingExpense(db,organizationId,userId);
  if(previous?.payload?.input)input={...previous.payload.input,...input};
 }
 const {data:foundation,error}=await userClient.rpc("load_finance_foundation_v1",{p_organization_id:organizationId});
 if(error||!foundation)throw new Error("tool_query_failed");
 const built=buildExpense(input,foundation as Foundation,{now:new Date(),canSettle:permissions.has("finance.settlements.create"),timeZone:context.company?.timeZone});
 if(!built.ok)return {label:"Despesa incompleta",...(built.prompt?{prompt:{tool:"preparar_despesa",...built.prompt,draft:input}}:{}),data:{situacao:"faltam_dados",faltando:built.faltando,problemas:built.problemas,opcoes:built.opcoes,ja_informado:input,aviso:"Nada foi gravado nem preparado. Pergunte ao funcionário e chame de novo com todos os dados."+(built.prompt?" As opções aparecem como botões na tela: faça a pergunta em uma frase, sem listar as opções.":"")}};
 const {entry,settlement}=built,preview=[...(context.company?.name?[{label:"Empresa",value:context.company.name}]:[]),...built.preview];
 if(permissions.has("finance.payables.view")){
  const {data:similar}=await userClient.from("financial_entries").select("description").eq("organization_id",organizationId).eq("entry_type","payable")
   .eq("original_amount",entry.original_amount).eq("issue_date",entry.issue_date).is("cancelled_at",null).is("reversed_at",null).limit(1);
  if(similar?.length)preview.push({label:"Atenção",value:`Já existe um lançamento de ${formatBRL(Number(entry.original_amount))} nesta data: ${redact(similar[0].description,100)}`});
 }
 // Uma proposta por vez: a anterior deixa de valer antes de a nova existir.
 const {error:cancelError}=await db.from("uni_actions").update({status:"cancelled",decided_at:new Date().toISOString(),result:{message:SUPERSEDED}})
  .eq("organization_id",organizationId).eq("user_id",userId).eq("kind",EXPENSE_KIND).eq("status","pending");
 if(cancelError)throw new Error("tool_query_failed");
 const {data:action,error:insertError}=await db.from("uni_actions").insert({organization_id:organizationId,user_id:userId,thread_id:context.threadId,order_id:null,
  kind:EXPENSE_KIND,channel:context.channel||"crm_web",summary:built.summary,payload:{entry,settlement,preview,input},expires_at:new Date(Date.now()+VALID_MS).toISOString()})
  .select("id,kind,summary,payload,status,expires_at,fingerprint").single();
 if(insertError||!action)throw new Error("tool_query_failed");
 context.expenseProposed=true;
 await auditUni(db,organizationId,userId,"expense_proposed",action.id,{amount:entry.original_amount,channel:context.channel||"crm_web",paid:Boolean(settlement)});
 // A resposta escrita fica neutra: quem mostra o estado (pendente, lançada, descartada) é o cartão.
 return {label:"Despesa preparada para conferência",action,data:{situacao:"aguardando_confirmacao",previa:preview,aviso:"Nada foi gravado: só o botão do cartão grava. Responda apenas \"Preparei a prévia abaixo para conferência.\", sem repetir os dados e sem dizer se foi gravado, pois o cartão mostra o estado."}};
}
