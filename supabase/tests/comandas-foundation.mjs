// Comandas sobre o schema real (baseline de produção + migrations) num PostgreSQL em memória, com duas
// empresas. PGlite fica fora do projeto:
//   PGLITE_MODULE=<pasta externa>/node_modules/@electric-sql/pglite/dist/index.js node supabase/tests/comandas-foundation.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newDb, scaffold, UNSUPPORTED_EXT } from "../../scripts/supabase-baseline/verify/scaffold.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = path.join(repo, "supabase/migrations");
const db = await newDb();
await scaffold(db);
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && f >= "20261218150000").sort()) {
  let sql = fs.readFileSync(path.join(dir, file), "utf8");
  if (file.endsWith("_production_baseline.sql")) {
    sql = sql.split("\n").map((line) => (/^create extension/.test(line) && UNSUPPORTED_EXT.some((e) => line.includes(` ${e} `)) ? `-- ${line}` : line)).join("\n");
  }
  try {
    await db.exec(sql);
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  }
  await db.exec("reset all");
}
await db.exec("set search_path = public, extensions");

const rows = async (sql, params) => (await db.query(sql, params)).rows;
const value = async (sql, params) => Object.values((await rows(sql, params))[0])[0];
const as = async (user, sql, params, role = "authenticated") => {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user || ""]);
    await db.query(`set local role ${role}`);
    const result = await rows(sql, params);
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
};
const call = async (user, sql, params, role) => Object.values((await as(user, sql, params, role))[0])[0];
const denied = (user, sql, params, pattern, role) => assert.rejects(as(user, sql, params, role), pattern);

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(10);
const B = id(11);
const KEYS = ["comandas.view", "comandas.scale", "comandas.serve", "comandas.exit", "comandas.manage", "comandas.receive"];
await db.query("insert into public.system_modules(key,name,category) values('inventory','Estoque','operation') on conflict (key) do nothing");
for (const [org, name] of [[A, "empresa-a"], [B, "empresa-b"]]) {
  await db.query("insert into public.organizations(id,name,slug,status) values($1,$2,$2,'active')", [org, name]);
  for (const module of ["comandas", "inventory"]) {
    await db.query("insert into public.organization_modules(organization_id,module_key,is_enabled) values($1,$2,true) on conflict (organization_id,module_key) do update set is_enabled=true", [org, module]);
  }
}
let seq = 100;
const user = async (name, keys, org = A) => {
  const uid = id(++seq);
  await db.query("insert into auth.users(id,email) values($1,$2)", [uid, `${name}@teste.invalid`]);
  await db.query("insert into public.profiles(id,username) values($1,$2) on conflict (id) do update set username=excluded.username", [uid, `${name}.teste`]);
  const role = await value("insert into public.roles(name,organization_id) values($1,$2) returning id", [`Perfil ${name}`, org]);
  await db.query("delete from public.role_permissions where role_id=$1", [role]);
  await db.query("insert into public.role_permissions(role_id,permission_id) select $1,id from public.permissions where key=any($2)", [role, keys]);
  await db.query("insert into public.organization_members(organization_id,user_id,role_id,status) values($1,$2,$3,'active') on conflict (organization_id,user_id) do update set role_id=excluded.role_id,status='active'", [org, uid, role]);
  return uid;
};
const gestor = await user("gestor", KEYS);
const balanca = await user("balanca", ["comandas.view", "comandas.scale"]);
const garcom = await user("garcom", ["comandas.view", "comandas.serve"]);
const saida = await user("saida", ["comandas.view", "comandas.exit"]);
const forasteiro = await user("forasteiro", KEYS, B);

const save = (who, settings, org = A) => as(who, "select comanda_save_settings_v1($1,$2)", [org, JSON.stringify(settings)]);
await save(gestor, { price_per_kg_cents: 6000, buffet_price_cents: 3500, child_price_cents: 2000, restaurant_name: "Casa Teste" });
await as(gestor, "select comanda_setup_v1($1,7,3)", [A]);
const saveItem = (who, productId, name, initial, org = A) =>
  call(who, "select comanda_save_stock_item_v1($1,$2,$3,'drink',900,1,true,$4)", [org, productId, name, initial]);
