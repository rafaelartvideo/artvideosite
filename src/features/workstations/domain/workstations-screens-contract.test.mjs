import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const sqlFull = read("supabase/migrations/20261224100000_workstations_screen_monitoring.sql");
const sql = sqlFull.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");

test("telas: tudo nasce desligado e sem concessão automática de permissão", () => {
  assert.ok(sql.includes("live_enabled boolean not null default false") && sql.includes("capture_enabled boolean not null default false"));
  assert.ok(sql.includes("screen_live_allowed boolean not null default false") && sql.includes("screen_capture_allowed boolean not null default false"));
  assert.ok(!/insert into public\.role_permissions/i.test(sql), "permissões sensíveis não são concedidas por padrão");
  for (const key of ["workstations.screens.live", "workstations.captures.view", "workstations.captures.delete", "workstations.stream.manage", "workstations.updates.manage"]) {
    assert.ok(sql.includes(`'${key}'`), key);
  }
});

test("telas: tabelas novas com RLS, sem acesso direto; bucket privado sem políticas", () => {
  for (const table of ["workstation_screen_policies", "workstation_stream_settings", "workstation_update_policies", "workstation_captures", "workstation_live_sessions"]) {
    assert.ok(sql.includes(`create table if not exists public.${table}`), table);
    assert.ok(sql.includes(`'${table}'`), `${table} entra no laço de RLS e revogação`);
  }
  assert.ok(sql.includes("enable row level security") && sql.includes("revoke all on public.%I from public, anon, authenticated"));
  assert.ok(sql.includes("insert into storage.buckets") && sql.includes("false, 700000, array['image/jpeg']"));
  assert.ok(!/create policy[^;]*storage\.objects/i.test(sql), "sem políticas de Storage para clientes");
});

test("telas: exigem monitoramento da empresa, horário e escopo; sessão limitada e auditada", () => {
  assert.ok(sql.includes("Ative o monitoramento das estações antes de habilitar transmissão ou capturas de tela."));
  assert.ok(sql.includes("Fora do horário permitido para transmissão de telas."));
  assert.ok(sql.includes("Limite de transmissões simultâneas da empresa atingido"));
  assert.ok(sql.includes("Esta estação já está sendo visualizada por"));
  for (const event of ["screen.live_requested", "screen.live_started", "screen.live_ended", "capture.viewed", "capture.listed", "capture.deleted", "screen.policy_updated"]) {
    assert.ok(sql.includes(`'${event}'`), event);
  }
  assert.ok(sql.includes("private.ws_can_v1(w.organization_id, 'workstations.screens.live')"));
  assert.ok(sql.includes("private.ws_can_v1(p_organization_id, 'workstations.captures.view')"));
});

test("telas: o computador só executa as RPCs próprias; serviço e CRM ficam separados", () => {
  assert.ok(sql.includes("grant execute on function public.%s to workstation_device"));
  assert.ok(sql.includes("'workstation_live_accept_v1(uuid)', 'workstation_capture_authorize_v1(timestamptz, integer, integer, integer, integer, text)']"));
  assert.ok(sql.includes("'workstation_capture_purged_v1(uuid[])', 'workstation_capture_commit_v1(uuid, uuid, integer)']"), "o commit da captura é só do serviço, depois do upload");
  assert.ok(sql.includes("revoke all on function public.%s from public, anon, authenticated"), "RPCs de dispositivo fora de authenticated");
  assert.ok(sql.includes("'workstation_capture_expired_v1(uuid, integer)', 'workstation_capture_purged_v1(uuid[])'") && sql.includes("to service_role"));
  assert.ok(!/grant\s+(select|insert|update|delete|all)[^;]*\bon\s+(table\s+)?public\.workstation\w*\s+to\s+workstation_device/i.test(sql));
});

test("realtime: só sinalização e controle, com autorização por tópico no banco", () => {
  assert.ok(sql.includes("create policy workstation_rt_read on realtime.messages for select to authenticated, workstation_device"));
  assert.ok(sql.includes("create policy workstation_rt_write on realtime.messages for insert to authenticated, workstation_device"));
  assert.ok(sql.includes("extension = 'broadcast' and public.workstation_realtime_allowed_v1(realtime.topic()"));
  assert.ok(sql.includes("if p_mode <> 'read' then return false; end if;"), "o computador não escreve no tópico de controle");
  assert.ok(sql.includes("perform realtime.send(jsonb_build_object('session', v_id), 'live_request', 'wsdev:'"));
});

