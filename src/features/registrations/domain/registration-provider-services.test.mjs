import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("prestadores são um módulo exclusivo da Union, sem vínculo de usuários ou cadastros das empresas", async () => {
  const editor = read("src/features/registrations/presentation/RegistrationEditor.tsx");
  const list = read("src/features/registrations/presentation/TabRegistrations.tsx");
  const dashboard = read("src/features/dashboard/presentation/TabDashboard.tsx");
  const routes = read("src/app/Admin.tsx");
  const sidebar = read("src/features/admin-shell/presentation/AdminSidebar.tsx");
  const providerScreen = read("src/features/platform-providers/presentation/PlatformProvidersPage.tsx");

  for (const file of [editor, list, dashboard]) {
    assert.doesNotMatch(file, /service_provider|ProviderServicesEditor|Prestadores de serviço/);
  }
  assert.match(routes, /tab === "serviceProviders"\) return isPlatformOperatorOrganization && !crmMode/);
  assert.match(sidebar, /tab === "serviceProviders"\) return isPlatformOperatorOrganization/);
  assert.match(providerScreen, /canManage = isUnion && hasPermission\("platform.providers.manage"\)/);
  const result = await transformWithEsbuild(providerScreen, "PlatformProvidersPage.tsx", {loader:"tsx"});
  assert.ok(result.code.length > 1000);
});