const suco = await saveItem(gestor, null, "Suco", 2);
await assert.rejects(saveItem(gestor, null, " suco ", 0), /Já existe um produto/);
await assert.rejects(saveItem(garcom, null, "Água", 1), /Sem permissão/);
await assert.rejects(saveItem(forasteiro, suco, "Outro nome", 0), /Sem permissão/);
await assert.rejects(saveItem(forasteiro, suco, "Outro nome", 0, B), /Produto não encontrado/);
const quantity = async () => Number(await value("select quantity from comanda_stock_items where id=$1", [suco]));

const plate = (who, card, mode, grams, request, org = A) =>
  call(who, "select comanda_launch_plate_v1($1,$2,$3,$4,$5)", [org, card, mode, grams, request]);
const add = (who, card, qty, request, product = suco, org = A) => call(who, "select comanda_add_item_v1($1,$2,$3,$4,$5)", [org, card, product, qty, request]);
const exit = (card) => call(saida, "select comanda_exit_status_v1($1,$2)", [A, card]);

// preço calculado no servidor, reenvio idempotente, teto e buffet
assert.equal((await plate(balanca, 1, "weight", 450, id(901))).total_cents, 2700);
assert.equal((await plate(balanca, 1, "weight", 450, id(901))).total_cents, 2700);
assert.equal(await value("select count(*)::int from comanda_items"), 1);
assert.equal((await plate(balanca, 1, "weight", 400, id(902))).total_cents, 800);
assert.equal((await plate(balanca, 2, "buffet", null, id(903))).total_cents, 3500);
await assert.rejects(plate(balanca, 2, "weight", 300, id(904)), /já tem buffet livre/);

// estoque: não vende além do disponível
assert.equal((await add(garcom, 3, 2, id(905))).total_cents, 1800);
assert.equal(await quantity(), 0);
assert.equal((await add(garcom, 3, 2, id(905))).total_cents, 1800);
assert.equal(await quantity(), 0);
await assert.rejects(add(garcom, 4, 1, id(906)), /Estoque insuficiente: disponível 0/);
await assert.rejects(add(garcom, 3, 1, id(905)), /Identificador já usado/);
// o Estoque do CRM deixou de ser usado
await denied(gestor, "select comanda_add_product_v1($1,1,$2,1,$2)", [A, suco], /permission denied/);
await denied(gestor, "select comanda_save_product_v1($1,$2,900,'drink',true)", [A, suco], /permission denied/);
await denied(gestor, "select comanda_inventory_options_v1($1,'')", [A], /permission denied/);
await denied(gestor, "update comanda_stock_items set quantity=99", [], /permission denied/);
assert.equal((await as(forasteiro, "select * from comanda_stock_items")).length, 0);
assert.equal((await as(forasteiro, "select * from comanda_stock_movements")).length, 0);
assert.equal((await as(garcom, "select * from comanda_stock_movements")).length, 0);

// cada papel só faz o seu; outra empresa não vê nem grava; gravação direta é negada
await assert.rejects(add(balanca, 3, 1, id(907)), /Sem permissão/);
await assert.rejects(plate(garcom, 3, "weight", 300, id(908)), /Sem permissão/);
await assert.rejects(plate(forasteiro, 1, "weight", 300, id(909)), /Sem permissão/);
assert.equal((await as(forasteiro, "select * from comanda_items")).length, 0);
assert.equal((await as(forasteiro, "select * from comanda_cards")).length, 0);
assert.ok((await as(saida, "select * from comanda_cards")).length === 7);
await denied(gestor, "insert into comanda_cards(organization_id,number) values($1,99)", [A], /permission denied/);
await denied(gestor, "update comanda_items set total_cents=0", [], /permission denied/);
await denied(gestor, "select comanda_confirm_pix_v1($1,'x')", [A], /permission denied/);
await denied("", "select comanda_exit_status_v1($1,1)", [A], /permission denied/, "anon");

