import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const migrationFull = read("supabase/migrations/20261223190000_workstations_foundation.sql");
const migration = migrationFull.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (["bin", "obj", "node_modules"].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out); else out.push(full);
  }
  return out;
}
const csharp = walk("tools/union-world-windows").filter((f) => /\.(cs|xaml|csproj|iss)$/.test(f));

test("todas as tabelas de estações têm RLS, sem política e sem grants para usuários", () => {
  const tables = [...migration.matchAll(/create table if not exists public\.(workstation\w*|workstations)\b/g)].map((m) => m[1]);
  assert.ok(tables.length >= 7, "tabelas esperadas");
  for (const table of tables) {
    assert.ok(migration.includes(`alter table public.${table} enable row level security`), `${table} sem RLS`);
    assert.match(migration, new RegExp(`revoke all on public\\.${table} from public, anon, authenticated`), `${table} aberta`);
  }
  // Únicas políticas: bloqueios restritivos em tabelas de cliente (identidade de dispositivo não é cliente).
  const policies = [...migration.matchAll(/create policy (\w+) on public\.(\w+) as (\w+)/gi)];
  assert.ok(policies.every((p) => p[1] === "workstation_device_blocked" && p[3].toLowerCase() === "restrictive" && !p[2].startsWith("workstation")));
  assert.doesNotMatch(migration, /grant\s+(select|insert|update|delete|all)[^;]*on\s+(table\s+)?public\.workstation/i);
  assert.doesNotMatch(migration, /\bdrop\s+(table|column|schema)\b|\btruncate\b/i);
});

test("captura de tela e visualização ao vivo ficam travadas no banco", () => {
  assert.ok(migration.includes("screen_view_enabled boolean not null default false check (screen_view_enabled = false)"));
  assert.ok(migration.includes("screen_capture_enabled boolean not null default false check (screen_capture_enabled = false)"));
  assert.ok(migration.includes("monitoring_enabled boolean not null default false"), "monitoramento deve nascer desligado");
});

test("RPCs: security definer, search_path fixo, sem execução anônima e pareamento só para service_role", () => {
  const rpcs = [...migration.matchAll(/create or replace function public\.(workstations?_\w+)/g)].map((m) => m[1]);
  assert.ok(rpcs.length >= 14);
  for (const name of rpcs) {
    const header = migration.slice(migration.indexOf(`function public.${name}`), migration.indexOf(`function public.${name}`) + 700);
    assert.match(header, /security definer/, `${name} sem security definer`);
    assert.match(header, /set search_path = ''/, `${name} sem search_path fixo`);
  }
  for (const name of ["workstation_enroll_reserve_v1", "workstation_enroll_release_v1", "workstation_enroll_finish_v1"]) {
    assert.match(migration, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to service_role`));
    assert.doesNotMatch(migration, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated`));
  }
  assert.doesNotMatch(migration, /grant execute on function[^;]*to (anon|public)\b/i);
  for (const line of migration.split("\n").filter((l) => l.startsWith("revoke all on function private."))) {
    assert.ok(line.includes("service_role"), line);
  }
});

test("o dispositivo só enxerga a própria estação e a revogação vale imediatamente", () => {
  const fn = migration.slice(migration.indexOf("function public.workstation_device_sync_v1"));
  assert.ok(fn.includes("where device_user_id = v_uid"), "identidade do dispositivo vem do auth.uid()");
  assert.ok(fn.includes("w.status <> 'active' then return jsonb_build_object('status', 'revoked')"), "revogação imediata");
  assert.ok(fn.includes("pg_column_size(p_payload) > 32768"), "limite de carga");
  assert.ok(fn.includes("v_mon and v_mon_agent"), "coleta só com política e agente ativos");
});

