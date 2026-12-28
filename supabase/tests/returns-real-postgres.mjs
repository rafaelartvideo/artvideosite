// Retornos, garantia, descontos e custos num PostgreSQL de verdade, com as funções de permissão,
// as RLS e os fluxos de OS reais (baseline de produção + migrations). Nada é simulado nas regras do
// sistema; o scaffold só recria a plataforma Supabase (auth, storage, cron).
//
// Precisa de um cluster DESCARTÁVEL e vazio em 127.0.0.1 (o teste cria papéis e banco):
//   PG_MODULE=<pasta externa>/node_modules/pg/lib/index.js PGPORT=54329 node supabase/tests/returns-real-postgres.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROLES, UNSUPPORTED_EXT, scaffold } from "../../scripts/supabase-baseline/verify/scaffold.mjs";

if (!process.env.PG_MODULE || !process.env.PGPORT) throw new Error("Defina PG_MODULE e PGPORT (cluster descartável).");
const { default: pg } = await import(pathToFileURL(process.env.PG_MODULE).href);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = path.join(repo, "supabase/migrations");
const NEW = ["20261227220000", "20261227220100", "20261227220200"];
const DB = "returns_test";

const connect = async (database) => {
  const client = new pg.Client({ host: "127.0.0.1", port: Number(process.env.PGPORT), user: "postgres", database });
  await client.connect();
  return client;
};

let total = 0;
let failures = 0;
const check = (condition, message) => {
  total += 1;
  if (!condition) { failures += 1; console.log("FALHOU:", message); }
};
const section = (name) => console.log(`\n== ${name}`);

const admin = await connect("postgres");
const existing = await admin.query("select 1 from pg_roles where rolname = any($1)", [ROLES]);
if (existing.rowCount) throw new Error("O cluster não está vazio: use um cluster descartável novo.");
await admin.query(`create database ${DB} template template0 encoding 'UTF8'`);
await admin.end();

const db = await connect(DB);
await scaffold({ exec: (sql) => db.query(sql) });
const migration = (file) => {
  let sql = fs.readFileSync(path.join(dir, file), "utf8");
  if (file.endsWith("_production_baseline.sql")) {
    sql = sql.split("\n").map((line) => /^create extension/.test(line) && UNSUPPORTED_EXT.some((e) => line.includes(` ${e} `)) ? `-- ${line}` : line).join("\n");
  }
  return sql;
};
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && f.slice(0, 14) >= "20261218150000").sort();
for (const file of files.filter((f) => !NEW.includes(f.slice(0, 14)))) {
  await db.query(migration(file));
  await db.query("reset all");
}
await db.query("set search_path = public, extensions");

const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const value = async (sql, params) => Object.values(await one(sql, params))[0];

// Chamada como o usuário do aplicativo: papel authenticated, RLS ativa, JWT com o id dele.
const as = async (user, sql, params, { client = db, role = "authenticated" } = {}) => {
  await client.query("begin");
  try {
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [user || ""]);
    await client.query(`set local role ${role}`);
    const result = await client.query(sql, params);
    await client.query("commit");
    return result.rows;
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
};
const call = async (user, sql, params, options) => Object.values((await as(user, sql, params, options))[0])[0];
const denied = async (user, sql, params, pattern, message, options) => {
  try {
    await as(user, sql, params, options);
    check(false, `${message} (não falhou)`);
  } catch (error) {
    check(pattern.test(`${error.code} ${error.message}`), `${message} -> ${error.code} ${error.message}`);
  }
};