// pagamento: Pix só pelo servidor, repetir o aviso não paga duas vezes
assert.deepEqual(await exit(1), { status: "owes", total_cents: 3500, paid_cents: 0, has_plate: true });
await assert.rejects(call(saida, "select comanda_release_v1($1,1)", [A]), /ainda não paga/);
const receive = (who, cards, method, cents) => call(who, "select comanda_register_payment_v1($1,$2,$3,$4)", [A, cards, method, cents]);
await assert.rejects(receive(gestor, [1], "manual", 3500), /desativado/);
await assert.rejects(receive(gestor, [1], "pix_key", 3500), /chave Pix/);
await assert.rejects(receive(garcom, [1], "pix_key", 3500), /Sem permissão/);
await db.query("insert into comanda_payments(organization_id,tab_id,method,amount_cents,provider_reference) select organization_id,id,'pix',3500,'ref-1' from comanda_tabs t where card_id=(select id from comanda_cards where organization_id=$1 and number=1)", [A]);
const confirm = async (ref) => (await call("", "select comanda_confirm_pix_v1($1,$2)", [A, ref], "service_role")).status;
assert.equal(await confirm("ref-1"), "confirmed");
assert.equal(await confirm("ref-1"), "already_confirmed");
assert.equal(await confirm("outra"), "unknown_reference");
assert.equal((await exit(1)).status, "ok");
assert.equal((await call(saida, "select comanda_release_v1($1,1)", [A])).status, "released");
assert.equal((await exit(1)).status, "empty");

// sem prato: exige conferência; a saída não mexe no estoque
await save(gestor, { manual_receipt_enabled: true, pix_key: "chave@exemplo.com", pix_merchant_name: "Casa Teste", pix_city: "Cidade" });
await assert.rejects(receive(gestor, [3], "pix_key", 100), /consumo mudou/);
assert.equal(await value("select count(*)::int from comanda_payments where method='pix_key'"), 0);
assert.equal((await receive(gestor, [3], "pix_key", 1800)).received_cents, 1800);
assert.equal((await exit(3)).status, "check");
await assert.rejects(call(saida, "select comanda_release_v1($1,3)", [A]), /Anote a conferência/);
await call(saida, "select comanda_release_v1($1,3,'Só bebida')", [A]);
assert.equal(await quantity(), 0);
assert.equal(await value("select count(*)::int from inventory_movements where movement_origin='comanda_sale'"), 0);

// entrada e contagem: repetir o mesmo envio não soma duas vezes; cancelar devolve a unidade
const move = (who, kind, qty, request, org = A, product = suco) =>
  call(who, "select comanda_stock_move_v1($1,$2,$3,$4,$5,'conferência')", [org, product, kind, qty, request]);
assert.equal(await move(gestor, "in", 5, id(950)), 5);
assert.equal(await move(gestor, "in", 5, id(950)), 5);
await assert.rejects(move(gestor, "in", 8, id(950)), /já foi gravado/);
await assert.rejects(call(gestor, "select comanda_stock_move_v1($1,$2,'adjust',3,$3,null,4)", [A, suco, id(957)]), /saldo mudou/);
assert.equal(await call(gestor, "select comanda_stock_move_v1($1,$2,'adjust',3,$3,null,5)", [A, suco, id(951)]), 3);
await assert.rejects(move(gestor, "in", 0, id(952)), /Quantidade inválida/);
await assert.rejects(move(gestor, "sale", 1, id(953)), /Tipo de movimento/);
await assert.rejects(move(garcom, "in", 1, id(954)), /Sem permissão/);
await assert.rejects(move(forasteiro, "in", 1, id(955), B), /Produto não encontrado/);
await add(garcom, 7, 2, id(956));
assert.equal(await quantity(), 1);
await as(gestor, "select comanda_cancel_item_v1($1,$2,'pedido errado')", [A, await value("select id from comanda_items where request_id=$1", [id(956)])]);
assert.equal(await quantity(), 3);
const stock = await call(gestor, "select comanda_stock_v1($1)", [A]);
assert.equal(stock.items[0].quantity, 3);
assert.deepEqual(stock.movements.map((m) => m.kind), ["cancel", "sale", "adjust", "in", "sale", "in"]);
await denied(garcom, "select comanda_stock_v1($1)", [A], /Sem permissão/);
await denied("", "select comanda_stock_v1($1)", [A], /permission denied/, "anon");

