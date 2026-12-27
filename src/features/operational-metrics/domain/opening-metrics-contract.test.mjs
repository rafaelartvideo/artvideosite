import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const migrationFull = read("supabase/migrations/20261223170000_os_opening_metrics.sql");
const migration = migrationFull.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");

test("migration das métricas de abertura isola por empresa e fecha o acesso direto às tabelas", () => {
  for (const table of ["operational_metric_policies", "operational_metric_sessions"]) {
    assert.ok(migration.includes(`alter table public.${table} enable row level security`), `${table} sem RLS`);
    assert.match(migration, new RegExp(`revoke all on public\\.${table} from public, anon, authenticated`), `${table} aberta`);
  }
  assert.doesNotMatch(migration, /grant\s+(select|insert|update|delete|all)[^;]*on\s+(table\s+)?public\.operational_metric/i);
  assert.doesNotMatch(migration, /\bdrop\s+(table|column|schema)\b|\btruncate\b|\bdelete\s+from\s+public\.(service_orders|organization_audit_logs)/i);
  assert.ok(migration.includes("unique") && migration.includes("service_order_id"), "OS não pode ter duas sessões");
});

test("RPCs públicas são security definer, com search_path fixo e sem execução anônima", () => {
  const rpcs = [...migration.matchAll(/create or replace function public\.(os_opening_metrics_\w+)/g)].map((m) => m[1]);
  assert.ok(rpcs.length >= 8, `RPCs esperadas, achadas ${rpcs.length}`);
  for (const name of rpcs) {
    const start = migration.indexOf(`function public.${name}`);
    const header = migration.slice(start, start + 900);
    assert.match(header, /security definer/, `${name} sem security definer`);
    assert.match(header, /set search_path/, `${name} sem search_path fixo`);
    assert.ok(migration.includes(`revoke all on function public.${name}`) || migration.includes("revoke all on function public.os_opening_metrics_"), `${name} sem revoke`);
    assert.ok(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated`).test(migration), `${name} sem grant para authenticated`);
  }
  assert.doesNotMatch(migration, /grant execute on function[^;]*to (anon|public)\b/i);
});

test("migration cria as quatro permissões específicas e audita mudanças de política", () => {
  for (const key of ["dashboard", "users", "order_view", "manage"]) {
    assert.ok(migration.includes(`orders.opening_metrics.${key}`), `permissão ${key} ausente`);
  }
  assert.ok(migration.includes("operational_metrics.policy.updated"), "auditoria da política ausente");
  assert.ok(migration.includes("has_tenant_module_permission"), "checagem de permissão por empresa ausente");
});

test("finalização como concluída só aceita OS da mesma empresa criada pelo mesmo usuário", () => {
  assert.ok(migration.includes("organization_audit_logs"), "criador não verificado");
  assert.ok(migration.includes("return_root_id"), "OS de retorno deve ser rejeitada");
  assert.ok(migration.includes("55000"), "conflito de sessão encerrada");
  assert.ok(migration.includes("opmetrics_assert_view_v1"), "visualização sem validação central");
});

test("permissões novas aparecem na taxonomia com dependências", () => {
  const taxonomy = read("src/features/employees/domain/permission-taxonomy.ts");
  for (const key of ["dashboard", "users", "order_view", "manage"]) {
    assert.ok(taxonomy.includes(`orders.opening_metrics.${key}`), `taxonomia sem ${key}`);
  }
});

test("a medição só começa no formulário de Nova OS e nunca bloqueia salvar", () => {
  const tab = read("src/features/orders/presentation/TabOrders.tsx");
  assert.ok(tab.includes("useMetricSession("), "TabOrders sem sessão de métrica");
  assert.ok(tab.includes("!editingOS") && tab.includes("!receivingOrderId") && tab.includes('hasPermission("orders.create")'), "ativação deve excluir edição e recebimento");
  assert.ok(tab.includes("void openingMetrics.complete(savedOrderId)"), "conclusão deve ser disparada sem await");
  assert.ok(tab.includes("openingMetrics.cancel()"), "cancelamento explícito não registrado");
  assert.ok(tab.includes("noteValidationError") && tab.includes("noteSaveError"), "erros de validação/salvamento não contados");
  const complete = tab.indexOf("openingMetrics.complete(savedOrderId)");
  const created = tab.lastIndexOf("savedOrderId", complete - 1);
  assert.ok(created > -1 && created < complete, "OS deve existir antes da conclusão da sessão");
});

test("o editor marca as etapas reais do formulário sem re-render contínuo", () => {
  const editor = read("src/features/orders/presentation/OrderEditorPage.tsx");
  for (const step of ["customer", "logistics", "equipment", "problem", "custom_fields", "submit"]) {
    assert.ok(editor.includes(`stepProps("${step}")`), `etapa ${step} sem marcação`);
  }
  const equipment = read("src/features/orders/presentation/OrderEquipmentSection.tsx");
  assert.ok(equipment.includes('metricStepProps?.("media")'), "etapa de fotos sem marcação");
  const hook = read("src/features/operational-metrics/application/useMetricSession.ts");
  assert.doesNotMatch(hook, /\bsetInterval\s*\(\s*\w+\s*,\s*1000\s*\)/, "sem temporizador por segundo");
  assert.doesNotMatch(hook, /\bkey\b\s*:\s*e\.key|event\.key\b/, "nunca registrar o conteúdo digitado");
  assert.ok(hook.includes("passive: true"), "ouvintes devem ser passivos");
});

test("botão Tempo de abertura exige permissão própria e não mostra OS de retorno", () => {
  const page = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const actions = read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const button = page.split("\n").find((line) => line.includes('ariaLabel="Tempo de abertura"'));
  assert.ok(button, "botão de métricas ausente no cabeçalho");
  assert.ok(button.includes('<OrderReturnSwitcher order={detail} />'), "botão deve ficar ao lado do número da OS");
  assert.match(button, /!monitorView && !detail\.return_root_id && hasPermission\("orders\.opening_metrics\.order_view"\) && hasPermission\("orders\.details\.view"\) && <AdminIconButton variant="secondary"/);
  assert.ok(!actions.includes('"Tempo de abertura"'), "botão não deve permanecer na toolbar inferior");
  assert.match(page, /!monitorView && !detail\.return_root_id && hasPermission\("orders\.opening_metrics\.order_view"\) && hasPermission\("orders\.details\.view"\) && <OrderOpeningMetricsDialog/);
  const dialog = read("src/features/orders/presentation/OrderOpeningMetricsDialog.tsx");
  assert.ok(dialog.includes("Timer") || dialog.includes("sem dados") || dialog.includes("Sem dados") || dialog.includes("não possui"), "estado sem dados ausente");
});

test("configuração e desempenho ficam em OS e no painel de OS, sem novo módulo", () => {
  const settings = read("src/features/orders/presentation/OrderSettingsDialog.tsx");
  assert.ok(settings.includes("OrderOperationalMetricsSettings") && settings.includes('"orders.opening_metrics.manage"'));
  const dashboard = read("src/features/dashboard/presentation/TabDashboard.tsx");
  assert.ok(dashboard.includes("DashboardOpeningPerformance") && dashboard.includes('"orders.opening_metrics.dashboard"') && dashboard.includes('widgetVisible("opening_performance")'));
  const widgets = read("src/features/dashboard/domain/dashboard-widgets.ts");
  assert.ok(widgets.includes('"opening_performance"'));
});

test("auditoria de RLS: visibilidade por linha, privacidade do painel e limites de carga", () => {
  assert.ok(migration.includes("private.can_view_service_order(p_order_id)"), "modal da OS deve respeitar a visibilidade da OS");
  assert.ok(migration.includes("pg_column_size(p_payload) > 8192"), "payload sem limite");
  assert.ok(migration.includes("pg_advisory_xact_lock"), "limite de sessões sem trava");
  assert.ok(migration.includes("Período mínimo de 24 horas"), "painel agregado sem janela mínima");
  assert.ok(migration.includes("private.permission_belongs_to_organization(r.organization_id, target.key)"), "concessão deve respeitar o módulo da empresa");
  for (const line of migration.split("\n").filter((l) => l.startsWith("revoke all on function private."))) {
    assert.ok(line.includes("service_role"), "função private acessível ao service_role: " + line);
  }
});