// ---------------------------------------------------------------- dados
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(10);
const OTHER = id(11);
const KEYS = [
  "orders.view", "orders.view_all", "orders.create", "orders.edit", "orders.update", "orders.complete", "orders.cancel",
  "orders.details.view", "orders.solve", "orders.warranty.price.edit",
  "finance.receivables.view", "finance.receivables.edit", "inventory.movements.create", "inventory.view",
];
for (const [key, name] of [["orders", "Ordens de Serviço"], ["finance", "Financeiro"], ["inventory", "Estoque"], ["customers", "Clientes"]]) {
  await db.query("insert into public.system_modules(key,name,category) values($1,$2,'operation') on conflict (key) do nothing", [key, name]);
}
for (const key of KEYS) await db.query("insert into public.permissions(key) values($1) on conflict (key) do nothing", [key]);
for (const [org, name] of [[ORG, "Empresa Teste A"], [OTHER, "Empresa Teste B"]]) {
  await db.query("insert into public.organizations(id,name,slug,status) values($1,$2,$3,'active')", [org, name, name.toLowerCase().replace(/\s+/g, "-")]);
  for (const module of ["orders", "finance", "inventory", "customers"]) {
    await db.query("insert into public.organization_modules(organization_id,module_key,is_enabled) values($1,$2,true) on conflict (organization_id,module_key) do update set is_enabled=true", [org, module]);
  }
}
let userSeq = 100;
const createUser = async (name, keys, org = ORG) => {
  userSeq += 1;
  const user = id(userSeq);
  await db.query("insert into auth.users(id,email) values($1,$2)", [user, `${name}@teste.invalid`]);
  await db.query("insert into public.profiles(id,username) values($1,$2) on conflict (id) do update set username=excluded.username", [user, `${name}.teste`]);
  const role = await value("insert into public.roles(name,organization_id) values($1,$2) returning id", [`Perfil ${name}`, org]);
  await db.query("delete from public.role_permissions where role_id=$1", [role]);
  await db.query("insert into public.role_permissions(role_id,permission_id) select $1,id from public.permissions where key=any($2)", [role, keys]);
  // Funções antigas de OS leem o papel do perfil (private.has_permission).
  await db.query("update public.profiles set role_id=$2 where id=$1", [user, role]);
  await db.query("insert into public.organization_members(organization_id,user_id,role_id,status) values($1,$2,$3,'active') on conflict (organization_id,user_id) do update set role_id=excluded.role_id,status='active'", [org, user, role]);
  return user;
};
const gestor = await createUser("gestor", KEYS);
const somenteOs = await createUser("somenteos", ["orders.view", "orders.edit"]);
const finVer = await createUser("finver", ["orders.view", "finance.receivables.view"]);
const finEditar = await createUser("fineditar", ["orders.view", "finance.receivables.edit"]);
const semPermissao = await createUser("sempermissao", []);
const painelTodas = await createUser("painel", ["orders.view", "orders.view_all"]);
const tecnico = await createUser("tecnico", ["orders.view"]);
const forasteiro = await createUser("forasteiro", KEYS, OTHER);

// Gatilhos de OS consultam o usuário logado também nas inserções de preparação.
const setup = async (sql, params) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [gestor]);
  try { return await rows(sql, params); } finally { await db.query("select set_config('request.jwt.claim.sub', '', false)"); }
};
const insert = async (table, data) => {
  const keys = Object.keys(data);
  return (await setup(`insert into public.${table}(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`, Object.values(data)))[0].id;
};

// Status fixos: a preparação é feita sem usuário logado, como o provisionamento.
const status = await value("insert into public.order_statuses(organization_id,name,slug) values($1,'Aberta','aberta-teste') returning id", [ORG]);
const customer = await insert("customers", { organization_id: ORG, full_name: "Cliente de Teste" });
const service = await insert("general_services", { organization_id: ORG, name: "Reparo", price: 200, max_discount_amount: 50, max_discount_percentage: 25 });
const equipment = await insert("equipment_types", { organization_id: ORG, name: "Televisor", slug: "televisor-teste" });
await setup("insert into public.equipment_type_general_services(organization_id,equipment_type_id,general_service_id) values($1,$2,$3)", [ORG, equipment, service]);
await insert("equipment_warranty_options", { organization_id: ORG, equipment_type_id: equipment, label: "Garantia 90 dias", warranty_days: 90, is_default: true });
const warranty180 = await insert("equipment_warranty_options", { organization_id: ORG, equipment_type_id: equipment, label: "Garantia estendida", warranty_days: 180, price: 60, is_default: false });
const paidType = await insert("service_types", { organization_id: ORG, title: "Orçamento com garantia", quote_workflow_enabled: true, generates_warranty: true, charge_customer: true });
const manufacturerType = await insert("service_types", { organization_id: ORG, title: "Garantia de fabricante", charge_customer: false });
// As situações automáticas são do sistema: usa a que o fluxo semeou ou cria uma comum com o mesmo nome.
const seeded = await rows("select id from public.os_situations where organization_id=$1 and is_active and (automation_key='assessment' or lower(name)='aguardando avaliação') limit 1", [ORG]);
const situation = seeded[0]?.id ?? await insert("os_situations", { organization_id: ORG, name: "Aguardando avaliação", slug: "aguardando-avaliacao-teste", is_active: true });
const part = await insert("inventory_items", { organization_id: ORG, name: "Placa", average_cost: 40, sale_price: 100, quantity: 100 });
const partNoCost = await insert("inventory_items", { organization_id: ORG, name: "Cabo sem custo", sale_price: 10, quantity: 100 });