// mesa, cancelamento e cartão perdido
await as(garcom, "select comanda_set_table_v1($1,2,1)", [A]);
assert.equal(await call(garcom, "select comanda_request_bill_v1($1,1)", [A]), 1);
await assert.rejects(call(gestor, "select comanda_block_card_v1($1,2)", [A]), /vai receber/);
await as(gestor, "select comanda_block_card_v1($1,2,5)", [A]);
assert.equal((await exit(2)).status, "blocked");
assert.equal((await exit(5)).total_cents, 3500);
const item = await value("select id from comanda_items where request_id=$1", [id(903)]);
await assert.rejects(call(garcom, "select comanda_cancel_item_v1($1,$2,'lançado errado')", [A, item]), /Sem permissão/);
await as(gestor, "select comanda_cancel_item_v1($1,$2,'lançado errado')", [A, item]);
assert.equal((await exit(5)).total_cents, 0);

// reenvio: não abre atendimento fantasma depois da saída, nem aceita o identificador em outro pedido
assert.equal((await plate(balanca, 1, "weight", 450, id(901))).total_cents, 2700);
assert.equal((await exit(1)).status, "empty");
await assert.rejects(plate(balanca, 4, "weight", 450, id(901)), /Identificador já usado/);
await assert.rejects(plate(balanca, 1, "weight", 999, id(901)), /Identificador já usado/);

// cancelar recalcula o prato reduzido pelo teto
await plate(balanca, 6, "weight", 450, id(920));
assert.equal((await plate(balanca, 6, "weight", 400, id(921))).total_cents, 800);
await as(gestor, "select comanda_cancel_item_v1($1,$2,'peso errado')", [A, await value("select id from comanda_items where request_id=$1", [id(920)])]);
assert.equal((await exit(6)).total_cents, 2400);

// Pix pendente substituído por recebimento por fora: se o dinheiro chegar depois, fica marcado para revisão
await db.query("insert into comanda_payments(organization_id,tab_id,method,amount_cents,provider_reference) select t.organization_id,t.id,'pix',2400,'ref-2' from comanda_tabs t join comanda_cards c on c.id=t.card_id where c.organization_id=$1 and c.number=6 and t.status='open'", [A]);
await receive(gestor, [6], "manual", 2400);
await call(saida, "select comanda_release_v1($1,6)", [A]);
assert.equal(await confirm("ref-2"), "needs_review");
assert.equal(await value("select count(*)::int from comanda_payments where needs_review"), 1);

// desbloqueio do cartão encontrado
await assert.rejects(call(garcom, "select comanda_unblock_card_v1($1,2)", [A]), /Sem permissão/);
await as(gestor, "select comanda_unblock_card_v1($1,2)", [A]);
assert.equal((await exit(2)).status, "empty");
assert.ok((await value("select count(*)::int from organization_audit_logs where organization_id=$1", [A])) > 0);

// painel, relatório e página pública
const board = await call(saida, "select comanda_board_v1($1)", [A]);
assert.equal(board.cards.length, 7);
assert.equal(board.products[0].available, 3);
assert.equal(board.cards.find((c) => c.number === 5).tab.items.length, 1);
await denied(forasteiro, "select comanda_board_v1($1)", [A], /Sem permissão/);
const report = await call(gestor, "select comanda_report_v1($1,(now() at time zone 'America/Sao_Paulo')::date)", [A]);
assert.ok(report.received.some((r) => r.method === "pix_key" && Number(r.cents) === 1800));
assert.ok(report.cancelled.length >= 2 && report.items.length > 0 && report.staff.length > 0);
await denied(saida, "select comanda_report_v1($1,current_date)", [A], /Sem permissão/);
const token = await value("select qr_token from comanda_cards where organization_id=$1 and number=5", [A]);
await denied(gestor, "select comanda_public_v1($1)", [token], /permission denied/);
await denied("", "select comanda_public_v1($1)", [token], /permission denied/, "anon");
const shown = await call("", "select comanda_public_v1($1)", [token], "service_role");
assert.equal(shown.restaurant_name, "Casa Teste");
// sem nada a pagar, a chave Pix não sai na resposta pública
assert.equal(shown.pix, null);
await plate(balanca, 5, "weight", 300, id(911));
assert.equal((await call("", "select comanda_public_v1($1)", [token], "service_role")).pix.key, "chave@exemplo.com");
assert.ok(!("token" in shown) && !JSON.stringify(shown).includes(A));
assert.equal(await call("", "select comanda_public_v1($1)", [id(999)], "service_role"), null);

