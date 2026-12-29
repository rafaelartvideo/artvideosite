import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const screen = name => read(`src/features/field-tracking/presentation/${name}`);
const migration = read("supabase/migrations/20261230200000_logistics_company_fuel_and_no_manual.sql");

test("configurações abrem por um menu ancorado na engrenagem do título, sem modal de opções", () => {
  const tab = screen("TabFieldTracking.tsx");
  assert.ok(tab.includes('<DropdownMenuTrigger asChild>\n            <AdminIconButton ariaLabel="Configurações do Mapa de Campo"'));
  for (const label of ["GPS do aplicativo", "Diagnóstico dos aparelhos", "Notificações do aplicativo", "Preços dos combustíveis", "Traccar Server", "Manual do rastreamento", "Localização deste dispositivo"]) {
    assert.ok(tab.includes(`/> ${label}</DropdownMenuItem>`), label);
  }
  assert.ok(!tab.includes("AdminModalMenu"));
  assert.ok(!tab.includes("Settings2") && tab.includes("<Settings size={18}/></AdminIconButton>"));
  // O botão de ícone precisa entregar a ref para o menu ancorar nele.
  assert.ok(read("src/shared/ui/admin/AdminLayout.tsx").includes("export const AdminIconButton = React.forwardRef<HTMLButtonElement, AdminIconButtonProps>"));
});

test("não se cria operação manual: sem botão na tela e recusada pelo banco", () => {
  assert.ok(!existsSync("src/features/field-tracking/presentation/ManualJobDialog.tsx"));
  for (const name of ["FleetWorkspace.tsx", "LogisticsJobsWorkspace.tsx", "RouteCostPlanner.tsx"]) assert.doesNotMatch(screen(name), /ManualJob|Operação manual|operação manual/, name);
  assert.ok(!read("src/features/field-tracking/infrastructure/logistics-costs.repository.ts").includes("create_manual_logistics_job_v1"));
  assert.match(migration, /before insert on public\.logistics_jobs/);
  assert.match(migration, /if new\.is_manual or new\.is_service then\s+raise exception/);
});

test("novas apurações usam só o preço de combustível da empresa, sem apagar dado", () => {
  assert.doesNotMatch(migration, /\b(drop table|drop column|truncate|delete from|update public\.)\b/i);
  const priceAt = migration.slice(migration.indexOf("function private.logistics_fuel_price_at"), migration.indexOf("function private.logistics_shift_rates"));
  assert.ok(priceAt.includes("vehicle_id is null"));
  assert.doesNotMatch(priceAt, /vehicle_id = p_vehicle|logistics_vehicle_records/);
  const closing = migration.slice(migration.indexOf("FUNCTION private.snapshot_logistics_journey_metrics"));
  assert.ok(closing.includes("from public.logistics_fuel_prices f where f.organization_id=old.organization_id and f.vehicle_id is null"));
  assert.ok(!closing.includes("logistics_vehicle_records"));
  assert.match(migration, /alter policy fuel_insert[\s\S]*vehicle_id is null\);/);
  const dialog = screen("FuelPricesSettings.tsx");
  assert.ok(dialog.includes('title="Preços dos combustíveis"'));
  assert.ok(dialog.includes("<History size={15} />"));
  assert.doesNotMatch(dialog, /<Section|por veículo|Atualizar preços/);
});

test("campo monetário: casas configuráveis e apagar não vira zero informado", async () => {
  const controls = read("src/shared/ui/admin/AdminFormControls.tsx");
  const source = controls.slice(controls.indexOf("function currencyInputDisplay("), controls.indexOf("export function FCurrencyInput("));
  const { code } = await transformWithEsbuild(`const formatCurrency = v => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);\n${source}\nexport { currencyInputDisplay, currencyInputValue };`, "money.ts", { loader: "ts" });
  const money = await import("data:text/javascript," + encodeURIComponent(code));
  const text = value => value.replace(/\s/g, " ");
  assert.equal(text(money.currencyInputDisplay("6.099", 3)), "R$ 6,099");
  assert.equal(text(money.currencyInputDisplay("0.0001", 4)), "R$ 0,0001");
  assert.equal(money.currencyInputValue("R$ 6,099", false, 3), "6.099");
  assert.equal(money.currencyInputValue("R$ 1.234,56"), "1234.56");
  assert.equal(money.currencyInputValue("R$ -", true), "-0.00");
  assert.equal(money.currencyInputValue("-R$ 0,005", true), "-0.05");
  assert.ok(controls.includes('const erased = typed.length < currencyInputDisplay(value, decimalPlaces).length && !/[1-9]/.test(typed);'));
});

test("modais do Mapa de Campo abrem com dimensão própria e estável", () => {
  for (const [file, title] of [["FleetWorkspace.tsx", '"Detalhes da jornada"'], ["FuelPricesSettings.tsx", "Preços dos combustíveis"], ["TrackingSettingsViews.tsx", "GPS do aplicativo"], ["AppNotificationsView.tsx", "Notificações do aplicativo"], ["CostCalculatorDialog.tsx", "Calcular custos"], ["RoutesWorkspace.tsx", "Gerenciar jornada"]]) {
    const line = screen(file).split("\n").find(row => row.includes("<AdminDialog") && row.includes(title));
    assert.match(line ?? "", /h-\[min\(\d+px,calc\(100dvh-2rem\)\)\]|\$\{|className="max-w-[0-9a-z]+ h-/, `${file}: ${title}`);
  }
  // A preparação do AdminDialog troca a largura da janela: aqui o carregamento fica no conteúdo.
  for (const file of ["FleetWorkspace.tsx", "RoutesWorkspace.tsx", "JourneyMapSupport.tsx"]) assert.ok(!screen(file).includes("preparingText="), file);
});