// Regra real da empresa: baixa direta de peças na solução, sem pedido ao estoque.
await setup("insert into public.organization_order_rules(organization_id,scope,rules) values($1,'company','{\"parts_request_required\":false}'::jsonb)", [ORG]);
let serial = 0;
const newOrder = (type = paidType) => {
  serial += 1;
  return insert("service_orders", {
    organization_id: ORG, customer_id: customer, status_id: status, situation_id: situation,
    service_type_id: type, commercial_pricing_enabled: true, equipment_type_id: equipment, serial_number: `SERIE-${serial}`,
  });
};
const approve = (order) => setup("insert into public.service_order_quote_proposals(organization_id,service_order_id,status,approved_at) values($1,$2,'approved',now())", [ORG, order]);
// Como no sistema, o valor da OS vem dos itens (serviço e peças).
const addService = (order) => setup("insert into public.service_order_items(service_order_id,organization_id,item_type,general_service_id,title_snapshot,quantity,unit_price,unit_snapshot,subtotal) values($1,$2,'service',$3,'Reparo',1,200,'serviço',200)", [order, ORG, service]);
const solve = async (order, items = [], paid = false) => {
  for (const item of items) {
    await setup("insert into public.service_order_items(service_order_id,organization_id,item_type,inventory_item_id,title_snapshot,quantity,unit_price,unit_snapshot,subtotal) select $1,$2,'product',id,name,$4::int,sale_price,'un',sale_price*$4::int from public.inventory_items where id=$3", [order, ORG, item.inventory_item_id, item.quantity]);
  }
  // OS paga: o orçamento é aprovado depois de montados os itens.
  if (paid) await approve(order);
  return as(gestor, "select public.resolve_service_order($1,$2,$3,$4::jsonb)", [order, "Diagnóstico de teste", "Solução de teste", JSON.stringify(items)]);
};
const complete = (order, discount = 0, payload = {}) => call(gestor, "select public.complete_service_order_v2($1,null,'amount',$2,$3::jsonb)", [order, discount, JSON.stringify(payload)]);
const issue = (order, option = null, options) => call(gestor, "select public.issue_service_order_warranty_v1($1,$2,$3)", [ORG, order, option], options);
const openReturn = (order) => call(gestor, "select public.create_service_order_return_v1($1,$2)", [order, "Voltou com o mesmo defeito"]);
const classify = (order, kind) => call(gestor, "select public.classify_service_order_return_v2($1,$2,$3,$4,$5)", [ORG, order, kind, "Diagnóstico do retorno", "Solução do retorno"]);
const certificate = (order) => one("select starts_at::text s, expires_at::text e, warranty_days d, warranty_option_label l, snapshot from public.service_order_warranty_certificates where service_order_id=$1", [order]);
// Passagem do tempo: recua a conclusão e o certificado em N dias (sem gatilhos).
const age = async (order, days) => {
  await db.query("begin");
  await db.query("set local session_replication_role = replica");
  await db.query("update public.service_orders set completed_at = completed_at - make_interval(days => $2) where id=$1", [order, days]);
  await db.query("update public.service_order_warranty_certificates set starts_at = starts_at - $2::int, expires_at = expires_at - $2::int where service_order_id=$1", [order, days]);
  await db.query("commit");
};
const rootWithCertificate = async (days = 30, discount = 0, items = []) => {
  const order = await newOrder();
  await addService(order);
  await solve(order, items, true);
  await complete(order, discount);
  await issue(order);
  if (days) await age(order, days);
  return order;
};
const coveredReturn = async (from, items = [{ inventory_item_id: part, quantity: 1 }]) => {
  const order = await openReturn(from);
  await classify(order, "same_part");
  await solve(order, items);
  const result = await complete(order);
  return { order, result };
};
// Nenhuma função do sistema marca cortesia hoje: a classificação é gravada direto no retorno aberto.
const courtesyReturn = async (from, items = [{ inventory_item_id: part, quantity: 1 }]) => {
  const order = await openReturn(from);
  await db.query("begin");
  await db.query("set local session_replication_role = replica");
  await db.query("update public.service_orders set return_classification='courtesy' where id=$1", [order]);
  await db.query("commit");
  await solve(order, items);
  const result = await complete(order);
  return { order, result };
};
const today = await value("select (now() at time zone 'America/Sao_Paulo')::date::text");

// ---------------------------------------------------------------- comportamento atual (antes)
section("Antes das migrations (comportamento de produção)");
const legacyRoot = await rootWithCertificate(30, 30);
const legacy = await coveredReturn(legacyRoot);
await issue(legacy.order);
const legacyBefore = await certificate(legacy.order);
const legacyRootCertificate = await certificate(legacyRoot);
check(legacyBefore.s === today && legacyBefore.e > legacyRootCertificate.e, `hoje o retorno coberto reinicia o prazo: ${legacyRootCertificate.e} virou ${legacyBefore.e}`);
check(Number(legacy.result.final_total) === 0 && Number(legacy.result.discount_amount) === Number(legacy.result.subtotal) && Number(legacy.result.subtotal) === 100, `retorno coberto não cobra e grava cobertura como desconto: ${JSON.stringify({ sub: legacy.result.subtotal, desc: legacy.result.discount_amount, total: legacy.result.final_total })}`);

const oldCourtesyRoot = await rootWithCertificate(30);
const oldCourtesy = await courtesyReturn(oldCourtesyRoot);
await issue(oldCourtesy.order);
const oldCourtesyBefore = await certificate(oldCourtesy.order);
check(oldCourtesyBefore.s === today && oldCourtesyBefore.e > (await certificate(oldCourtesyRoot)).e, "hoje a cortesia também reinicia o prazo");

