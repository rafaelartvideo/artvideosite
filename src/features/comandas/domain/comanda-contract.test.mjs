import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

test("a página do cliente abre sem login e antes de qualquer provedor de autenticação", () => {
  const app = read("src/app/App.tsx");
  const publicRoute = app.indexOf('pathname.startsWith("/comanda/")');
  assert.ok(publicRoute > 0);
  assert.ok(publicRoute < app.indexOf("isComandasPath(pathname)) return <AuthProvider"));
  assert.ok(app.includes('<Route path="/comanda/:token" element={<PublicComandaPage />} />'));
  const page = read("src/features/comandas/presentation/PublicComandaPage.tsx");
  assert.equal(page.includes("useAuth"), false);
});

test("sair da conta não joga quem está nas comandas para o CRM", () => {
  assert.ok(read("src/app/App.tsx").includes('if (isComandasPath(location.pathname)) return;\n    navigate("/admin"'));
});

test("a função pública limita a taxa antes de consultar e só ela fala com o banco como serviço", () => {
  const source = read("supabase/functions/comanda-public/index.ts");
  assert.ok(source.indexOf('await limit("ip:"') > 0);
  assert.ok(source.indexOf('await limit("ip:"') < source.indexOf('admin.rpc("comanda_public_v1"'));
  assert.ok(read("supabase/config.toml").includes("[functions.comanda-public]\nverify_jwt = false"));
});

test("telas protegem o próximo cliente e não cobram duas vezes", () => {
  const screen = (name) => read("src/features/comandas/presentation/" + name + ".tsx");
  // O caixa só pesa o prato (o buffet é do garçom) e a saída não recebe pagamento nem pede confirmação.
  assert.ok(screen("ScaleScreen").includes('kind: "plate", mode: "weight"'));
  assert.equal(screen("ExitScreen").includes("<Payment"), false);
  assert.equal(screen("ExitScreen").includes("registerPayment"), false);
  assert.ok(screen("ExitScreen").includes("repository.exit(card.number)"));
  assert.equal(screen("ExitScreen").includes("<AdminButton"), false);
  assert.ok(screen("ExitScreen").includes("<ConsumptionList tab={reading.tab} readOnly />"));
  assert.ok(screen("ScaleScreen").includes("<CardReader key={round} disabled={sending}"));
  assert.ok(screen("WaiterScreen").includes('<IconTabs<View> disabled={sending}'));
  assert.ok(screen("WaiterScreen").includes('if (!waiting) notifyAdmin("Pedido lançado'));
  // A confirmação fica na camada das janelas; o ConfirmDialog de exclusão abria atrás delas.
  for (const name of ["Payment", "ManagerCards", "ComandasApp"]) assert.equal(screen(name).includes("ConfirmDialog"), false, name);
});

test("dinheiro e cartão só no caixa; garçom e salão cobram por Pix", () => {
  const screen = (name) => read("src/features/comandas/presentation/" + name + ".tsx");
  assert.ok(screen("CashierScreen").includes("<Payment cashier />"));
  for (const name of ["WaiterScreen", "FloorScreen"]) assert.equal(screen(name).includes("<Payment cashier"), false, name);
  assert.ok(screen("Payment").includes('{cashier && can("receive") && <div className="w-full"><IconTabs<Method>'));
  assert.ok(screen("Payment").includes('useState<Method>("pix_key")'));
});

test("as telas gravam só por RPC: nenhuma escrita direta nas tabelas", () => {
  const repository = read("src/features/comandas/infrastructure/comandas.repository.ts");
  assert.equal(repository.includes(".from("), false);
});
