import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';
import { inspectPbxWav } from '../../../../supabase/functions/_shared/pbx-wav.mjs';

const read = path => readFileSync(path, 'utf8');
const source = read('src/features/telephony/domain/pbx-audio-catalog.ts');
const { code } = await transformWithEsbuild(source, 'pbx-audio-catalog.ts', { loader: 'ts' });
const rules = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const migration = read('supabase/migrations/20261231210000_pbx_audio_catalog.sql');
const upload = read('supabase/functions/union-pbx-audio-catalog/index.ts');
const agentEdge = read('supabase/functions/union-pbx-agent/index.ts');
const queuePreview = read('supabase/functions/union-pbx-queue-preview/index.ts');

const audio = (patch = {}) => ({
  id: '1', name: 'Saudação', description: null, category: 'boas_vindas', availability: 'union', active: true,
  companies: [], owner_organization_id: null, origin: 'union', voice: null, sha256: 'a'.repeat(64), duration_seconds: 3, ...patch,
});

test('categorias e funções do CRM são as mesmas que o banco aceita', () => {
  const roles = migration.slice(migration.indexOf('create function private.pbx_catalog_role_accepts'), migration.indexOf('create function private.pbx_audio_catalog_ready'));
  for (const [role, categories] of Object.entries(rules.ROLE_CATEGORIES)) {
    const line = roles.split('\n').find(item => item.includes(`when '${role}'`));
    assert.ok(line, role);
    assert.deepEqual([...line.matchAll(/'([a-z_]+)'/g)].map(match => match[1]).slice(1), [...categories], role);
  }
  for (const [category] of rules.AUDIO_CATEGORIES) assert.ok(migration.includes(`'${category}'`), category);
});

test('opções por função mantêm a escolha atual mesmo depois de retirada a disponibilidade', () => {
  const audios = [audio(), audio({ id: '2', name: 'Música', category: 'musica_espera', origin: 'exclusive' })];
  assert.deepEqual(rules.roleOptions(audios, 'welcome'), [{ value: '1', label: 'Saudação · Union' }]);
  assert.deepEqual(rules.roleOptions(audios, 'music'), [{ value: '2', label: 'Música · Exclusivo' }]);
  const kept = rules.roleOptions([], 'welcome', { role: 'welcome', audio_id: '9', name: 'Antiga', sha256: 'b'.repeat(64), revoked: true });
  assert.deepEqual(kept, [{ value: '9', label: 'Antiga · em transição' }]);
});

test('filtros por texto, categoria, disponibilidade, empresa e situação', () => {
  const list = [
    audio({ id: '1', availability: 'all' }),
    audio({ id: '2', name: 'Espera', availability: 'selected', companies: ['org-a'] }),
    audio({ id: '3', name: 'Próprio', availability: 'selected', companies: ['org-b'], owner_organization_id: 'org-b' }),
    audio({ id: '4', name: 'Interno', active: false }),
  ];
  const ids = filters => rules.filterCatalog(list, { ...rules.EMPTY_FILTERS, ...filters }).map(item => item.id);
  assert.deepEqual(ids({ search: 'saudacao' }), ['1']);
  assert.deepEqual(ids({ company: 'org-a' }), ['1', '2']);
  assert.deepEqual(ids({ company: 'org-b' }), ['1', '3']);
  assert.deepEqual(ids({ status: 'inactive' }), ['4']);
  assert.deepEqual(ids({ availability: 'union' }), ['4']);
  assert.equal(rules.audienceLabel(list[1], [{ id: 'org-a', name: 'Empresa A' }]), 'Empresa A');
});

test('versão instalada é comparada com a oficial por checksum e divergência', () => {
  const official = { version: '2.0.0', digest: 'd' };
  assert.equal(rules.releaseState(official, null).tone, 'waiting');
  assert.equal(rules.releaseState(official, { version: '2.0.0', digest: 'd', drift: [] }).tone, 'success');
  assert.equal(rules.releaseState(official, { version: '2.0.0', digest: 'outro', drift: [] }).label, 'Desatualizada');
  assert.equal(rules.releaseState(official, { version: '2.0.0', digest: 'd', drift: ['agent.py'] }).tone, 'danger');
});