test("Edge Function de pareamento não expõe segredos nem aceita corpo grande", () => {
  const fn = read("supabase/functions/workstation-enroll/index.ts");
  assert.ok(fn.includes("length > 2048"), "corpo limitado");
  assert.ok(fn.includes("workstation_enroll_reserve_v1") && fn.includes("workstation_enroll_release_v1"), "reserva e liberação");
  assert.ok(fn.includes("deleteUser"), "limpa o usuário se o vínculo falhar");
  assert.ok(fn.includes('union_device_type: "workstation"'));
  assert.doesNotMatch(fn, /return reply\([^)]*(SERVICE_ROLE|serviceRole|key\b)/, "service role jamais na resposta");
  assert.match(read("supabase/config.toml"), /\[functions\.workstation-enroll\]\s*\nverify_jwt = false/);
});

test("aplicativo Windows: sem keylogger, sem service role, sem comando arbitrário; a tela só é lida em um arquivo, sob política", () => {
  assert.ok(csharp.length > 20);
  const forbidden = [
    /SetWindowsHookEx/i, /GetAsyncKeyState/i, /GetKeyboardState/i, /RegisterRawInputDevices/i, /mouse_event/i, /keybd_event/i,
    /GetWindowText/i, /service[_ ]?role/i, /Process\.Start\s*\(\s*(command|cmd|payload|response)/i, /Invoke-Expression/i,
  ];
  for (const file of csharp) {
    const text = read(file);
    for (const pattern of forbidden) assert.doesNotMatch(text, pattern, `${file} contém ${pattern}`);
  }
  // Entrada de mouse e teclado só é ENVIADA (suporte consentido) e apenas por um arquivo; nada lê o teclado local.
  const injecting = csharp.filter((file) => /SendInput/.test(read(file)));
  assert.deepEqual(injecting.map((file) => file.split(/[\\/]/).pop()), ["RemoteInput.cs"]);
  const session = read("tools/union-world-windows/src/UnionWorld.Agent.Core/Live/LiveSessionManager.cs");
  assert.ok(session.includes('"workstation_remote_consent_v1"') && session.indexOf('"workstation_remote_consent_v1"') < session.indexOf("controller!.Grant("), "comandos só depois do consentimento registrado");
  // A leitura de tela existe somente na captura do Windows.
  const capturing = csharp.filter((file) => /CopyFromScreen|GraphicsCapture|BitBlt\s*\(|DuplicateOutput/.test(read(file)));
  assert.deepEqual(capturing.map((file) => file.split(/[\\/]/).pop()).sort(), ["DxgiScreenCapture.cs", "GdiScreenCapture.cs", "WgcScreenCapture.cs"]);
  // Qualquer que seja o mecanismo, nada é capturado com a área de trabalho bloqueada ou protegida, e a sessão fica indicada no computador.
  const service = read("tools/union-world-windows/src/UnionWorld.Agent.Windows/ScreenCaptureService.cs");
  assert.ok(service.includes("if (!DesktopAccessible()) { Release(); return false; }"));
  assert.ok(read("tools/union-world-windows/src/UnionWorld.Agent.Windows/TrayHost.cs").includes("icon.Icon = active ? liveIcon : idleIcon;"));
  const scheduler = read("tools/union-world-windows/src/UnionWorld.Agent.Core/CaptureScheduler.cs");
  assert.ok(scheduler.includes("if (!policy.CaptureEnabled)") && scheduler.includes("if (sessionLocked)"));
  const live = read("tools/union-world-windows/src/UnionWorld.Agent.Core/Live/LiveSessionManager.cs");
  assert.ok(live.includes('"workstation_live_accept_v1"'), "só transmite depois que o banco aceita a sessão");
  assert.ok(live.includes("indicator.Show(") && live.includes("indicator.Hide();"), "o aviso é exibido enquanto transmite e sempre removido");
  const runtime = read("tools/union-world-windows/src/UnionWorld.Agent.Core/AgentRuntime.cs");
  assert.ok(runtime.includes("LiveEnabled = false, CaptureEnabled = false"), "sem monitoramento ativo nada de tela roda");
});

test("agente só lê o sistema quando a política permite e guarda credenciais com DPAPI do usuário", () => {
  const runtime = read("tools/union-world-windows/src/UnionWorld.Agent.Core/AgentRuntime.cs");
  assert.ok(runtime.includes("bool Collecting => policy.MonitoringEnabled && monitoringAgent;"));
  assert.ok(runtime.includes("wasLocked = null; // sem coleta, sem leitura do sistema"));
  const dpapi = read("tools/union-world-windows/src/UnionWorld.Agent.Windows/DpapiSecretStore.cs");
  assert.ok(dpapi.includes("DataProtectionScope.CurrentUser") && !dpapi.includes("LocalMachine"));
  assert.ok(read("tools/union-world-windows/src/UnionWorld.Agent.Core/DeviceCredentials.cs").includes("@devices.unionworld.com.br"));
});

test("CRM: página em Ferramentas, permissões próprias e seções por permissão", () => {
  const admin = read("src/app/Admin.tsx");
  assert.ok(admin.includes('route.resourceId === "workstations"') && admin.includes('hasPermission("workstations.view")'));
  const page = read("src/features/workstations/presentation/WorkstationsPage.tsx");
  for (const key of ["workstations.manage", "workstations.monitoring.view", "workstations.settings.manage"]) assert.ok(page.includes(key), key);
  const taxonomy = read("src/features/employees/domain/permission-taxonomy.ts");
  assert.ok(taxonomy.includes('workstations: "Estações de trabalho"'));
});

test("workflow do Windows testa, instala e remove, e só publica pré-lançamento sem assinatura", () => {
  const workflow = read(".github/workflows/build-union-world-windows.yml");
  assert.ok(workflow.includes("dotnet test") && workflow.includes("/VERYSILENT") && workflow.includes("--prerelease"));
  assert.ok(workflow.includes("github.ref == 'refs/heads/main' && github.event_name != 'pull_request'"));
  assert.ok(workflow.includes("sem assinatura Authenticode"));
});

test("auditoria de RLS: revogação desativa a identidade, reserva tem dono e dispositivos ficam fora de fluxos de cliente", () => {
  const revoke = read("supabase/functions/workstation-revoke/index.ts");
  assert.ok(revoke.includes("workstations_revoke_v1") && revoke.includes("ban_duration") && revoke.includes("updateUserById"));
  assert.ok(read("src/features/workstations/infrastructure/workstations.gateway.ts").includes("workstation-revoke"));
  assert.ok(migration.includes("reservation uuid"));
  assert.ok(migration.includes("private.has_organization_permission"), "sem herança de permissão da plataforma");
  assert.ok(migration.includes("private.ws_num_v1"), "números validados");
  assert.ok(migration.includes("workstation.monitoring_viewed"), "consulta ao monitoramento auditada");
  assert.equal((migration.match(/create policy workstation_device_blocked/g) || []).length, 4);
});

test("computadores usam um papel de banco próprio, sem acesso a tabelas e sem o papel authenticated", () => {
  assert.ok(migration.includes("create role workstation_device nologin noinherit nocreatedb nocreaterole nobypassrls"));
  assert.ok(migration.includes("grant workstation_device to authenticator"));
  assert.ok(migration.includes("grant execute on function public.workstation_device_sync_v1(jsonb) to workstation_device;"));
  assert.ok(!migration.includes("workstation_device_sync_v1(jsonb) to authenticated"));
  assert.ok(!/grant\s+(select|insert|update|delete|all)[^;]*\bto\s+workstation_device/i.test(migration), "nenhum privilégio em tabela");
  const enroll = read("supabase/functions/workstation-enroll/index.ts");
  assert.ok(enroll.includes('role: "workstation_device"'), "usuário de dispositivo nasce com o papel restrito");
});

test("o gatilho de novo usuário reconhece o dispositivo pela origem e pelo e-mail técnico", () => {
  const fix = read("supabase/migrations/20261223200000_workstations_device_profile_fix.sql");
  assert.ok(fix.includes("union_workstation_device") && fix.includes("^ws-[a-f0-9-]{36}@devices[.]unionworld[.]com[.]br$"));
  assert.ok(read("supabase/functions/workstation-enroll/index.ts").includes('registration_origin: "union_workstation_device"'));
});
