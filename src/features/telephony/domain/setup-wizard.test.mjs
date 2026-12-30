import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';

const path = 'src/features/telephony/domain/setup-wizard.ts';
const { code } = await transformWithEsbuild(readFileSync(path, 'utf8'), path, { loader: 'ts' });
const m = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const ui = readFileSync('src/features/telephony/presentation/PbxInitialSetupAssistant.tsx', 'utf8');
const admin = readFileSync('src/app/Admin.tsx', 'utf8');

const none = { pbx_extensions: 0, pbx_queues: 0, pbx_call_flows: 0, pbx_sip_trunk_configs: 0 };

test('etapas seguem a ordem das dependências: ramais, filas, URA e por último a linha da operadora', () => {
  assert.deepEqual(m.SETUP_STEPS.map(s => s.section), ['ramais', 'filas', 'fluxos', 'troncos']);
  assert.deepEqual(m.SETUP_STEPS.filter(s => s.required).map(s => s.section), ['ramais', 'troncos']);
});

test('sem cadastro nada está concluído e a configuração não pode ser finalizada', () => {
  assert.equal(m.canFinishSetup(none, []), false);
  assert.equal(m.canFinishSetup({}, []), false);
  assert.equal(m.canFinishSetup({ ...none, pbx_extensions: null }, []), false);
  assert.deepEqual(m.setupProgress(none, []), { completed: 0, total: 4 });
  assert.equal(m.firstPendingIndex(none, []), 0);
});

test('etapas obrigatórias exigem cadastro real; opcionais podem ser puladas', () => {
  const required = { ...none, pbx_extensions: 2, pbx_sip_trunk_configs: 1 };
  assert.equal(m.canFinishSetup(required, []), false, 'filas e URA ainda pendentes');
  assert.equal(m.canFinishSetup(required, ['filas', 'fluxos']), true);
  // Obrigatória nunca vira "pulada", mesmo que o armazenamento local diga o contrário.
  assert.equal(m.canFinishSetup({ ...none, pbx_queues: 1, pbx_call_flows: 1 }, ['ramais', 'troncos']), false);
  assert.equal(m.stepState(m.SETUP_STEPS[0], none, ['ramais']), 'pending');
  assert.equal(m.stepState(m.SETUP_STEPS[1], none, ['filas']), 'skipped');
  assert.equal(m.stepState(m.SETUP_STEPS[1], { pbx_queues: 3 }, ['filas']), 'done');
});

test('o passo a passo começa na primeira etapa pendente', () => {
  assert.equal(m.firstPendingIndex({ ...none, pbx_extensions: 1 }, []), 1);
  assert.equal(m.firstPendingIndex({ ...none, pbx_extensions: 1 }, ['filas', 'fluxos']), 3);
  assert.equal(m.firstPendingIndex({ pbx_extensions: 1, pbx_queues: 1, pbx_call_flows: 1, pbx_sip_trunk_configs: 1 }, []), 3);
});

test('etapas puladas guardadas localmente ignoram valores inválidos e etapas obrigatórias', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  m.writeSkippedSteps('org', ['filas', 'ramais', 'xyz']);
  assert.deepEqual(m.readSkippedSteps('org'), ['filas']);
  store.set('uw:pbx-setup-skipped:org', '{quebrado');
  assert.deepEqual(m.readSkippedSteps('org'), []);
  assert.equal(m.readSetupDoneHint('org'), false);
  m.writeSetupDoneHint('org', true);
  assert.equal(m.readSetupDoneHint('org'), true);
  m.writeSetupDoneHint('org', false);
  assert.equal(m.readSetupDoneHint('org'), false);
});

test('assistente: Iniciar abre o passo a passo e Concluir só vale com as etapas em dia', () => {
  assert.match(ui, /"Iniciar"/);
  assert.match(ui, /"Continuar"/);
  assert.match(ui, /disabled=\{!canFinish\|\|navBlocked/);
  assert.match(ui, /if \(!canFinish\) return;/);
  assert.match(ui, /disabled=\{state === "pending"\|\|navBlocked/);
  assert.match(ui, /Pular etapa/);
  assert.match(ui, /const blocking = autoOpen && needsSetup/);
  assert.match(ui, /if \(blocking\) onDismiss\?\.\(\)/);
  // As etapas contêm os editores reais, sem disparar o modal padrão.
  assert.doesNotMatch(ui, /onOpenSection/);
  for (const form of ["Extensions", "Queues", "Flows", "Trunks"]) assert.match(ui, new RegExp("<UnionPbx"+form+"Page"));
  assert.match(ui, /PbxWizardNavigation.Provider/);
  assert.match(ui, /listUniversalTelephony/);
  assert.match(ui, /settingsOpen \|\| !\(open/);
});

test('shell: o módulo do PABX fica sempre ao fundo e o assistente abre por cima, sem esconder nem trocar a tela', () => {
  assert.doesNotMatch(ui, /onBlockedChange|const checking|const hidden/);
  assert.doesNotMatch(admin, /pbxSetupBlocked|setPbxSetupBlocked/);
});

test('wizard: altura única, larguras por etapa e barra de passos com colunas idênticas', () => {
  assert.match(ui, /const STEP_WIDTH: Record<SetupSection, string>/);
  assert.match(ui, /!h-\[min\(700px,calc\(100dvh/);
  assert.match(ui, /mode === "overview" \? "!max-w-\[560px\]" : STEP_WIDTH\[step.section\]/);
  assert.match(ui, /grid shrink-0 grid-cols-4/);
  assert.match(ui, /relative flex min-w-0 flex-col items-center gap-2 px-1 text-center/);
  assert.match(ui, /top-5 h-0.5 w-\[calc\(100%_-_48px\)\]/);
  assert.match(ui, /h-10 w-10 shrink-0 items-center justify-center/);
  assert.match(ui, /aria-current=\{current \? "step"/);
});

test('wizard: conteúdo rola, carregamento é centralizado sem desmontar o editor, ações ficam no rodapé', () => {
  assert.match(ui, /bodyClassName="!flex !flex-col !overflow-hidden !p-0"/);
  assert.match(ui, /absolute inset-0 grid place-items-center"><PbxSettingsSpinner/);
  assert.match(ui, /min-h-0 flex-1 overflow-y-auto/);
  assert.match(ui, /preparing \? "invisible" : ""/);
  assert.match(ui, /PbxSettingsFooterContext.Provider value=\{\{target: footerTarget, register: registerFooter\}\}/);
  assert.match(ui, /ref=\{setFooterTarget\}/);
  assert.doesNotMatch(ui, /Verificando cadastros|Verificando o que já foi configurado|description=\{mode|step.summary/);
  const universal = readFileSync('src/features/telephony/presentation/UnionPbxUniversalTelephony.tsx','utf8');
  assert.match(universal, /loading&&<PbxSettingsSpinner\/>/);
  assert.doesNotMatch(universal, /Carregando cadastro/);
});

test('a queue and SIP line can finish setup without an unnecessary flow',()=>{
 const counts={...none,pbx_extensions:2,pbx_queues:1,pbx_sip_trunk_configs:1};
 assert.equal(m.canFinishSetup(counts,['fluxos']),true);
 assert.match(ui,/Continuar sem fluxo/);
 assert.match(m.SETUP_STEPS.find(s=>s.section==='fluxos').summary,/fila pode receber chamadas diretamente/);
});
