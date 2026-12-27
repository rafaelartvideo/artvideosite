import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(path, "utf8");
const stripComments = (source) => source.replace(/^\s*\/\/.*$/gm, "");
const fn = stripComments(read("supabase/functions/queue-whatsapp-notify/index.ts"));
const bridge = stripComments(read("supabase/functions/_shared/union-wuzapi-bridge.ts"));
// Canal, reserva do Id e envio ficam no módulo compartilhado com a validação do WhatsApp do cliente.
const delivery = stripComments(read("supabase/functions/_shared/system-notification.ts"));
const webhook = read("supabase/functions/union-whatsapp-webhook/index.ts");
const migration = read("supabase/migrations/20261222150000_queue_whatsapp_notifications.sql").replace(/^\s*--.*$/gm, "");
const config = read("supabase/config.toml");

test("a notificação de senha nunca toca em conversa, mensagem, protocolo, repasse ou fila", () => {
  for (const forbidden of [
    "union_whatsapp_conversations",
    "union_whatsapp_messages",
    "union_whatsapp_protocols",
    "union_whatsapp_handoffs",
    "union_whatsapp_protocol_counters",
    "union_whatsapp_send_attempts",
    "union_whatsapp_departments",
    "union_whatsapp_queue_settings",
    "union_whatsapp_conversation_participants",
  ]) {
    assert.equal(fn.includes(forbidden), false, `${forbidden} não pode aparecer na função de notificação`);
    assert.equal(delivery.includes(forbidden), false, `${forbidden} não pode aparecer no envio compartilhado`);
    assert.equal(bridge.includes(forbidden), false, `${forbidden} não pode aparecer no cliente da ponte`);
  }
  // Só o cadastro de contatos (leitura do nome) e a própria tabela de notificações.
  const tables = [...(fn + delivery).matchAll(/\.from\("([a-z_]+)"\)|\.from\((?:TABLE|SYSTEM_NOTIFICATIONS_TABLE)\)/g)].map((match) => match[1] ?? "TABLE");
  assert.deepEqual([...new Set(tables)].sort(), ["TABLE", "queue_integration_settings", "union_whatsapp_contacts", "whatsapp_channel_connections"].sort());
  assert.match(fn, /const TABLE = "union_whatsapp_system_notifications"/);
  assert.match(delivery, /SYSTEM_NOTIFICATIONS_TABLE = "union_whatsapp_system_notifications"/);
});

test("autenticação servidor a servidor: HMAC antes de qualquer consulta, sem JWT e sem segredo no corpo", () => {
  assert.match(config, /\[functions\.queue-whatsapp-notify\]\s+verify_jwt = false/);
  const authAt = fn.indexOf("verifyEnvelope(");
  assert.ok(authAt > 0);
  assert.ok(authAt < fn.indexOf("createClient("), "o envelope é validado antes de criar o cliente de banco");
  assert.ok(authAt < fn.indexOf('.from("queue_integration_settings")'));
  assert.match(fn, /QUEUE_NOTIFY_SHARED_SECRET/);
  assert.equal(/console\.(log|error)\([^)]*(phone|jid|text|secret|tracking)/i.test(fn), false, "nada sensível em log");
});

test("isolamento multiempresa: integração ativa e canal de Atendimentos da própria empresa", () => {
  assert.match(fn, /from\("queue_integration_settings"\)[\s\S]*eq\("organization_id", input\.organizationId\)/);
  assert.match(fn, /settings\?\.enabled/);
  assert.ok(fn.includes("findServiceChannel(admin, input.organizationId)"));
  const channelQuery = delivery.slice(delivery.indexOf('.from("whatsapp_channel_connections")'), delivery.indexOf("const channel = channels?.[0]"));
  for (const filter of ['eq("organization_id", organizationId)', 'eq("provider", "wuzapi")', 'eq("purpose", "service")', 'eq("state", "connected")', 'eq("webhook_ready", true)']) {
    assert.ok(channelQuery.includes(filter), `canal precisa filtrar ${filter}`);
  }
});