test("filtros paginados, cards, seleção alfabética com marcados no topo e novos serviços", () => {
  const ui = read("src/features/platform-providers/presentation/PlatformProvidersPage.tsx");
  const repository = read("src/features/platform-providers/infrastructure/platform-providers.repository.ts");
  const migration = read("supabase/migrations-archive/20261103152339_union_platform_provider_directory_search.sql");
  assert.match(ui, /grid gap-4 md:grid-cols-2 xl:grid-cols-3/);
  assert.match(ui, /selected.includes\(b.id\)/);
  assert.match(ui, /normalSort\(a.name, b.name\)/);
  // O cadastro em lote abre no modal; a selecao depende de onde ele foi aberto.
  // Nao exigir a forma textual do callback (inline x funcao assíncrona).
  assert.match(ui, /serviceModal && <AdminDialog open title="Novo serviço"/);
  assert.match(ui, /onCreateBatch=/);
  assert.match(ui, /addBatch\(items,\s*serviceModal\.selectNew\)/);
  assert.match(ui, /if\s*\(selectNew\)\s*setSelectedServiceIds/);
  assert.match(ui, /setSelectedServiceIds\(current => \[\.\.\.new Set\(\[\.\.\.current, \.\.\.added\.map\(item => item\.id\)\]\)\]\)/);
  assert.match(repository, /addPlatformServices/);
  const batchEditor = read("src/features/platform-providers/presentation/PlatformServiceBatchEditor.tsx");
  assert.match(batchEditor, /Adicionar outra subcategoria/);
  assert.match(batchEditor, /Adicionar outro serviço/);
  assert.match(ui, /<AdminSubsectionTabs value=\{section\}/);
  assert.match(ui, /onChange=\{setSection\}/);
  assert.match(repository, /list_platform_service_providers/);
  assert.match(migration, /p_service_id uuid/);
  assert.match(migration, /p_state text/);
  assert.match(migration, /p_city text/);
  assert.match(migration, /limit least\(/);
});

test("prestadores, serviços e anexos são isolados por permissão Union e RLS", () => {
  const sql = read("supabase/migrations-archive/20261103152225_union_platform_service_provider_directory.sql");
  const repository = read("src/features/platform-providers/infrastructure/platform-providers.repository.ts");
  assert.match(sql, /enable row level security/);
  assert.match(sql, /private\.has_organization_permission/);
  assert.match(sql, /platform_operator_organization_id/);
  assert.match(sql, /security invoker/);
  assert.match(sql, /platform_provider_files_insert/);
  assert.match(sql, /public\.entity_roles add constraint entity_roles_role_check/);
  assert.match(repository, /createSignedUrl/);
  assert.match(repository, /file.size > 10 \* 1024 \* 1024/);
});

test("salvar cliente não insere vínculo de prestador removido da base dos parceiros", () => {
  const split = read("supabase/migrations-archive/20261103152225_union_platform_service_provider_directory.sql");
  const fix = read("supabase/migrations-archive/20261105212500_fix_registration_save_after_union_provider_split.sql");
  assert.match(split, /check \(role = any\(array\['customer','employee','supplier'\]/);
  assert.match(fix, /v_old_insert/);
  assert.match(fix, /v_definition := replace\(v_definition, v_old_insert, ''\)/);
  assert.match(fix, /where role_input not in \('customer','employee','supplier'\)/);
  assert.match(fix, /if not \(v_has_customer or v_has_employee or v_has_supplier\) then/);
});


test("agenda semanal de acesso permite vários intervalos sem sobreposição e separa expediente técnico", async () => {
  const domain = read("src/features/registrations/domain/employee-access-hours.ts");
  const repo = read("src/features/registrations/infrastructure/employee-access-hours.repository.ts");
  const modal = read("src/features/registrations/presentation/EmployeeAccessHoursDialog.tsx");
  const editor = read("src/features/registrations/presentation/RegistrationEditor.tsx");
  const details = read("src/features/registrations/presentation/RegistrationDetails.tsx");
  const registrations = read("src/features/registrations/presentation/TabRegistrations.tsx");
  const auth = read("src/lib/auth.tsx");
  const app = read("src/app/App.tsx");
  const sql = read("supabase/migrations-archive/20261110210000_employee_crm_access_hours.sql");
  for (const [path, source] of [
    ["EmployeeAccessHoursDialog.tsx", modal], ["RegistrationEditor.tsx", editor],
    ["RegistrationDetails.tsx", details], ["TabRegistrations.tsx", registrations], ["auth.tsx", auth], ["App.tsx", app],
  ]) assert.ok((await transformWithEsbuild(source, path, { loader: "tsx" })).code.length > 100, path);
  assert.ok((await transformWithEsbuild(repo, "employee-access-hours.repository.ts", { loader: "ts" })).code.length > 100);
  const transformed = await transformWithEsbuild(domain, "employee-access-hours.ts", { loader: "ts" });
  const logic = await import("data:text/javascript;base64," + Buffer.from(transformed.code).toString("base64"));
  const empty = logic.emptyEmployeeAccessHours();
  assert.equal(empty.enabled, false, "escalas não configuradas não bloqueiam funcionários atuais");
  assert.equal(empty.days.length, 7);
  const monday = empty.days.find(d => d.weekday === 1);
  monday.intervals = [{ start: "08:00", end: "12:00" }, { start: "13:00", end: "18:00" }];
  assert.equal(logic.validateEmployeeAccessHours(empty), null);
  monday.intervals.push({ start: "11:00", end: "14:00" });
  assert.match(logic.validateEmployeeAccessHours(empty), /sobrepostos/);
  monday.intervals.pop();
  monday.intervals[0].end = "08:00";
  assert.match(logic.validateEmployeeAccessHours(empty), /início/);
  assert.equal(logic.nextFreeAccessInterval([{ start: "08:00", end: "12:00" }]).start, "13:00");
  assert.doesNotMatch(editor, /onOpenHours|<CalendarClock size=\{16\}\/> Horários/);
  assert.match(details, /title="Acesso e Permissões"/);
  assert.match(details, /Horários de acesso/);
  assert.match(registrations, /Preparando cadastro/);
  assert.match(modal, /Agenda semanal/);
  assert.match(modal, /Copiar horários de outro funcionário/);
  assert.match(modal, /variant="secondary" disabled=\{busy\} onClick=\{onClose\}>Fechar/);
  assert.match(registrations, /stagedAccessHours/);
  assert.match(registrations, /saveEmployeeAccessHours/);
  assert.match(auth, /checkMyEmployeeAccessWindow/);
  assert.match(app, /Fora do horário de acesso/);
  for (const token of [
    "employee_crm_access_hours", "validate_employee_crm_access_days",
    "private.employee_crm_access_now", "private.has_effective_organization_permission",
    "private.has_organization_permission", "get_employee_crm_access_hours_v1",
    "save_employee_crm_access_hours_v1", "check_my_employee_crm_access_hours_v1",
    "list_employee_crm_access_sources_v1", "enable row level security",
  ]) assert.ok(sql.includes(token), token);
});

test("agenda de acesso usa a entidade de cadastro unificado, inclusive funcionários sem registro legado", () => {
  const repo=read("src/features/registrations/infrastructure/employee-access-hours.repository.ts");
  const modal=read("src/features/registrations/presentation/EmployeeAccessHoursDialog.tsx");
  const form=read("src/features/registrations/presentation/TabRegistrations.tsx");
  const sql=read("supabase/migrations-archive/20261110213000_employee_crm_hours_unified_entities.sql");
  assert.match(sql,/entity_crm_access_hours|employee_crm_access_hours/);
  assert.match(sql,/entity_id/);
  assert.match(sql,/entity_employee_details/);
  assert.match(sql,/private\.employee_crm_access_now/);
  assert.match(sql,/get_employee_crm_access_hours_v2/);
  assert.match(sql,/save_employee_crm_access_hours_v2/);
  assert.match(sql,/check_my_employee_crm_access_hours_v2/);
  assert.match(repo,/get_employee_crm_access_hours_v2/);
  assert.match(repo,/save_employee_crm_access_hours_v2/);
  assert.match(repo,/p_entity_id: entityId/);
  assert.match(modal,/entityId/);
  assert.match(form,/saveEmployeeAccessHours\(activeOrganizationId, savedId, stagedAccessHours\)/);
  assert.match(form,/entityId=\{routeRegistration\.id\}/);
});

test("expediente não bloqueia contas sem configuração e falha transitória não revoga acesso irrestrito", () => {
  const migration=read("supabase/migrations-archive/20261111125500_employee_crm_hours_unrestricted_default.sql");
  const auth=read("src/lib/auth.tsx");
  assert.match(migration, /member\.status = 'active'/);
  assert.match(migration, /private\.can_access_organization\(p_organization_id\)/);
  assert.match(migration, /if not exists \([\s\S]*?config\.enabled[\s\S]*?then/);
  assert.match(migration, /'allowed',true,'restricted',false/);
  assert.match(migration, /private\.employee_crm_access_now\(p_organization_id, v_actor\)/);
  assert.match(auth, /lastVerifiedWindow\?\.allowed && lastVerifiedWindow\.restricted === false/);
  assert.match(auth, /setAccessError\(null\);\s*setAccessWindow\(status\);/);
  assert.match(auth, /previousAllowed = false;/);
});

test("expediente valida login antes da sessão, avisa em 15 e 5 minutos e não faz polling constante", () => {
  const db=read("supabase/migrations-archive/20261111143000_employee_schedule_fast_auth_boundaries.sql");
  const edge=read("supabase/functions/username-auth/index.ts");
  const auth=read("src/lib/auth.tsx");
  const repo=read("src/features/auth/infrastructure/auth.repository.ts");
  const login=read("src/features/auth/presentation/AdminLogin.tsx");
  assert.match(db, /IF NOT EXISTS \(/);
  assert.match(db, /employee_crm_hours_enabled_org_idx/);
  assert.match(db, /'server_now',now\(\),'next_end_at',v_end_at/);
  assert.match(edge, /allowedByEmployeeSchedule\(login\.id, signIn\.data\.session\.access_token\)/);
  assert.match(edge, /code: "outside_hours"/);
  assert.match(edge, /outsideHoursMessage\(schedule\.intervals\)/);
  assert.match(edge, /code: "schedule_unavailable"/);
  assert.match(repo, /"outside_hours" \| "schedule_unavailable"/);
  assert.match(login, /result === "outside_hours"/);
  assert.match(login, /setError\(message \|\|/);
  assert.match(login, /Só carregar o CRM depois que o servidor confirmou o expediente/);
  assert.match(auth, /accessWarningLevel\(remaining\)/);
  assert.match(auth, /notifyAdminPinned\(\s*SCHEDULE_NOTICE_ID/);
  assert.match(auth, /signOutForSchedule\(windowData\)/);
  assert.match(auth, /ACCESS_RECHECK_MS = 5 \* 60_000/);
  assert.match(auth, /window\.setInterval\(heartbeat, ACCESS_HEARTBEAT_MS\)/);
  assert.doesNotMatch(auth, /SCHEDULE_WARNING_MS|setInterval\(\(\) => void checkWindow\(\)/);
});

test("encerramento por horário revalida ao voltar de segundo plano, suspensão e rede, sem salvar nada", () => {
  const auth=read("src/lib/auth.tsx");
  const effect=auth.slice(auth.indexOf("function signOutForSchedule"));
  for (const evento of ['"focus"', '"online"', '"pageshow"', '"visibilitychange"', "ACCESS_RECHECK_EVENT"]) {
    assert.ok(effect.includes("addEventListener(" + evento) || effect.includes("addEventListener(" + evento.replace(/"/g, "")), evento);
  }
  assert.match(effect, /ACCESS_RESUME_GAP_MS/);
  assert.match(effect, /ACCESS_PRE_DEADLINE_MS/);
  assert.match(effect, /document\.visibilityState !== "visible"\) return;/);
  // O prazo vem do relógio do servidor e do instante do recebimento, nunca de server_now antigo.
  assert.match(auth, /accessDeadlineLocal\(windowData\.server_now, windowData\.next_end_at, accessWindowReceivedAtRef\.current\)/);
  // A saída zera permissões antes de encerrar e usa o aviso compartilhado entre abas.
  const sign=auth.slice(auth.indexOf("function signOutForSchedule"), auth.indexOf("// Cronômetro local"));
  assert.ok(sign.indexOf("setPermissions([])") < sign.indexOf("void signOut()"));
  assert.match(sign, /writeLoginNotice\(/);
  assert.match(sign, /clearScheduleNotice\(\)/);
});

test("avisos de horário usam o feedback do CRM, ficam fixos e um substitui o outro", () => {
  const feedback=read("src/shared/ui/admin/AdminFeedback.tsx");
  const auth=read("src/lib/auth.tsx");
  assert.match(feedback, /export function notifyAdminPinned\(id: string, message: unknown, type: FeedbackType = "warning"\)/);
  assert.match(feedback, /export function dismissAdminPinned\(id: string\)/);
  assert.match(feedback, /kind: "pinned-toast"/);
  assert.match(feedback, /<Toast key=\{"pinned-" \+ pinnedToast\.serial\} pinned persistent/);
  assert.match(feedback, /pointer-events-auto/);
  assert.match(auth, /const SCHEDULE_NOTICE_ID = "access-schedule-ending"/);
  assert.match(auth, /accessWarningTone\(level\)/);
});

test("migration do horário informa intervalos do dia e revoga sessões fora do expediente no servidor", () => {
  const sql=read("supabase/migrations/20261222180000_access_schedule_session_enforcement.sql");
  assert.match(sql, /private\.employee_crm_access_intervals/);
  assert.match(sql, /'today_intervals',v_intervals/);
  assert.match(sql, /create or replace function public\.check_my_employee_crm_access_hours_v2\(p_organization_id uuid\)/);
  assert.match(sql, /private\.revoke_outside_hours_sessions_v1/);
  assert.match(sql, /private\.employee_crm_access_now\(member\.organization_id, candidate\.user_id\)/);
  assert.match(sql, /delete from auth\.sessions/);
  assert.match(sql, /cron\.schedule\(\s*'revoke-outside-hours-crm-sessions'/);
  assert.doesNotMatch(sql, /drop (table|function|schema)|truncate|delete from public\./i);
});

test("alteração de escala pelo gestor chega à sessão aberta por Realtime, sem polling extra", () => {
  const auth=read("src/lib/auth.tsx");
  const effect=auth.slice(auth.indexOf("// Respeita alterações de expediente"), auth.indexOf("function cancelScheduledAccessLoad"));
  assert.match(effect, /\.channel\(`access-schedule:\$\{session\.user\.id\}`\)/);
  assert.match(effect, /table: "employee_crm_access_revision"/);
  assert.match(effect, /filter: `user_id=eq\.\$\{session\.user\.id\}`/);
  // Rajadas viram uma única consulta e o canal é removido junto com o efeito.
  assert.match(effect, /ACCESS_REALTIME_DEBOUNCE_MS/);
  assert.match(effect, /supabase\.removeChannel\(scheduleChannel\)/);
  // Mesma função de verificação das demais origens (foco, rede, retomada, 5 min).
  assert.match(effect, /onScheduleSignal = \(\) => \{[\s\S]*void checkWindow\(\);[\s\S]*ACCESS_REALTIME_DEBOUNCE_MS/);
});

test("migration da fase 2: permissões respeitam o horário, guarda só para service_role e revogação imediata", () => {
  const sql=read("supabase/migrations/20261222200000_access_schedule_realtime_and_guard.sql");
  assert.match(sql, /create or replace function public\.my_organization_permissions\(p_organization_id uuid\)/);
  assert.match(sql, /private\.employee_crm_access_now\(p_organization_id, \(select auth\.uid\(\)\)\) as allowed/);
  assert.match(sql, /where gate\.allowed/);
  assert.match(sql, /grant execute on function public\.employee_crm_access_guard_v1\(uuid, uuid\) to service_role/);
  assert.match(sql, /create trigger employee_crm_access_hours_changed\s+after insert or update or delete on public\.employee_crm_access_hours/);
  assert.match(sql, /perform private\.revoke_outside_hours_sessions_for_user_v1\(v_user\)/);
  assert.match(sql, /policy employee_crm_access_revision_self_read[\s\S]*using \(user_id = \(select auth\.uid\(\)\)\)/);
  assert.match(sql, /'30 seconds'/);
  assert.doesNotMatch(sql, /drop (table|function|schema)|truncate|delete from public\./i);
});

test("Edge Functions de gestão de usuários usam o guarda central depois de validar o token", () => {
  const employee=read("supabase/functions/employee-access/index.ts");
  const partner=read("supabase/functions/partner-users/index.ts");
  for (const source of [employee, partner]) {
    assert.match(source, /import \{ enforceEmployeeHours \} from "\.\.\/_shared\/access-hours-guard\.ts"/);
    assert.match(source, /if \(outsideHours\) return outsideHours;/);
  }
  assert.ok(employee.indexOf("authenticatedUser(req)") < employee.indexOf("enforceEmployeeHours(caller.id"));
  assert.ok(partner.indexOf("authClient.auth.getUser(token)") < partner.indexOf("enforceEmployeeHours(callerData.user.id"));
  // Webhooks, workers e rotinas internas continuam sem o guarda.
  for (const name of ["union-whatsapp-webhook", "queue-whatsapp-notify", "fiscal-capture-worker", "union-pbx-agent", "sac-digital-webhook"]) {
    assert.doesNotMatch(read(`supabase/functions/${name}/index.ts`), /enforceEmployeeHours/);
  }
});