const originalDashboard = await value("select pg_get_functiondef('public.load_admin_dashboard_overview_v3(uuid,integer,boolean,boolean,boolean,boolean,boolean,boolean,timestamptz,uuid,timestamptz,uuid,integer)'::regprocedure)");
await db.query(originalDashboard.replace("FUNCTION public.load_admin_dashboard_overview_v3(", "FUNCTION public.dashboard_before_test("));
const completeBefore = await value("select md5(prosrc) from pg_proc where proname='complete_service_order_v2'");

// ---------------------------------------------------------------- aplicar
section("Aplicar as três migrations (duas vezes)");
for (let round = 0; round < 2; round += 1) {
  for (const file of files.filter((f) => NEW.includes(f.slice(0, 14)))) await db.query(migration(file));
}
await db.query("reset all");
await db.query("set search_path = public, extensions");
check(JSON.stringify(await certificate(legacy.order)) === JSON.stringify(legacyBefore), "certificado emitido antes da migration não muda");
await issue(legacy.order);
check(JSON.stringify(await certificate(legacy.order)) === JSON.stringify(legacyBefore), "pedir o certificado de novo devolve o mesmo, sem alterar");
await issue(oldCourtesy.order);
check(JSON.stringify(await certificate(oldCourtesy.order)) === JSON.stringify(oldCourtesyBefore), "certificado de cortesia já emitido não muda");
check(completeBefore === await value("select md5(prosrc) from pg_proc where proname='complete_service_order_v2'"), "a conclusão de OS não foi alterada");

// ---------------------------------------------------------------- garantia
section("Retorno coberto e garantia");
const root = await rootWithCertificate(30, 0, [{ inventory_item_id: part, quantity: 1 }]);
const rootCertificate = await certificate(root);
const r1 = await coveredReturn(root, [{ inventory_item_id: part, quantity: 2 }, { inventory_item_id: partNoCost, quantity: 1 }]);
await issue(r1.order);
let cert = await certificate(r1.order);
check(cert.s === rootCertificate.s && cert.e === rootCertificate.e && cert.d === rootCertificate.d && cert.l === rootCertificate.l, `R1 coberto mantém o prazo original: ${rootCertificate.s}..${rootCertificate.e} x ${cert.s}..${cert.e}`);
check(cert.snapshot.covered_return === true && cert.snapshot.original_warranty_expires_at === rootCertificate.e && Boolean(cert.snapshot.original_os_number), "snapshot do R1 identifica a OS original");
check(JSON.stringify(await certificate(root)) === JSON.stringify(rootCertificate), "o certificado original não muda");
const eligibility = await call(gestor, "select public.check_service_order_return_eligibility_v1($1)", [r1.order]);
check(eligibility.eligible === true && eligibility.warranty_expires_at === rootCertificate.e, `elegibilidade do próximo retorno usa o prazo original: ${JSON.stringify(eligibility)}`);
const r2 = await coveredReturn(r1.order);
await issue(r2.order);
cert = await certificate(r2.order);
check(cert.s === rootCertificate.s && cert.e === rootCertificate.e, `R2 encadeado também mantém o prazo original: ${cert.s}..${cert.e}`);

section("Retorno de cortesia");
const courtesyRoot = await rootWithCertificate(30);
const courtesyRootCertificate = await certificate(courtesyRoot);
const c1 = await courtesyReturn(courtesyRoot);
check(Number(c1.result.final_total) === 0 && Number(c1.result.discount_amount) === 100, `cortesia não cobra: ${JSON.stringify(c1.result)}`);
await issue(c1.order);
let courtesyCertificate = await certificate(c1.order);
check(courtesyCertificate.s === courtesyRootCertificate.s && courtesyCertificate.e === courtesyRootCertificate.e && courtesyCertificate.d === courtesyRootCertificate.d && courtesyCertificate.l === courtesyRootCertificate.l, `cortesia mantém o prazo original: ${courtesyRootCertificate.e} x ${courtesyCertificate.e}`);
check(courtesyCertificate.snapshot.return_classification === "courtesy" && courtesyCertificate.snapshot.original_warranty_expires_at === courtesyRootCertificate.e, "certificado identifica a cortesia e a OS original");
const c2 = await courtesyReturn(c1.order);
await issue(c2.order);
check((await certificate(c2.order)).e === courtesyRootCertificate.e, "segunda cortesia encadeada continua no prazo original");
const mixed = await coveredReturn(c2.order);
await issue(mixed.order);
check((await certificate(mixed.order)).e === courtesyRootCertificate.e, "coberto depois de cortesia continua no prazo original");
const orphanRootCourtesy = await rootWithCertificate(10);
const orphanCourtesy = await courtesyReturn(orphanRootCourtesy);
await db.query("begin");
await db.query("set local session_replication_role = replica");
await db.query("delete from public.service_order_warranty_certificates where service_order_id=$1", [orphanRootCourtesy]);
await db.query("commit");
await denied(gestor, "select public.issue_service_order_warranty_v1($1,$2,null)", [ORG, orphanCourtesy.order], /certificado de garantia original/, "cortesia sem certificado original não emite prazo novo");
const paidCourtesyRoot = await rootWithCertificate(10);
const paidCourtesy = await openReturn(paidCourtesyRoot);
await db.query("begin");
await db.query("set local session_replication_role = replica");
await db.query("update public.service_orders set return_classification='courtesy' where id=$1", [paidCourtesy]);
await db.query("commit");
await solve(paidCourtesy);
await denied(gestor, "select public.complete_service_order_v2($1,null,'amount',0,$2::jsonb)", [paidCourtesy, JSON.stringify({ warranty: { option_id: warranty180, amount: "60" } })], /Garantia adicional indisponível/, "cortesia não contrata garantia paga");