test("sem duplicidade: Id reservado e chave de idempotência antes do envio, e envio duvidoso nunca é repetido", () => {
  const reserve = delivery.indexOf("providerIdFromClientId(clientMessageId)");
  const send = delivery.indexOf("bridgeSendText(channel");
  assert.ok(reserve > 0 && send > reserve, "o Id é reservado antes de falar com a ponte");
  assert.ok(delivery.indexOf('onConflict: "organization_id,source,idempotency_key"') > 0);
  assert.ok(fn.indexOf("previousId: previous?.id ?? null") > 0);
  assert.match(fn, /previous\?\.status === "sent"[\s\S]*duplicate: true/);
  assert.match(fn, /previous\.status !== "failed"[\s\S]*pending_confirmation/);
  assert.match(delivery, /nothingSent \? "failed" : "unknown"/);
  assert.match(migration, /create unique index[^;]+\(organization_id, source, idempotency_key\)/);
  assert.match(migration, /create unique index[^;]+\(channel_id, provider_message_id\)/);
});

test("reaproveita a ponte WuzAPI existente com o mesmo envelope e a mesma verificação de número", () => {
  assert.match(bridge, /UNION_WUZAPI_BRIDGE_URL/);
  assert.match(bridge, /UNION_WUZAPI_BRIDGE_SECRET/);
  assert.match(bridge, /X-Union-Signature/);
  assert.match(bridge, /action: "number_check"/);
  assert.match(bridge, /action: "send_text"/);
  assert.equal(/fetch\([^)]*wuzapi/i.test(bridge), false, "nenhum segundo motor: sempre pela ponte");
});

test("webhook ignora o eco da notificação antes de criar contato, conversa, mensagem ou protocolo", () => {
  const guard = webhook.indexOf('ignored:"system_notification"');
  assert.ok(guard > 0);
  assert.match(webhook, /isFromMe && \/\^\[A-Za-z0-9_-\]\{4,180\}\$\/\.test\(providerMessageId\)/);
  assert.match(webhook, /from\("union_whatsapp_system_notifications"\)[\s\S]*eq\("organization_id",channel\.organization_id\)[\s\S]*eq\("channel_id",channelId\)/);
  for (const write of [
    'from("union_whatsapp_conversations")\n        .upsert',
    'from("union_whatsapp_messages")\n      .upsert',
    'from("union_whatsapp_contacts")\n            .upsert',
  ]) {
    const at = webhook.indexOf(write);
    assert.ok(at === -1 || at > guard, `${write.split("\n")[0]} só acontece depois do filtro de notificações`);
  }
  const firstConversationWrite = webhook.search(/from\("union_whatsapp_conversations"\)\s*\.upsert/);
  assert.ok(firstConversationWrite > guard);
  const firstMessageWrite = webhook.search(/from\("union_whatsapp_messages"\)\s*\.upsert/);
  assert.ok(firstMessageWrite > guard);
});

test("a resposta do cliente continua no fluxo normal: o webhook só filtra mensagens enviadas pelo próprio número", () => {
  const guardBlock = webhook.slice(webhook.indexOf("// Notificações automáticas"), webhook.indexOf('ignored:"system_notification"'));
  assert.match(guardBlock, /if \(isFromMe &&/);
  // A reabertura de atendimento finalizado continua restrita a mensagens recebidas.
  assert.match(webhook, /if\(!isFromMe && \(thread\.status==="finished" \|\| thread\.status==="abandoned"\)\)/);
});

test("tabela de notificações: isolada por empresa, sem acesso do navegador e sem vínculo com atendimento", () => {
  assert.match(migration, /organization_id uuid not null references public\.organizations\(id\) on delete cascade/);
  assert.match(migration, /alter table public\.union_whatsapp_system_notifications enable row level security/);
  assert.match(migration, /revoke all on table public\.union_whatsapp_system_notifications from public, anon, authenticated/);
  assert.match(migration, /grant select, insert, update on table public\.union_whatsapp_system_notifications to service_role/);
  assert.equal(/create policy/i.test(migration), false);
  assert.equal(/drop |delete from|truncate/i.test(migration.replace(/on delete cascade/gi, "")), false, "migration não destrutiva");
  for (const forbidden of ["conversation_id", "protocol_id", "union_whatsapp_conversations", "union_whatsapp_protocols"]) {
    assert.equal(migration.includes(forbidden), false, `${forbidden} não pode ser referenciado`);
  }
});
