import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {applyPolicy, buildLatest, changesFromChangelog, HISTORY_LIMIT, releaseBody} from '../app-release/build-latest-json.mjs';

const repo = 'dono/repositorio';
const tag = 'union-motorista-app';
const sha = 'a'.repeat(64);
const base = {repo, tag, sha256: sha, size: 1000, publishedAt: '2026-12-22T12:00:00Z', changes: ['Novidade']};

const legacy = {
  version: '1.1.0',
  build: 8,
  url: `https://github.com/${repo}/releases/download/${tag}/UnionMotorista.apk`,
  sha256: 'b'.repeat(64),
  notes: 'Versão 1.1.0 (build 8)',
};

test('CHANGELOG: lê os itens da seção da versão e ignora as outras', () => {
  const md = '# Novidades\n\n## 1.2.0\n\n- Primeiro\n- Segundo\n\n## 1.1.0\n\n- Antigo\n';
  assert.deepEqual(changesFromChangelog(md, '1.2.0'), ['Primeiro', 'Segundo']);
  assert.deepEqual(changesFromChangelog(md, '1.1.0'), ['Antigo']);
  assert.deepEqual(changesFromChangelog(md, '1.2'), []);
  assert.deepEqual(changesFromChangelog(md, '9.9.9'), []);
});

test('o CHANGELOG versionado tem a seção da versão do pubspec', () => {
  const version = /^version:\s*([0-9.]+)/m.exec(readFileSync('apps/motorista/pubspec.yaml', 'utf8'))[1];
  assert.ok(changesFromChangelog(readFileSync('apps/motorista/CHANGELOG.md', 'utf8'), version).length > 0, `CHANGELOG sem a seção ${version}`);
});

test('primeira publicação v2 mantém os campos que clientes antigos leem', () => {
  const m = buildLatest({...base, version: '1.2.0', build: 9, previous: null});
  assert.equal(m.schema, 2);
  assert.equal(m.package, 'br.com.unionworld.app');
  assert.equal(m.version, '1.2.0');
  assert.equal(m.build, 9);
  assert.equal(m.sha256, sha);
  assert.ok(m.url.endsWith('/UnionMotorista.apk'), 'endereço estável preservado');
  assert.equal(typeof m.notes, 'string');
  assert.equal(m.history[0].url.endsWith('/UnionMotorista-1.2.0-b9.apk'), true);
});

test('converte o latest.json antigo para o histórico, com link imutável da versão', () => {
  const m = buildLatest({...base, version: '1.2.0', build: 9, previous: legacy});
  assert.deepEqual(m.history.map((h) => h.build), [9, 8]);
  const old = m.history[1];
  assert.ok(old.url.endsWith('/UnionMotorista-1.1.0-b8.apk'));
  assert.equal(old.sha256, 'b'.repeat(64));
  assert.deepEqual(old.changes, ['Versão 1.1.0 (build 8)']);
});

test('histórico acumula, não repete build, fica ordenado e limitado', () => {
  let previous = legacy;
  for (let build = 9; build < 9 + HISTORY_LIMIT + 5; build++) {
    previous = buildLatest({...base, version: `1.2.${build}`, build, previous});
  }
  assert.equal(previous.history.length, HISTORY_LIMIT);
  assert.ok(previous.history.every((h, i, a) => i === 0 || a[i - 1].build > h.build));
  assert.equal(previous.history[0].build, previous.build);
});

test('recusa build que não aumenta (o Android recusaria a atualização)', () => {
  assert.throws(() => buildLatest({...base, version: '1.2.0', build: 8, previous: legacy}), /não é maior/);
  assert.throws(() => buildLatest({...base, version: '1.2.0', build: 9, sha256: 'xyz', previous: legacy}), /sha256/);
});

test('sem CHANGELOG usa texto padrão com versão e build', () => {
  const m = buildLatest({...base, changes: [], version: '1.3.0', build: 20, previous: null});
  assert.deepEqual(m.changes, ['Versão 1.3.0 (build 20)']);
});

test('política: obrigatória só vale para a versão nova; piso de versões nunca diminui sozinho', () => {
  const first = buildLatest({...base, version: '1.2.0', build: 9, previous: legacy, policy: {mandatory: true, min_supported_build: 8, reason: 'Segurança'}});
  assert.equal(first.mandatory, true);
  assert.equal(first.min_supported_build, 8);
  assert.equal(first.reason, 'Segurança');
  const next = buildLatest({...base, version: '1.2.1', build: 10, previous: first, policy: {}});
  assert.equal(next.mandatory, false, 'a próxima versão não é obrigatória por herança');
  assert.equal(next.min_supported_build, 8, 'o piso é mantido');
});

test('política remota altera só os campos de política', () => {
  const m = buildLatest({...base, version: '1.2.0', build: 9, previous: legacy});
  const forced = applyPolicy(m, {mandatory: true, minSupportedBuild: '', reason: 'Incompatibilidade crítica'});
  assert.equal(forced.mandatory, true);
  assert.equal(forced.reason, 'Incompatibilidade crítica');
  assert.equal(forced.sha256, m.sha256);
  assert.deepEqual(forced.history, m.history);
  const floor = applyPolicy(m, {mandatory: false, minSupportedBuild: '9', reason: 'x'});
  assert.equal(floor.min_supported_build, 9);
  assert.throws(() => applyPolicy(m, {mandatory: false, minSupportedBuild: '99'}), /maior/);
  const cleared = applyPolicy(forced, {mandatory: false, minSupportedBuild: '0', reason: ''});
  assert.equal(cleared.reason, '');
});

test('texto da release traz as novidades para o CRM', () => {
  const body = releaseBody({version: '1.2.0', build: 9, changes: ['Um', 'Dois']});
  assert.match(body, /## Versão 1\.2\.0 \(build 9\)/);
  assert.match(body, /- Um\n- Dois/);
});

test('troca de identificador: versões do pacote antigo saem do histórico e do piso suportado', () => {
  const old = {...legacy, package: 'br.com.unionworld.motorista_union', build: 32, version: '1.6.0', min_supported_build: 26};
  const m = buildLatest({...base, version: '1.7.0', build: 40, previous: old});
  assert.equal(m.package, 'br.com.unionworld.app');
  assert.deepEqual(m.history.map((h) => h.build), [40]);
  assert.equal(m.min_supported_build, 0);
  // O build continua sempre crescente, mesmo na troca.
  assert.throws(() => buildLatest({...base, version: '1.7.0', build: 32, previous: old}));
});
