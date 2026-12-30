import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';

const path = 'src/features/telephony/domain/central-status.ts';
const { code } = await transformWithEsbuild(readFileSync(path, 'utf8'), path, { loader: 'ts' });
const m = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const ORG = '11111111-1111-4111-8111-111111111111';

test('estados e etapas usam exatamente o vocabulário pedido ao administrador', () => {
  assert.deepEqual(Object.values(m.CENTRAL_STATUS_LABEL), ['Não ativada', 'Aguardando provisionamento', 'Provisionando', 'Ativa', 'Desconectada', 'Falha na configuração', 'Suspensa']);
  assert.deepEqual(['prepare', 'profile', 'secure_channel', 'services', 'validate', 'activated'].map(k => m.STEP_LABEL[k]),
    ['Preparando central', 'Criando perfil exclusivo', 'Configurando comunicação segura', 'Iniciando serviços', 'Validando conexão', 'Central ativada']);
});

test('normalizeProgress descarta dado inesperado e ordena as etapas reais pela posição', () => {
  assert.equal(m.normalizeProgress(null), null);
  assert.equal(m.normalizeProgress({ organization_id: ORG, status: 'inventado' }), null);
  const progress = m.normalizeProgress({
    organization_id: ORG, status: 'provisioning', source: 'provisioned', module_enabled: true,
    job: { id: 'j', kind: 'provision', status: 'running', attempt: 1, max_attempts: 3, steps: [
      { key: 'profile', position: 2, status: 'running' }, { key: 'prepare', position: 1, status: 'done' },
      { key: 'x', position: 3, status: 'invalido' }] },
  });
  assert.deepEqual(progress.job.steps.map(s => s.key), ['prepare', 'profile']);
  assert.equal(progress.is_platform, false);
  assert.deepEqual(m.centralVisualSteps(progress).map(s => s.label), ['Preparando central', 'Criando perfil exclusivo']);
  const withBadJob = m.normalizeProgress({ organization_id: ORG, status: 'active', job: { id: 'j', kind: 'rm -rf', status: 'running' } });
  assert.equal(withBadJob.job, null);
});

test('consulta adaptativa: para quando não há operação e desacelera com a aba oculta', () => {
  assert.equal(m.nextProgressDelayMs(0, false), null);
  assert.equal(m.nextProgressDelayMs(0, true), 2000);
  assert.equal(m.nextProgressDelayMs(30, true), 4000);
  assert.equal(m.nextProgressDelayMs(100, true), 8000);
  assert.equal(m.nextProgressDelayMs(0, true, true), 15000);
});

test('ações por estado respeitam central da plataforma, adotada e operação em andamento', () => {
  const kinds = (...args) => m.availableActions(...args).map(a => a.kind);
  assert.deepEqual(kinds('not_activated', null, false), ['provision']);
  assert.deepEqual(kinds('failed', null, false), ['provision']);
  assert.deepEqual(kinds('provisioning', 'provisioned', false), []);
  assert.deepEqual(kinds('active', 'provisioned', true), []);
  assert.deepEqual(kinds('suspended', 'provisioned', false), ['resume']);
  assert.deepEqual(kinds('active', 'adopted', false), ['validate', 'restart', 'suspend', 'update_agent']);
  assert.ok(kinds('active', 'provisioned', false).includes('revoke') && kinds('active', 'provisioned', false).includes('rotate_key'));
  assert.deepEqual(kinds('active', 'adopted', false, true), ['validate']);
  for (const action of m.availableActions('active', 'provisioned', false)) {
    if (action.danger) assert.ok(action.confirm, `${action.kind} destrutiva exige confirmação`);
  }
});

