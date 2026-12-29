import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';
const read = name => readFileSync(`src/features/telephony/presentation/${name}.tsx`, 'utf8');

test('ramais destacam cadastro e lista antes da administração técnica', () => {
  const page = read('UnionPbxExtensionsPage');
  assert.doesNotMatch(page, /Gerenciamento seguro|Nenhuma senha SIP|atualização manual sem consultas repetidas/);
  assert.ok(page.includes("Ramais cadastrados"));
  assert.doesNotMatch(page, /<UnionPbxAgentPanel/);
  assert.match(page, /canManage && <AdminButton[^>]*onClick=\{beginNew\}/);
});

test('central comum mostra só o estado; comandos e chaves ficam na recuperação técnica da infraestrutura', () => {
  const panel = read('UnionPbxAgentPanel');
  assert.ok(panel.includes('aria-label="Estado da central"'));
  assert.doesNotMatch(panel, /<details|<summary|python3|systemctl|--profile|Chave pública|Autorizar uma VPS|pbx_register_agent|private\.pem/);
  assert.match(panel, /CentralStatusBadge/);
  assert.match(panel, /Ativação é feita pela equipe da Union World|ativação é feita pela equipe da Union World/);
  const recovery = read('PbxManualRecoveryPanel');
  for (const text of ['Autorizar uma VPS', 'pbx_register_agent', 'pbx_disable_agent', 'Uso exclusivo para recuperação técnica']) assert.ok(recovery.includes(text), text);
  assert.doesNotMatch(recovery, /<details/);
  assert.match(recovery, /isAgentHeartbeatFresh/);
  const infrastructure = read('PbxInfrastructureDialog');
  assert.match(infrastructure, /<PbxManualRecoveryPanel organizationId=\{recovery\.organization_id\} legacyProfile=\{recovery\.is_platform\}/);
});

test('componentes de ramais compilam como TSX', async () => {
  for (const name of ['UnionPbxExtensionsPage', 'UnionPbxAgentPanel', 'PbxManualRecoveryPanel', 'PbxInfrastructureDialog', 'PbxInitialSetupAssistant', 'PbxCentralActivationDialog', 'PbxCentralActions', 'PbxCentralSteps']) {
    await transformWithEsbuild(read(name), `${name}.tsx`, { loader: 'tsx' });
  }
});