section("Cadeia com um retorno pago no meio");
const chainRoot = await rootWithCertificate(30);
const chainPaid = await openReturn(chainRoot);
await classify(chainPaid, "different_part");
await approve(chainPaid);
await db.query("select set_config('app.quote_commercial_mutation','allow',false)");
await addService(chainPaid);
await db.query("select set_config('app.quote_commercial_mutation','',false)");
await solve(chainPaid);
await complete(chainPaid);
await issue(chainPaid);
const chainCovered = await coveredReturn(chainPaid);
await issue(chainCovered.order);
const rootEnd = (await certificate(chainRoot)).e;
const paidEnd = (await certificate(chainPaid)).e;
const coveredEnd = (await certificate(chainCovered.order)).e;
check(paidEnd > rootEnd && coveredEnd === rootEnd, `regra atual: coberto depois de um retorno pago usa o prazo da OS original (${rootEnd}), não o do pago (${paidEnd}): ${coveredEnd}`);

section("Retorno pago e prazo vencido");
const paidRoot = await rootWithCertificate(30);
const unrelated = await openReturn(paidRoot);
check(await classify(unrelated, "different_part") === "unrelated", "outra peça vira retorno não coberto");
// Retorno fora da garantia: primeiro o orçamento é aprovado, depois a aprovação aplica os itens.
await approve(unrelated);
await db.query("select set_config('app.quote_commercial_mutation','allow',false)");
await addService(unrelated);
await db.query("select set_config('app.quote_commercial_mutation','',false)");
await solve(unrelated);
const unrelatedResult = await complete(unrelated, 20);
await issue(unrelated);
cert = await certificate(unrelated);
check(Number(unrelatedResult.final_total) === 180 && Number(unrelatedResult.discount_amount) === 20, `retorno não coberto cobra, com o desconto dado: ${JSON.stringify(unrelatedResult)}`);
check(cert.s === today && !cert.snapshot.covered_return, "retorno não coberto tem prazo próprio");

const lateRoot = await rootWithCertificate(80);
const late = await openReturn(lateRoot);
await age(lateRoot, 20);
await classify(late, "same_part");
await solve(late);
await complete(late);
await issue(late);
cert = await certificate(late);
check(cert.e < today && cert.e === (await certificate(lateRoot)).e, `prazo que venceu com o retorno aberto continua vencido: ${cert.e}`);
await denied(gestor, "select public.create_service_order_return_v1($1,$2)", [lateRoot, "Voltou de novo depois"], /Garantia vencida|23514|retorno/i, "garantia vencida não abre novo retorno");

const paidWarrantyRoot = await rootWithCertificate(10);
const noExtra = await openReturn(paidWarrantyRoot);
await classify(noExtra, "same_part");
await solve(noExtra);
await denied(gestor, "select public.complete_service_order_v2($1,null,'amount',0,$2::jsonb)", [noExtra, JSON.stringify({ warranty: { option_id: warranty180, amount: "60" } })], /Garantia adicional indisponível/, "retorno coberto não contrata garantia paga");

const doubled = await coveredReturn(await rootWithCertificate(15));
const second = await connect(DB);
await second.query("set search_path = public, extensions");
const [first, again] = await Promise.all([issue(doubled.order), issue(doubled.order, null, { client: second })]);
await second.end();
check(first.id === again.id && first.expires_at === again.expires_at, "duas emissões ao mesmo tempo geram um único certificado");
check(await value("select count(*)::int from public.service_order_warranty_certificates where service_order_id=$1", [doubled.order]) === 1, "um certificado por OS");

const noCertificateRoot = await rootWithCertificate(10);
const orphan = await coveredReturn(noCertificateRoot);
await db.query("begin");
await db.query("set local session_replication_role = replica");
await db.query("delete from public.service_order_warranty_certificates where service_order_id=$1", [noCertificateRoot]);
await db.query("commit");
await denied(gestor, "select public.issue_service_order_warranty_v1($1,$2,null)", [ORG, orphan.order], /certificado de garantia original/, "sem certificado original, o retorno coberto não emite um prazo novo");
check(await value("select completed_at is not null from public.service_orders where id=$1", [orphan.order]) === true, "a recusa do certificado não desfaz a conclusão da OS");

// ---------------------------------------------------------------- descontos / painel
section("Descontos no painel");
const normal = await newOrder();
await addService(normal);
await solve(normal, [], true);
await complete(normal, 45);
const manufacturer = await newOrder(manufacturerType);
await addService(manufacturer);
await solve(manufacturer);
const manufacturerResult = await complete(manufacturer);
check(Number(manufacturerResult.final_total) === 0 && Number(manufacturerResult.discount_amount) === 200, "atendimento sem cobrança grava o valor como desconto na OS");
const courtesy = c1.order;