function wav({ seconds = 1, rate = 8000, channels = 1, level = 1000 } = {}) {
  const data = Math.round(seconds * rate) * channels * 2;
  const raw = Buffer.alloc(44 + data);
  raw.write('RIFF', 0); raw.writeUInt32LE(36 + data, 4); raw.write('WAVE', 8); raw.write('fmt ', 12);
  raw.writeUInt32LE(16, 16); raw.writeUInt16LE(1, 20); raw.writeUInt16LE(channels, 22); raw.writeUInt32LE(rate, 24);
  raw.writeUInt32LE(rate * channels * 2, 28); raw.writeUInt16LE(channels * 2, 32); raw.writeUInt16LE(16, 34);
  raw.write('data', 36); raw.writeUInt32LE(data, 40);
  for (let offset = 44; offset < raw.length; offset += 2) raw.writeInt16LE(level, offset);
  return new Uint8Array(raw);
}

test('servidor valida formato, duração, integridade e silêncio antes de publicar', () => {
  assert.equal(inspectPbxWav(wav({ seconds: 2 })).durationSeconds, 2);
  assert.equal(inspectPbxWav(wav({ seconds: 120 }), 180).durationSeconds, 120);
  assert.throws(() => inspectPbxWav(wav({ seconds: 61 }), 60), /no máximo 60/);
  assert.throws(() => inspectPbxWav(wav({ rate: 44100 })), /8 kHz/);
  assert.throws(() => inspectPbxWav(wav({ channels: 2 })), /mono/);
  assert.throws(() => inspectPbxWav(wav({ level: 0 })), /silêncio/);
  assert.throws(() => inspectPbxWav(wav().slice(0, -8)), /íntegro/);
});

test('publicação: autorização do banco antes de gravar e versão só pelo serviço', () => {
  const authorize = upload.indexOf('pbx_catalog_authorize_upload');
  assert.ok(authorize > 0 && authorize < upload.indexOf('storage.upload'));
  assert.ok(upload.indexOf('inspectPbxWav(raw') < upload.indexOf('storage.upload'));
  // O objeto tem o nome do hash dos próprios bytes: regravar só repete o mesmo conteúdo.
  assert.ok(upload.includes('crypto.subtle.digest("SHA-256", raw') && upload.includes('storage.upload(sha + ".wav", raw,'));
  assert.ok(upload.indexOf('pbx_catalog_orphan_objects') > upload.indexOf('pbx_catalog_register_version'));
  assert.match(migration, /grant execute on function public\.pbx_catalog_register_version\([^)]*\) to service_role;/);
  assert.match(migration, /revoke all on function public\.pbx_catalog_admin[\s\S]*?from public, anon, authenticated, service_role;/);
});

test('banco: tabelas fechadas, funções com search_path fixo, bucket privado e nada ativado sozinho', () => {
  for (const table of ['pbx_catalog_audio', 'pbx_catalog_audio_versions', 'pbx_catalog_audio_companies', 'pbx_catalog_company_settings',
    'pbx_catalog_audio_audit', 'pbx_audio_selections', 'pbx_preview_publications', 'pbx_release_history']) {
    assert.ok(migration.includes(`alter table public.${table} enable row level security`), table);
  }
  for (const body of migration.split(/^create function /m).slice(1)) {
    if (/security definer/i.test(body)) assert.match(body, /set search_path = ''/, body.slice(0, 60));
  }
  assert.match(migration, /values \('pbx-audio-catalog', 'pbx-audio-catalog', false,/);
  assert.doesNotMatch(migration, /insert into public\.pbx_audio_selections \([^)]*\)\s*select/);
  // O gatilho "before truncate" protege a auditoria; o proibido é o comando TRUNCATE.
  assert.doesNotMatch(migration, /\bdrop (table|column|schema|policy|function)\b|^\s*truncate\b|delete from public\.pbx_(agents|queues|call_flows|audio_prompts)\b/im);
  assert.match(migration, /private\.pbx_has_permission\(p_org, 'pbx\.manage'\)/);
});