test("funções: ICE com credencial TURN temporária; capturas só por função com validação", () => {
  const ice = read("supabase/functions/workstation-live-ice/index.ts");
  assert.ok(ice.includes("HMAC") && ice.includes("SHA-1") && ice.includes("WORKSTATION_TURN_SECRET"));
  assert.ok(!/credential:\s*secret/.test(ice), "o segredo permanente nunca é devolvido");
  assert.ok(ice.includes("workstation_live_ice_context_v1") && ice.includes("workstation_stream_test_context_v1"));
  const capture = read("supabase/functions/workstation-capture/index.ts");
  assert.ok(capture.includes("workstation_capture_authorize_v1") && capture.includes("image[0] !== 0xff") && capture.includes("MAX_BYTES = 700000"));
  assert.ok(capture.includes("upsert: false"));
  const access = read("supabase/functions/workstation-capture-access/index.ts");
  assert.ok(access.includes("createSignedUrls(rows.map((row) => row.path), 60)"));
  assert.ok(access.includes("workstation_capture_access_v1") && access.includes("workstation_captures_delete_v1"));
});

test("auditoria: perder a autorização encerra a transmissão e o computador não burla a cota", () => {
  assert.ok(sql.includes("create or replace function private.ws_live_policy_ok_v1(p_ws uuid)"));
  for (const t of ["ws_live_recheck_stations", "ws_live_recheck_agents", "ws_live_recheck_policies", "ws_live_recheck_screen"]) assert.ok(sql.includes("create trigger " + t), t);
  assert.ok(sql.includes("'permission_lost'") && sql.includes("'policy_changed'"));
  assert.ok(sql.includes("create unique index if not exists workstation_live_sessions_one_open_idx"));
  assert.ok(sql.includes("pg_advisory_xact_lock(hashtextextended(w.organization_id::text, 0))"));
  assert.ok(sql.includes("select max(created_at) into v_last"), "o intervalo usa o relógio do servidor");
  assert.ok(sql.includes("and c.bytes = p_bytes"), "o commit só confirma o tamanho reservado");
  assert.ok(sql.includes("if p_topic <> 'wsdev:' || v_id::text then return false; end if;"));
  const capture = read("supabase/functions/workstation-capture/index.ts");
  assert.ok(capture.includes('admin.rpc("workstation_capture_commit_v1"') && !capture.includes('asDevice.rpc("workstation_capture_commit_v1"'));
  assert.ok(capture.includes("removed.error"), "linhas só saem depois de o Storage confirmar");
});

test("a visão geral lista as estações e usa o tipo de evento realmente gravado", () => {
  const sql = read("supabase/migrations/20261224110000_workstations_overview_stations.sql");
  assert.ok(sql.includes("'device.update_failed'") && !sql.includes("e.event_type = 'update_failed'"));
  assert.ok(sql.includes("'stations'") && sql.includes("'update_requested'"));
  assert.ok(sql.includes("private.ws_can_v1(p_organization_id, 'workstations.view')"));
});

test("mecanismo de captura: padrão automático, validado no banco, entregue ao computador e registrado", () => {
  const capture = read("supabase/migrations/20261231100000_workstations_capture_backend.sql");
  assert.ok(capture.includes("live_capture_backend text not null default 'auto' check (live_capture_backend in ('auto','wgc','dxgi','gdi'))"));
  assert.ok(capture.includes("'capture', p_pol->>'live_capture_backend'"));
  assert.ok(capture.includes("if v_capture not in ('auto','wgc','dxgi','gdi') then raise exception"));
  assert.ok(capture.includes("private.ws_can_v1(p_organization_id, 'workstations.settings.manage')"), "salvar continua exigindo a permissão");
  assert.ok(capture.includes("in (''wgc'',''dxgi'',''gdi'')"), "a sessão guarda só mecanismos conhecidos");
  assert.ok(!/drop (table|column)|delete from|truncate/i.test(capture), "migration não destrutiva");
  const ui = read("src/features/workstations/presentation/ScreenSettings.tsx");
  assert.ok(ui.includes('label="Mecanismo de captura"'));
  assert.ok(read("src/features/workstations/presentation/LiveViewerDialog.tsx").includes('...captureStats(policy?.live_capture_backend, agent)'));
});

test("sessão registra pedido e motivo da reserva e devolve a política para a troca ao vivo", () => {
  const state = read("supabase/migrations/20261231250000_workstations_capture_state.sql");
  assert.ok(state.includes("''capture_requested''") && state.includes("''capture_note''"));
  assert.ok(state.includes("connection - ''capture_note''"), "o motivo antigo não fica depois que a reserva acaba");
  assert.ok(state.includes("''capture'', private.ws_screen_policy_v1(s.organization_id)->>''live_capture_backend''"));
  assert.ok(state.includes("raise exception"), "função diferente da esperada interrompe a migration");
  assert.ok(!/drop (table|column|function)|delete from|truncate|grant |revoke /i.test(state), "não destrutiva e sem mudar permissões");
});