const args = "($1,30,true,true,true,true,true,true,null,null,null,null,100)";
const dashboard = (user, name = "load_admin_dashboard_overview_v3", org = ORG) => call(user, `select public.${name}${args}`, [org]);
const after = await dashboard(gestor);
const before = await dashboard(gestor, "dashboard_before_test");
const discountOf = (data, order) => Number(data.orders.find((o) => o.id === order)?.discount_amount);
const coverage = new Set((await rows("select id from public.service_orders where organization_id=$1 and completed_at is not null and ((return_root_id is not null and return_classification in ('covered','courtesy')) or service_type_id=$2)", [ORG, manufacturerType])).map((r) => r.id));
check(after.orders.length === before.orders.length && after.orders.length >= 14, `mesmas OS no painel: ${before.orders.length} e ${after.orders.length}`);
for (const order of before.orders) {
  const now = after.orders.find((o) => o.id === order.id);
  const expected = { ...order, discount_amount: coverage.has(order.id) && order.discount_amount !== null ? 0 : order.discount_amount };
  check(JSON.stringify(now) === JSON.stringify(expected), `OS ${order.os_number}: só o desconto de cobertura pode mudar (antes ${order.discount_amount}, depois ${now?.discount_amount})`);
}
for (const part_ of ["registrations", "inventory", "appointments", "quotes"]) {
  check(JSON.stringify(before[part_]) === JSON.stringify(after[part_]), `seção ${part_} do painel inalterada`);
}
check(discountOf(after, normal) === 45, "desconto comercial de OS comum continua contando");
check(discountOf(after, legacyRoot) === 30, "desconto da OS original continua contando");
check(discountOf(after, unrelated) === 20, "desconto de retorno pago continua contando");
check(discountOf(before, r1.order) > 0 && discountOf(after, r1.order) === 0, "cobertura de retorno deixa de contar como desconto");
check(discountOf(before, courtesy) > 0 && discountOf(after, courtesy) === 0, "cortesia deixa de contar como desconto");
check(discountOf(before, manufacturer) === 200 && discountOf(after, manufacturer) === 0, "cobertura do fabricante deixa de contar como desconto");
const totalDiscount = after.orders.filter((o) => o.completed_at).reduce((sum, o) => sum + Number(o.discount_amount || 0), 0);
check(totalDiscount === 95, `soma dos descontos comerciais concluídos = 30 + 20 + 45 (${totalDiscount})`);
check(Number(await value("select discount_amount from public.service_orders where id=$1", [r1.order])) === 210, "o valor gravado na OS não é alterado, só a leitura do painel");
check((await dashboard(semPermissao)).orders.length === 0, "quem não tem orders.view não recebe OS no painel (RLS)");
check((await dashboard(forasteiro)).orders.length === 0, "usuário de outra empresa não recebe OS desta (RLS)");
const viewer = await dashboard(painelTodas);
check(JSON.stringify(viewer.orders.map((o) => [o.id, o.discount_amount])) === JSON.stringify(after.orders.map((o) => [o.id, o.discount_amount])), "quem só consulta todas as OS vê os mesmos descontos do gestor");
check((await dashboard(tecnico)).orders.length === 0, "técnico sem OS própria não vê OS de outros (RLS)");

// ---------------------------------------------------------------- custos: permissões reais
section("Custos operacionais: permissões reais");
const SET = "select public.set_service_order_return_cost_v1($1,$2,$3,$4,$5)";
const SUM = "select public.get_service_order_return_financial_summary_v1($1,$2)";
const COSTS = "select * from public.service_order_return_costs";
const AUDIT = "select * from public.service_order_return_cost_audit";
const setCost = (user, order = r1.order, labor = 55, other = 5, notes = "troca de placa", org = ORG) => call(user, SET, [org, order, labor, other, notes]);
const noPermission = /42501/;

const tables = (await rows("select tablename from pg_tables where schemaname='public' and tablename not in ('service_order_return_costs','service_order_return_cost_audit') order by 1")).map((r) => r.tablename);
const snapshot = async () => {
  const result = {};
  for (const table of tables) result[table] = await value(`select count(*)::text || ':' || coalesce(md5(string_agg(t::text, '' order by t::text)), '') from public.${table} t`);
  return result;
};
const stock = await call(gestor, "select to_jsonb(public.record_inventory_movement($1,$2,'IN',1,null,40,'Devolução de peça',null,$3,'return',null,null))", [ORG, part, r1.order]);
check(Boolean(stock), "devolução de peça registrada pela função real de estoque");
const untouched = await snapshot();