test('agente: áudios e prévias só depois da assinatura; agente antigo não recebe fila com catálogo', () => {
  assert.ok(agentEdge.indexOf('attachCatalogAudio(admin') > agentEdge.indexOf('"Ed25519"'));
  assert.ok(agentEdge.includes('features.includes("audio-catalog-v1")'));
  const delivery = read('supabase/functions/_shared/pbx-catalog-delivery.ts');
  assert.ok(delivery.includes('if (!supported) return jobs.filter'));
  assert.ok(delivery.includes('.eq("organization_id", org)'));
});

test('avisos padrão: fila só é reaplicada depois que a central tem o aviso vigente', () => {
  const delivery = read('supabase/functions/_shared/pbx-catalog-delivery.ts');
  assert.ok(delivery.includes('reported[key]?.origin === "catalog" && reported[key]?.sha === version.sha256'));
  assert.ok(delivery.includes('const publish = !isPlatform ? [] :'));
  assert.ok(agentEdge.includes('body.features.includes("audio-defaults-v1")'));
  assert.ok(agentEdge.includes('job.enabled===false||(job.reception as {enabled?:boolean}|undefined)?.enabled!==true'));
  // Publicação no meio do ciclo: os padrões são conferidos depois de ler as filas.
  assert.ok(agentEdge.indexOf('queueJobs=await attachQueueReception(') < agentEdge.indexOf('audioDefaults=await syncDefaults('));
  const agent = read('scripts/union-pbx-agent/agent.py');
  assert.ok(agent.indexOf('catalog.apply_defaults(') < agent.indexOf('apply_managed_queue_job(queue,'));
});

test('ponte dos avisos padrão: envia só o que mudou, pede a importação uma vez e segura a fila', async () => {
  const source = read('supabase/functions/_shared/pbx-catalog-delivery.ts');
  const { code } = await transformWithEsbuild(source, 'delivery.ts', { loader: 'ts' });
  const { syncDefaults } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  const sha = 'a'.repeat(64);
  const admin = (rows, error = null) => ({
    from(table) {
      const data = table === 'pbx_audio_org_defaults' ? rows : [{ id: 'v1', sha256: sha, size_bytes: 64044, duration_seconds: 4 }];
      const query = { select: () => query, eq: () => query, in: () => query, then: resolve => resolve({ data, error }) };
      return query;
    },
    storage: { from: () => ({ createSignedUrl: async path => ({ data: { signedUrl: 'https://x.test/' + path } }) }) },
  });
  const row = { role: 'busy', voice: 'feminino', version_id: 'v1' };
  const local = { busy_feminino: { sha, origin: 'local' }, timeout_feminino: { sha, origin: 'local' } };

  let result = await syncDefaults(admin([]), 'org', true, local);
  assert.deepEqual(result, { send: {}, publish: ['busy_feminino', 'timeout_feminino'], stale: false });
  assert.deepEqual((await syncDefaults(admin([]), 'org', false, local)).publish, [], 'só a central da Union importa');

  result = await syncDefaults(admin([row]), 'org', true, local);
  assert.equal(result.stale, true);
  assert.equal(result.send.busy_feminino.sha256, sha);
  assert.deepEqual(result.publish, ['timeout_feminino']);

  result = await syncDefaults(admin([row]), 'org', true, { busy_feminino: { sha, origin: 'catalog' } });
  assert.deepEqual(result, { send: {}, publish: [], stale: false });

  assert.equal((await syncDefaults(admin([], { code: 'x' }), 'org', true, {})).stale, true);
  assert.equal((await syncDefaults(admin([]), 'org', true, undefined)).stale, true);
  assert.equal((await syncDefaults(admin([]), 'org', true, {})).stale, false, 'empresa sem avisos não é segurada');
});

