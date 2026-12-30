// Publicação assinada (função real, assinatura Ed25519 real) e contratos da atualização pelo CRM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';

const read = path => readFileSync(path, 'utf8');
const base64 = bytes => Buffer.from(bytes).toString('base64');

async function publisher() {
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const stored = [], removed = [], published = [];
  let rpcError = null, uploadError = null, handler;
  globalThis.__releaseClient = () => ({
    storage: { from: () => ({ async upload(name, data, options) { stored.push({ name, options }); return { error: uploadError }; }, async remove(names) { removed.push(...names); return {}; } }) },
    async rpc(name, args) { published.push({ name, args }); return { error: rpcError }; },
  });
  globalThis.__releaseKeys = { keys: [{ id: 'k1', public_key: base64(await crypto.subtle.exportKey('raw', pair.publicKey)) }], revoked: [] };
  globalThis.Deno = { env: { get: () => 'configurado' }, serve: value => { handler = value; } };
  const source = read('supabase/functions/union-pbx-release/index.ts')
    .replace(/^import .*createClient.*;$/m, 'const createClient = globalThis.__releaseClient;')
    .replace(/^import .*PBX_RELEASE_KEYS.*;$/m, 'const PBX_RELEASE_KEYS = globalThis.__releaseKeys;');
  const { code } = await transformWithEsbuild(source, 'release.ts', { loader: 'ts' });
  await import(`data:text/javascript;base64,${base64(code)}#${crypto.randomUUID()}`);
  const pack = new TextEncoder().encode('pacote');
  const send = async ({ sequence = 3, signer = pair.privateKey, tamper = false, content = pack, extra = {} } = {}) => {
    const manifest = JSON.stringify({ product: 'union-pbx', format: 1, key_id: 'k1', sequence, version: '2.1.0', commit: 'abc', notes: [],
      package: { size: pack.length, sha256: Buffer.from(await crypto.subtle.digest('SHA-256', pack)).toString('hex') } });
    const signature = base64(await crypto.subtle.sign('Ed25519', signer, new TextEncoder().encode(manifest)));
    return handler(new Request('https://x.test', { method: 'POST', body: JSON.stringify({ manifest: tamper ? manifest.replace('2.1.0', '9.9.9') : manifest, signature, package_base64: base64(content), ...extra }) }));
  };
  return { send, stored, removed, published, fail: (upload, rpc) => { uploadError = upload; rpcError = rpc; } };
}

test('publicação: só o que foi assinado pela chave confiável, sem sobrescrever pacote', async () => {
  const api = await publisher();
  const ok = await api.send();
  assert.equal(ok.status, 200);
  assert.deepEqual([api.stored[0].name, api.stored[0].options.upsert, api.published[0].name], ['3.tar.gz', false, 'pbx_release_publish']);
  const other = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  assert.equal((await api.send({ signer: other.privateKey })).status, 401);
  assert.equal((await api.send({ tamper: true })).status, 401);
  assert.equal((await api.send({ content: new TextEncoder().encode('outro') })).status, 400);
  assert.equal(api.stored.length, 1, 'nada é guardado quando a conferência falha');
  const check = await api.send({ sequence: 9, extra: { verify_only: true } });
  assert.deepEqual(await check.json(), { verified: true, key_id: 'k1', version: '2.1.0', sequence: 9 });
  assert.equal((await api.send({ signer: other.privateKey, extra: { verify_only: true } })).status, 401);
  assert.deepEqual([api.stored.length, api.published.length], [1, 1], 'somente verificar não grava');
  api.fail(null, { code: '23505' });
  assert.equal((await api.send({ sequence: 2 })).status, 409);
  assert.deepEqual(api.removed, ['2.tar.gz']);
  api.fail({ message: 'existe' }, null);
  assert.equal((await api.send()).status, 409);
});

test('a chave pública da publicação é a mesma que a VPS instala; a privada não está no repositório', () => {
  const vps = JSON.parse(read('scripts/union-pbx-agent/release-keys.json'));
  const source = read('supabase/functions/_shared/pbx-release-keys.ts');
  const shared = JSON.parse(source.slice(source.indexOf('= {') + 2).trim().replace(/;$/, ''));
  assert.deepEqual(shared, vps);
  assert.doesNotMatch(JSON.stringify(vps) + source, /PRIVATE KEY/);
});

test('a ponte só entrega atualização a quem tem atualizador e não aceita comando do CRM', () => {
  const bridge = read('supabase/functions/union-pbx-provisioner/index.ts');
  assert.ok(bridge.includes('if (body.updater === true)') && bridge.includes('"pbx_vps_report_update"'));
  const provisioner = read('scripts/union-pbx-agent/provisioner.py');
  assert.ok(provisioner.includes('["systemctl", "start", "--no-block", UPDATER_UNIT]'));
  const migration = read('supabase/migrations/20261231240000_pbx_signed_releases.sql');
  assert.doesNotMatch(migration, /command|script_path/i);
  assert.ok(migration.includes("auto_update boolean not null default false"));
});

test('estados apresentados: disponível, em andamento, divergente e cancelamento só antes de instalar', async () => {
  const { code } = await transformWithEsbuild(read('src/features/telephony/domain/pbx-releases.ts'), 'r.ts', { loader: 'ts' });
  const rules = await import(`data:text/javascript;base64,${base64(code)}`);
  assert.equal(rules.hostUpdateState('2.0.1', [], '2.1.0', null).label, 'Atualização disponível');
  assert.equal(rules.hostUpdateState('2.10.0', [], '2.9.9', null).label, 'Atualizado');
  assert.equal(rules.hostUpdateState('2.0.1', ['agent.py'], '2.0.1', null).tone, 'danger');
  assert.equal(rules.hostUpdateState('2.0.1', [], '2.1.0', { state: 'waiting_window' }).label, 'Aguardando janela sem chamadas');
  assert.equal(rules.hostUpdateState(null, [], null, null).label, 'Versão não informada');
  assert.equal(rules.canCancelUpdate('verifying'), true);
  assert.equal(rules.canCancelUpdate('installing'), false);
  const migration = read('supabase/migrations/20261231240000_pbx_signed_releases.sql');
  for (const state of Object.keys(rules.UPDATE_LABEL)) assert.ok(migration.includes(`'${state}'`), state);
});