// módulo desligado bloqueia tudo
await db.query("update organization_modules set is_enabled=false where organization_id=$1 and module_key='comandas'", [A]);
await assert.rejects(plate(balanca, 4, "weight", 300, id(910)), /Sem permissão/);
assert.equal((await as(saida, "select * from comanda_cards")).length, 0);
assert.equal(await call("", "select comanda_public_v1($1)", [token], "service_role"), null);

// reenvio da fila: nunca cai no atendimento de outro cliente
await db.query("update organization_modules set is_enabled=true where organization_id=$1 and module_key='comandas'", [A]);
const resend = (card, request, expectedTab, age) =>
  call(balanca, "select comanda_launch_plate_v1($1,$2,'weight',300,$3,$4,$5)", [A, card, request, expectedTab, age]);
const first = await resend(6, id(930), null, null);
assert.equal((await resend(6, id(931), first.tab_id, 30)).tab_id, first.tab_id);
await assert.rejects(resend(6, id(932), null, 30), /atendimento desta comanda mudou/);
await assert.rejects(resend(6, id(933), id(999), 30), /atendimento desta comanda mudou/);
assert.equal((await resend(6, id(930), id(999), 30)).tab_id, first.tab_id);
assert.ok((await resend(4, id(934), null, 30)).tab_id);
// garçom lança o buffet; quem já pesou não é cobrado de novo; só o gerente muda os lugares
const fixed = (who, card, mode, request) => plate(who, card, mode, null, request);
assert.equal((await fixed(garcom, 3, "buffet", id(960))).total_cents, 3500);
await assert.rejects(plate(balanca, 3, "weight", 300, id(961)), /já tem buffet livre/);
await plate(balanca, 1, "weight", 300, id(962));
await assert.rejects(fixed(garcom, 1, "buffet", id(963)), /já tem prato pesado/);
await assert.rejects(fixed(saida, 5, "child", id(964)), /Sem permissão/);
await assert.rejects(fixed(forasteiro, 2, "buffet", id(965)), /Sem permissão/);
await as(gestor, "select comanda_set_seats_v1($1,2,6)", [A]);
assert.equal((await call(saida, "select comanda_board_v1($1)", [A])).tables.find((t) => t.number === 2).seats, 6);
await assert.rejects(as(gestor, "select comanda_set_seats_v1($1,2,0)", [A]), /de 1 a 50/);
await assert.rejects(as(garcom, "select comanda_set_seats_v1($1,2,4)", [A]), /Sem permissão/);
await denied("", "select comanda_set_seats_v1($1,2,4)", [A], /permission denied/, "anon");
// caixa: dinheiro e cartão só para quem pesa (ou gerencia); o garçom cobra por Pix; várias comandas de uma vez
const caixa = await user("caixa", ["comandas.view", "comandas.scale", "comandas.receive"]);
const garcomPix = await user("garcompix", ["comandas.view", "comandas.serve", "comandas.receive"]);
await as(gestor, "select comanda_setup_v1($1,14,3)", [A]);
const exitNow = (who, card, org = A) => call(who, "select comanda_exit_v1($1,$2)", [org, card]);
const tabStatus = (card) => value("select t.status from comanda_tabs t join comanda_cards c on c.id=t.card_id where c.organization_id=$1 and c.number=$2 order by t.opened_at desc limit 1", [A, card]);
for (const [card, request] of [[8, id(970)], [9, id(971)], [10, id(972)], [11, id(973)]]) await plate(caixa, card, "weight", 450, request);
for (const method of ["cash", "debit", "credit"]) await assert.rejects(receive(garcomPix, [8], method, 2700), /Sem permissão/);
await assert.rejects(receive(balanca, [8], "cash", 2700), /Sem permissão/);
await assert.rejects(receive(caixa, [8], "boleto", 2700), /inválida/);
await assert.rejects(receive(caixa, [8, 9], "cash", 2700), /consumo mudou/);
assert.equal((await receive(caixa, [8, 9], "cash", 5400)).received_cents, 5400);
await assert.rejects(receive(caixa, [8], "debit", 2700), /Nada a receber/);
assert.equal((await receive(caixa, [10], "debit", 2700)).received_cents, 2700);
assert.equal((await receive(garcomPix, [11], "pix_key", 2700)).received_cents, 2700);