test('aviso padrão conta como uso: aparece na lista e impede a exclusão', () => {
  const unused = { usage: [], defaults: [] };
  const standard = { usage: [{ organization_id: 'a' }], defaults: [{ organization_id: 'a' }, { organization_id: 'b' }] };
  assert.equal(rules.isInUse(unused), false);
  assert.equal(rules.isInUse({ usage: [] }), false);
  assert.equal(rules.isInUse(standard), true);
  assert.equal(rules.usingCompanies(standard), 2);
});

test('prévia: barreira contra repetição e nenhum identificador de empresa fixo no CRM', () => {
  assert.ok(queuePreview.includes('.lt("signed_time",signedTime)'));
  assert.ok(queuePreview.indexOf('.lt("signed_time",signedTime)') < queuePreview.indexOf('from("pbx-queue-previews").upload('));
  // Aviso padrão: só a central da Union, depois da assinatura; a importação é única no banco.
  assert.ok(queuePreview.indexOf('crypto.subtle.verify("Ed25519"') < queuePreview.indexOf('if(defaultRole){'));
  assert.ok(queuePreview.includes('if(notice==="standard"||defaultRole){'));
  assert.ok(queuePreview.includes('rpc("pbx_catalog_import_default"'));
  const preview = read('src/features/telephony/presentation/PbxPeriodicPreview.tsx');
  assert.ok(preview.includes("from('pbx_preview_publications')"));
  assert.doesNotMatch(preview, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
});

test('catálogo e infraestrutura só aparecem para a administração da Union; players padrão', () => {
  const page = read('src/features/integrations/presentation/PlatformIntegrationsPage.tsx');
  assert.ok(page.includes('selected === "pbx" && canAdministerPbx && <AdminButton variant="secondary" onClick={() => setCatalogOpen(true)}>'));
  assert.ok(page.includes('{catalogOpen && canAdministerPbx && <PbxAudioCatalogDialog'));
  assert.ok(read('src/features/telephony/presentation/PbxCatalogPlayer.tsx').includes('AdminRecordingPlayer'));
  const reception = read('src/features/telephony/presentation/UnionPbxReceptionSettings.tsx');
  assert.ok(reception.indexOf('await audio.save(queueId)') < reception.indexOf('pbx_save_queue_reception_v2'));
  // As vozes padrão continuam com os próprios players.
  assert.ok(reception.includes('<PbxStandardVoicePreview'));
});

test('armazenamento: ilimitado não gera percentual e o limite digitado é validado', () => {
  assert.deepEqual(rules.storageUsage(500, null), { percent: null, available: null, full: false });
  assert.deepEqual(rules.storageUsage(50, 200), { percent: 25, available: 150, full: false });
  assert.deepEqual(rules.storageUsage(300, 200), { percent: 100, available: 0, full: true });
  assert.equal(rules.limitFromInput({ unlimited: true, value: 'x', unit: 'MB' }), null);
  assert.equal(rules.limitFromInput({ unlimited: false, value: '1,5', unit: 'GB' }), 1.5 * 1024 ** 3);
  for (const value of ['', ' ', '-1', 'abc', '2000']) assert.equal(rules.limitFromInput({ unlimited: false, value, unit: 'GB' }), undefined, value);
  assert.deepEqual(rules.limitToInput(2 * 1024 ** 3), { unlimited: false, value: '2', unit: 'GB' });
  assert.deepEqual(rules.limitToInput(null), { unlimited: true, value: '', unit: 'MB' });
  assert.equal(rules.formatStorage(1536 * 1024), '1,5 MB');
});

test('o limite da empresa é conferido antes de gravar o arquivo e de novo no registro, sob trava', () => {
  const quota = read('supabase/migrations/20261231220000_pbx_own_audio_management.sql');
  assert.ok(upload.indexOf('pbx_catalog_quota_allows') > 0 && upload.indexOf('pbx_catalog_quota_allows') < upload.indexOf('storage.upload('));
  assert.match(quota, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\('pbx-catalog-quota:'/);
  assert.match(quota, /grant execute on function public\.pbx_catalog_quota_allows\(uuid, uuid, text, integer\) to service_role;/);
});