await setCost(gestor);
await setCost(gestor);
check(await value("select count(*)::int from public.service_order_return_cost_audit") === 1, "reenvio igual não duplica a trilha");
await setCost(gestor, r1.order, 70.005);
const [, change] = await rows("select before_value, after_value, changed_by from public.service_order_return_cost_audit order by changed_at");
check(Number(change.before_value.labor_cost) === 55 && Number(change.after_value.labor_cost) === 70.01 && change.changed_by === gestor, `trilha guarda antes, depois (arredondado) e quem: ${JSON.stringify(change)}`);

for (const [user, name] of [[somenteOs, "só OS"], [finVer, "só ver financeiro"], [finEditar, "só editar financeiro"], [semPermissao, "sem permissão"], [forasteiro, "outra empresa"]]) {
  await denied(user, SET, [ORG, r1.order, 1, 1, ""], noPermission, `${name} não grava`);
}
await denied("", SET, [ORG, r1.order, 1, 1, ""], noPermission, "sem sessão não grava");
await denied("", SET, [ORG, r1.order, 1, 1, ""], /42501|permission denied/, "anônimo não executa a gravação", { role: "anon" });
await denied("", SUM, [ORG, root], /42501|permission denied/, "anônimo não executa o resumo", { role: "anon" });
for (const [user, name] of [[somenteOs, "só OS"], [finEditar, "só editar financeiro"], [semPermissao, "sem permissão"], [forasteiro, "outra empresa"]]) {
  await denied(user, SUM, [ORG, root], noPermission, `${name} não vê o resumo`);
  check((await as(user, COSTS)).length === 0 && (await as(user, AUDIT)).length === 0, `${name} não lê as tabelas (RLS)`);
}
check((await as(finVer, COSTS)).length === 1 && (await as(finVer, AUDIT)).length === 2, "quem vê o financeiro lê custos e trilha");
await denied(forasteiro, SUM, [OTHER, root], /não encontrada|P0002/, "OS de outra empresa não é revelada pela empresa do usuário");
await denied(forasteiro, SET, [OTHER, r1.order, 1, 1, ""], /23514/, "não grava custo em OS de outra empresa usando a própria");
for (const user of [gestor, forasteiro]) {
  await denied(user, "insert into public.service_order_return_costs(organization_id,service_order_id) values($1,$2)", [ORG, r2.order], /permission denied/, "escrita direta negada");
  await denied(user, "update public.service_order_return_costs set labor_cost=0", [], /permission denied/, "alteração direta negada");
  await denied(user, "delete from public.service_order_return_cost_audit", [], /permission denied/, "trilha não pode ser apagada");
}
await denied("", COSTS, [], /permission denied/, "anônimo não lê custos", { role: "anon" });

await denied(gestor, SET, [ORG, r1.order, -1, 0, ""], /22023/, "valor negativo recusado");
for (const bad of ["NaN", "Infinity", "1000000000000"]) await denied(gestor, SET, [ORG, r1.order, bad, 0, ""], /22023|22003/, `valor ${bad} recusado`);
await denied(gestor, SET, [ORG, r1.order, null, 0, ""], /22023/, "valor vazio recusado");
await denied(gestor, SET, [ORG, r1.order, 1, 0, "x".repeat(501)], /22023/, "observação longa recusada");
await denied(gestor, SET, [ORG, root, 1, 0, ""], /23514/, "OS original não recebe custo de retorno");

// Comparação logo depois das gravações e recusas: nenhuma outra tabela pode ter mudado.
const changed = Object.entries(await snapshot()).filter(([table, hash]) => untouched[table] !== hash).map(([table]) => table);
check(changed.length === 0, `gravar custo não toca em nenhuma outra tabela (${tables.length} conferidas): ${changed.join(", ") || "nada mudou"}`);
for (const table of ["financial_entries", "financial_installments", "financial_settlements", "financial_movements", "inventory_movements", "inventory_items", "service_orders"]) {
  check(tables.includes(table), `${table} entrou na comparação`);
}

section("Custos operacionais: bloqueios que o sistema já aplica");
const override = async (user, key, allowed) => db.query("insert into public.user_permission_overrides(organization_id,user_id,permission_id,is_allowed) select $1,$2,id,$4 from public.permissions where key=$3", [ORG, user, key, allowed]);
const clearOverrides = () => db.query("delete from public.user_permission_overrides where organization_id=$1", [ORG]);
await override(finVer, "finance.receivables.view", false);
await denied(finVer, SUM, [ORG, root], noPermission, "bloqueio individual retira o resumo");
check((await as(finVer, COSTS)).length === 0, "bloqueio individual retira a leitura");
await clearOverrides();

await db.query("update public.organization_modules set is_enabled=false where organization_id=$1 and module_key='finance'", [ORG]);
await denied(gestor, SUM, [ORG, root], noPermission, "com o módulo Financeiro desligado não há resumo");
await denied(gestor, SET, [ORG, r1.order, 2, 2, ""], noPermission, "com o módulo Financeiro desligado não grava");
check((await as(gestor, COSTS)).length === 0 && (await as(gestor, AUDIT)).length === 0, "com o módulo Financeiro desligado não lê as tabelas");
await db.query("update public.organization_modules set is_enabled=true where organization_id=$1 and module_key='finance'", [ORG]);

