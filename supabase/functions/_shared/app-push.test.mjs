import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, createVerify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {buildMessage, classifyFcmResponse, deliverBatch, parseServiceAccount, signAssertion, PUSH_CHANNELS} from './app-push.mjs';

const {privateKey, publicKey} = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: {type: 'pkcs8', format: 'pem'},
  publicKeyEncoding: {type: 'spki', format: 'pem'},
});
const accountJson = JSON.stringify({project_id: 'p', client_email: 'a@p.iam.gserviceaccount.com', private_key: privateKey});
const notification = {id: 'n1', category: 'changes', title: 'Parada reagendada', body: 'Rua A', data: {module: 'motorista', org: 'o', shift_id: 's', job_id: 'j', extra: null}, devices: [{installation_id: 'i1', token: 't1'}, {installation_id: 'i2', token: 't2'}]};

test('conta de serviço: exige os campos e só assina para o Google', () => {
  assert.equal(parseServiceAccount(''), null);
  assert.equal(parseServiceAccount('{"project_id":"p"}'), null);
  assert.equal(parseServiceAccount(accountJson.replace('}', ',"token_uri":"https://exemplo.invalid/token"}')), null);
  assert.equal(parseServiceAccount(accountJson).tokenUri, 'https://oauth2.googleapis.com/token');
});

test('asserção OAuth assinada com RS256 e escopo só de mensagens', async () => {
  const jwt = await signAssertion(parseServiceAccount(accountJson), 1000);
  const [header, claims, signature] = jwt.split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature, 'base64url')));
  const body = JSON.parse(Buffer.from(claims, 'base64url'));
  assert.equal(body.scope, 'https://www.googleapis.com/auth/firebase.messaging');
  assert.equal(body.exp - body.iat, 3600);
});

test('mensagem: canal por categoria, dados em texto e deep link', () => {
  const {message} = buildMessage(notification, 't1');
  assert.equal(message.android.notification.channel_id, PUSH_CHANNELS.changes);
  assert.equal(message.android.priority, 'HIGH');
  assert.equal(message.data.job_id, 'j');
  assert.ok(!('extra' in message.data));
  assert.ok(Object.values(message.data).every((value) => typeof value === 'string'));
});

test('respostas do FCM: só desativa token realmente morto; falha temporária repete', () => {
  assert.equal(classifyFcmResponse(200, {name: 'x'}).status, 'sent');
  const error = (code, message = '') => ({error: {details: [{errorCode: code}], message}});
  assert.equal(classifyFcmResponse(404, error('UNREGISTERED')).status, 'invalid_token');
  assert.equal(classifyFcmResponse(403, error('SENDER_ID_MISMATCH')).status, 'invalid_token');
  assert.equal(classifyFcmResponse(400, error('INVALID_ARGUMENT', 'The registration token is not a valid FCM registration token')).status, 'invalid_token');
  assert.equal(classifyFcmResponse(400, error('INVALID_ARGUMENT', 'Invalid TTL')).status, 'error');
  assert.equal(classifyFcmResponse(429, error('QUOTA_EXCEEDED')).status, 'retry');
  assert.equal(classifyFcmResponse(503, {}).status, 'retry');
});

test('lote: um resultado por aparelho; rede caída vira nova tentativa', async () => {
  const results = await deliverBatch([notification], async (body) => {
    if (body.message.token === 't2') throw new Error('rede');
    return {status: 200, body: {name: 'm'}};
  });
  assert.deepEqual(results[0].rows.map((row) => row.status), ['sent', 'retry']);
});

test('função e migration: agendador autenticado, tabelas fechadas e envio só pelo serviço', () => {
  const fn = readFileSync('supabase/functions/app-push-dispatch/index.ts', 'utf8');
  assert.ok(fn.indexOf('app_push_worker_check_v1') < fn.indexOf('app_push_claim_v1'));
  assert.ok(fn.includes('FCM_SERVICE_ACCOUNT_JSON'));
  const sql = readFileSync('supabase/migrations/20261225130000_app_push_notifications.sql', 'utf8');
  for (const table of ['app_push_installations', 'app_push_preferences', 'app_notifications', 'app_notification_deliveries']) {
    assert.ok(sql.includes(`alter table public.${table} enable row level security`));
    assert.ok(sql.includes(`revoke all on table public.${table} from public,anon,authenticated`));
  }
  assert.ok(sql.includes('grant execute on function public.app_push_claim_v1(integer) to service_role'));
  assert.ok(!/\bdrop\s+table\b|\btruncate\b/i.test(sql.replace(/^\s*--.*$/gm, '')), 'migration aditiva');
  // Cada categoria tem o canal Android criado pelo aplicativo.
  const kotlin = readFileSync('apps/motorista/android/app/src/main/kotlin/br/com/unionworld/motorista_union/NotificationChannels.kt', 'utf8');
  for (const id of Object.values(PUSH_CHANNELS)) assert.ok(kotlin.includes(`"${id}"`), id);
});