test('métricas, diagnóstico e estado da VPS não inventam valores', () => {
  assert.equal(m.formatPercent(undefined, 10), '—');
  assert.equal(m.formatPercent(5, 10), '50%');
  assert.deepEqual(m.hostSummary(null), { cpu: '—', memory: '—', disk: '—', calls: '—' });
  const host = { id: 'h', name: 'VPS 1', enabled: true, revoked: false, enrolled: true, online: false, metrics: { cpu_percent: 90, mem_used_mb: 95, mem_total_mb: 100 }, centrals_failed: 0 };
  const found = m.infraDiagnostics([host], [{ organization_id: ORG, organization_name: 'Empresa A', status: 'failed', error: 'Falha' }]);
  assert.ok(found.some(d => d.level === 'danger' && d.text.includes('sem comunicação')));
  assert.ok(found.some(d => d.text.includes('CPU')) && found.some(d => d.text.includes('memória')));
  assert.ok(found.some(d => d.text.startsWith('Empresa A')));
  assert.equal(m.hostState({ ...host, revoked: true }).label, 'Revogada');
  assert.equal(m.hostState({ ...host, enrolled: false }).label, 'Aguardando instalação');
  assert.equal(m.hostState({ ...host, online: true }).label, 'Conectada');
  assert.deepEqual(m.infraDiagnostics([{ ...host, revoked: true }], []), []);
  const disk = free => m.infraDiagnostics([{ ...host, online: true, metrics: { disk_free_gb: free } }], [], { h: 5 * 1024 ** 3 });
  assert.equal(disk(4)[0].level, 'danger');
  assert.ok(disk(4)[0].text.includes('as ligações seguem'));
  assert.equal(disk(7)[0].level, 'warning');
  assert.deepEqual(disk(40), []);
  assert.deepEqual(m.storageRows({ disk_free_gb: 40 }).map(row => row.value), ['40 GB', '—', '—', '—', '—', '—']);
  const reconciled = profiles => m.infraDiagnostics([{ ...host, online: true, metrics: {} }],
    [{ organization_id: ORG, organization_name: 'Empresa A', status: 'ready', error: null }], {}, { h: { checked_at: 1, profiles } });
  assert.deepEqual(reconciled([{ profile: ORG, status: 'repaired', items: [], repaired: ['x'] }, { profile: ORG, status: 'ok', items: [], repaired: [] }]), []);
  const preserved = reconciled([{ profile: ORG, status: 'attention', items: [{ class: 'unknown_change', file: 'q.conf' }, { class: 'missing', file: 's.conf' }], repaired: [] }]);
  assert.match(preserved[0].text, /Empresa A: q\.conf foi alterado fora do Union World e foi mantido como está; s\.conf está ausente\./);
  assert.match(reconciled([{ profile: 'legacy', status: 'attention', items: [], repaired: [] }])[0].text, /central principal/);
  assert.equal(m.infraRefreshMs([{ status: 'running' }], false), 5000);
  assert.equal(m.infraRefreshMs([], false), 30000);
  assert.equal(m.infraRefreshMs([{ status: 'running' }], true), 60000);
});

test('erros do servidor chegam à tela sem detalhes internos', () => {
  assert.equal(m.friendlyCentralError({ code: '42501', message: 'secret detail' }), 'Sem permissão para esta operação.');
  assert.doesNotMatch(m.friendlyCentralError({ code: 'XX000', message: 'relation pbx_centrals private.key' }), /pbx_centrals|private/);
  assert.match(m.friendlyCentralError({ code: '55P03' }), /operação em andamento/);
});

test('ponte da VPS: a conferência de arquivos só aceita classes e nomes fechados', async () => {
  const source = readFileSync('supabase/functions/union-pbx-provisioner/index.ts', 'utf8').replace(/\r\n/g, '\n');
  const body = source.slice(source.indexOf('function cleanReconcile('), source.indexOf('Deno.serve('));
  const { code } = await transformWithEsbuild("const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);\n"
    + 'const uuid = /^[0-9a-f-]{36}$/i;\n' + body + '\nexport { cleanReconcile };', 'reconcile.ts', { loader: 'ts' });
  const { cleanReconcile } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  const clean = cleanReconcile({ checked_at: 1, profiles: [
    { profile: 'legacy', status: 'attention', items: [{ class: 'unknown_change', file: 'q.conf', detail: 'password=x' }, { class: 'outra', file: 'a' },
      { class: 'runtime', file: '../../etc/passwd' }], repaired: ['toque-sem-pausa', 'texto livre!'] },
    { profile: 'nao-e-central', status: 'ok' }, { profile: 'legacy', status: 'inventado' },
  ] });
  assert.deepEqual(clean, { checked_at: 1, profiles: [{ profile: 'legacy', status: 'attention',
    items: [{ class: 'unknown_change', file: 'q.conf' }, { class: 'runtime', file: null }], repaired: ['toque-sem-pausa'] }] });
  assert.equal(cleanReconcile({ profiles: [] }), null);
  assert.equal(cleanReconcile(undefined), null);
});