await db.query("update public.organization_members set status='blocked' where organization_id=$1 and user_id=$2", [ORG, finVer]);
await denied(finVer, SUM, [ORG, root], noPermission, "membro bloqueado não vê");
await db.query("update public.organization_members set status='active' where organization_id=$1 and user_id=$2", [ORG, finVer]);
await db.query("update public.organizations set status='suspended' where id=$1", [ORG]);
await denied(gestor, SUM, [ORG, root], noPermission, "empresa suspensa não vê");
await db.query("update public.organizations set status='active' where id=$1", [ORG]);

const entity = await insert("entities", { organization_id: ORG, name: "Funcionário de teste", person_type: "PF" });
await db.query("insert into public.entity_roles(entity_id,role,is_active) values($1,'employee',true)", [entity]);
await db.query("insert into public.entity_employee_details(entity_id,profile_id) values($1,$2)", [entity, finVer]);
await db.query("insert into public.employee_crm_access_hours(organization_id,entity_id,enabled,timezone,days) values($1,$2,true,'America/Sao_Paulo','[]'::jsonb)", [ORG, entity]);
await denied(finVer, SUM, [ORG, root], noPermission, "fora do horário de acesso não vê");
check((await as(finVer, COSTS)).length === 0, "fora do horário de acesso não lê");
await db.query("delete from public.employee_crm_access_hours where organization_id=$1", [ORG]);
check((await call(finVer, SUM, [ORG, root])).root_order_id === root, "sem as restrições, volta a ver");

// ---------------------------------------------------------------- integridade financeira
section("Totais do resumo");
const summary = await call(finVer, SUM, [ORG, root]);
const cycle = (order) => summary.cycles.find((c) => c.id === order);
const charged = Number(await value("select sum(coalesce(final_total,0)) from public.service_orders where id=$1 or return_root_id=$1", [root]));
check(summary.cycles.length === 3 && Number(summary.totals.charged_total) === charged && charged === 300, `cobrado = OS original (200 + 100 de peça), retornos cobertos 0: ${JSON.stringify(summary.totals)}`);
check(Number(cycle(root).parts_cost) === 40, `custo de peça da original: ${cycle(root).parts_cost}`);
check(Number(cycle(r1.order).parts_cost) === 40 && discountOf(after, r1.order) === 0, `R1: 2 placas menos 1 devolvida = 40: ${cycle(r1.order).parts_cost}`);
check(Number(summary.totals.return_parts_cost) === 80 && Number(summary.totals.return_labor_cost) === 70.01 && Number(summary.totals.return_other_cost) === 5 && Number(summary.totals.return_cost) === 155.01, `custo dos retornos sem a original: ${JSON.stringify(summary.totals)}`);
check(Number(summary.totals.missing_cost_movements) === 1, `peça sem custo médio aparece como movimento sem custo: ${summary.totals.missing_cost_movements}`);
check(Number((await call(finVer, SUM, [ORG, r2.order])).totals.return_cost) === 155.01, "o resumo é o mesmo a partir de qualquer ciclo");

const cancelRoot = await rootWithCertificate(10);
const cancelled = await openReturn(cancelRoot);
await setCost(gestor, cancelled, 25, 0, "visita");
await as(gestor, "select public.cancel_service_order($1,$2)", [cancelled, "Cliente desistiu"]);
await denied(gestor, SET, [ORG, cancelled, 30, 0, ""], /23514/, "retorno cancelado não recebe custo novo");
const cancelledSummary = await call(gestor, SUM, [ORG, cancelRoot]);
check(Number(cancelledSummary.totals.return_labor_cost) === 25 && Number(cancelledSummary.totals.charged_total) === 200, "custo já gasto em retorno cancelado permanece e nada é cobrado por ele");

const openRoot = await rootWithCertificate(10);
const stillOpen = await openReturn(openRoot);
await classify(stillOpen, "same_part");
await solve(stillOpen, [{ inventory_item_id: part, quantity: 1 }]);
const provisional = Number(await value("select final_total from public.service_orders where id=$1", [stillOpen]));
const openSummary = await call(gestor, SUM, [ORG, openRoot]);
check(provisional > 0 && Number(openSummary.cycles.find((c) => c.id === stillOpen).charged_total) === 0 && Number(openSummary.totals.charged_total) === 200, `retorno coberto ainda aberto não conta como cobrança (itens somam ${provisional}): ${JSON.stringify(openSummary.totals)}`);

// ---------------------------------------------------------------- reversão
section("Reversão documentada");
await db.query("drop trigger keep_covered_return_warranty_period on public.service_order_warranty_certificates");
await db.query("drop function private.keep_covered_return_warranty_period_v1()");
await db.query(originalDashboard);
check(discountOf(await dashboard(gestor), r1.order) === 210, "reverter o painel volta ao cálculo anterior");

await db.end();
console.log(`\nverificações: ${total}, falhas: ${failures}`);
process.exit(failures ? 1 : 0);