// saída: paga libera na leitura, leitura repetida não vira "nada lançado", quem deve continua aberto
const first8 = await exitNow(saida, 8);
assert.deepEqual([first8.status, first8.repeated, first8.paid_cents], ["ok", false, 2700]);
assert.equal(await tabStatus(8), "closed");
assert.deepEqual([(await exitNow(saida, 8)).status, (await exitNow(saida, 8)).repeated], ["ok", true]);
await plate(caixa, 8, "weight", 300, id(974));
const owes = await exitNow(saida, 8);
assert.deepEqual([owes.status, owes.total_cents, owes.paid_cents], ["owes", 1800, 0]);
assert.equal(await tabStatus(8), "open");
assert.equal((await exitNow(saida, 12)).status, "empty");

// só bebida: paga libera, com o aviso gravado; tudo cancelado também libera o cartão
assert.equal(await move(gestor, "in", 5, id(975)), 8);
await add(garcom, 12, 1, id(976));
await receive(caixa, [12], "credit", 900);
assert.equal((await exitNow(saida, 12)).status, "check");
assert.equal(await value("select close_note from comanda_tabs t join comanda_cards c on c.id=t.card_id where c.organization_id=$1 and c.number=12", [A]), "Saída: sem prato lançado");
await add(garcom, 13, 1, id(977));
await as(gestor, "select comanda_cancel_item_v1($1,$2,'pedido errado')", [A, await value("select id from comanda_items where request_id=$1", [id(977)])]);
assert.equal((await exitNow(saida, 13)).status, "empty");
assert.equal(await tabStatus(13), "closed");
assert.deepEqual([(await exitNow(saida, 13)).status, (await exitNow(saida, 13)).repeated], ["empty", true]);

await as(gestor, "select comanda_block_card_v1($1,14)", [A]);
assert.equal((await exitNow(saida, 14)).status, "blocked");
await assert.rejects(exitNow(caixa, 9), /Sem permissão/);
await assert.rejects(exitNow(forasteiro, 9), /Sem permissão/);
await assert.rejects(exitNow(forasteiro, 9, B), /não encontrada/);
await denied("", "select comanda_exit_v1($1,9)", [A], /permission denied/, "anon");
assert.equal(await tabStatus(9), "open");
const methods = (await call(gestor, "select comanda_report_v1($1,(now() at time zone 'America/Sao_Paulo')::date)", [A])).received.map((r) => r.method);
for (const method of ["cash", "debit", "credit", "pix_key"]) assert.ok(methods.includes(method), method);
// item cancelado depois de pago: a saída libera e a devolução fica no relatório do gerente
await plate(caixa, 9, "weight", 300, id(979));
await receive(caixa, [9], "cash", 800);
await as(gestor, "select comanda_cancel_item_v1($1,$2,'cobrado errado')", [A, await value("select id from comanda_items where request_id=$1", [id(979)])]);
assert.equal((await exitNow(saida, 9)).status, "refund");
const alerts = (await call(gestor, "select comanda_report_v1($1,(now() at time zone 'America/Sao_Paulo')::date)", [A])).exit_alerts;
const refund = alerts.find((row) => row.card === 9);
assert.deepEqual([refund.paid - refund.total, refund.note], [800, "Saída: pago a mais, conferir devolução"]);
assert.ok(alerts.some((row) => row.card === 12) && alerts.some((row) => row.card === 13));
// primeiro envio com o atendimento que a tela via: depois da saída não cai na conta do próximo
const before = await value("select t.id from comanda_tabs t join comanda_cards c on c.id=t.card_id where c.organization_id=$1 and c.number=9 order by t.opened_at desc limit 1", [A]);
await assert.rejects(call(caixa, "select comanda_launch_plate_v1($1,9,'weight',300,$2,$3,0)", [A, id(980), before]), /atendimento desta comanda mudou/);
console.log("Comandas: ok");
await db.close();
