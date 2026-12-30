import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const migration = read('supabase/migrations/20261223154608_pbx_central_provisioning.sql');
const edge = read('supabase/functions/union-pbx-provisioner/index.ts');
const agentEdge = read('supabase/functions/union-pbx-agent/index.ts');
const provisioner = read('scripts/union-pbx-agent/provisioner.py');
const unit = read('scripts/union-pbx-agent/union-pbx-provisioner.service');
const installSh = read('scripts/union-pbx-agent/install-provisioner.sh');
const installPs = read('scripts/union-pbx-agent/install-provisioner.ps1');
const ui = name => read(`src/features/telephony/presentation/${name}.tsx`);

test('migration: todas as tabelas com RLS ligada e sem acesso direto de anon/authenticated', () => {
  for (const table of ['pbx_vps_hosts', 'pbx_vps_enrollments', 'pbx_centrals', 'pbx_provisioning_jobs', 'pbx_provisioning_steps', 'pbx_provisioning_audit']) {
    assert.ok(migration.includes(`alter table public.${table} enable row level security`), table);
  }
  assert.match(migration, /revoke all on public\.pbx_vps_hosts[\s\S]*?from public, anon, authenticated, service_role;/);
  assert.doesNotMatch(migration, /create policy[^;]*to (anon|public)\b/i);
});

test('migration: funções SECURITY DEFINER fixam search_path e separam CRM de VPS', () => {
  const functions = migration.split(/^create function /m).slice(1);
  assert.ok(functions.length >= 20);
  for (const body of functions) {
    if (/security definer/i.test(body)) assert.match(body, /set search_path\s*=\s*''/i, body.slice(0, 80));
  }
  const crm = migration.slice(migration.indexOf('grant execute on function public.pbx_vps_register('), migration.indexOf('revoke all on function public.pbx_vps_enroll('));
  assert.match(crm, /to authenticated;/);
  const service = migration.slice(migration.indexOf('grant execute on function public.pbx_vps_enroll('), migration.indexOf('Adoção das centrais existentes'));
  assert.match(service, /to service_role;/);
  assert.doesNotMatch(service, /to authenticated/);
  assert.match(migration, /pbx_is_platform_admin\(\)/);
});

test('migration: auditoria imutável, uma operação ativa por empresa e idempotência', () => {
  assert.match(migration, /pbx_provisioning_audit_no_change before update or delete/);
  assert.match(migration, /pbx_provisioning_audit_no_truncate before truncate/);
  assert.match(migration, /create unique index pbx_provisioning_one_active_per_org[\s\S]*where status in \('queued','running'\)/);
  assert.match(migration, /unique\s*\(organization_id,\s*idempotency_key\)/i);
  assert.match(migration, /advisory/i);
  assert.match(migration, /pbx_safe_text/);
});

test('migration: centrais já ativas (Artvideo) são adotadas sem tocar em chaves ou credenciais', () => {
  const adoption = migration.slice(migration.indexOf('Adoção das centrais existentes'));
  assert.match(adoption, /'adopted'/);
  assert.match(adoption, /on conflict \(organization_id\) do nothing/);
  assert.doesNotMatch(adoption, /update public\.pbx_agents|delete from|public_key\s*=|drop /i);
  assert.doesNotMatch(migration, /\bdrop (table|column|schema)\b|\btruncate table\b|delete from public\.pbx_agents/i);
});

test('função de borda: assinatura Ed25519, janela de tempo, barreira de repetição e ações fechadas', () => {
  assert.match(edge, /"Ed25519"/);
  assert.match(edge, /Math\.abs\(Date\.now\(\) - Number\(time\)\) > 120000/);
  assert.match(edge, /\.lt\("last_sequence", seq\)/);
  assert.match(edge, /next_public_key/);
  for (const action of ['enroll', 'poll', 'step', 'register_agent', 'stage_agent_key', 'agent_ready', 'finish', 'rotate_key']) {
    assert.ok(edge.includes(`"${action}"`), action);
  }
  assert.doesNotMatch(edge, /private_key|BEGIN PRIVATE|Deno\.Command|eval\(/);
  assert.match(read('supabase/config.toml'), /\[functions\.union-pbx-provisioner\]\s*\nverify_jwt = false/);
});

test('agente da empresa aceita a chave nova só após assinatura válida e a promove na mesma atualização', () => {
  assert.match(agentEdge, /next_public_key/);
  assert.match(agentEdge, /verifyWith/);
  assert.match(agentEdge, /advanceFields/);
});

test('provisionador na VPS: só comandos permitidos, sem shell, chave privada fora das respostas', () => {
  assert.match(provisioner, /def validate_argv/);
  assert.doesNotMatch(provisioner, /shell\s*=\s*True|os\.system\(|eval\(|exec\(/);
  assert.match(provisioner, /MAX_BACKUPS/);
  assert.match(provisioner, /operation_lock|active calls|chamadas ativas/i);
  assert.doesNotMatch(provisioner, /private\.pem['"]\s*\)\.read|"private_key"/);
});

test('serviço e instaladores: usuário restrito, limites de recursos, backup, verificação e token fora da linha de comando', () => {
  for (const setting of ['NoNewPrivileges=true', 'ProtectSystem=strict', 'MemoryMax=', 'CPUQuota=', 'LogRateLimitBurst=']) assert.ok(unit.includes(setting), setting);
  assert.match(installSh, /--check/);
  assert.match(installSh, /sandbox_probe/);
  // O pacote é a versão oficial inteira (release.json), nunca uma lista parcial de arquivos.
  assert.ok(installPs.includes("$release.files.PSObject.Properties.Name"));
  assert.ok(installSh.includes('for name in "${modules[@]}"; do install_file'));
  assert.match(installSh, /--rollback/);
  const release = JSON.parse(read('scripts/union-pbx-agent/release.json'));
  for (const name of ['agent.py', 'provisioner.py', 'audio_catalog.py', 'tenant_profile.py']) assert.ok(release.files[name], name);
  assert.match(installSh, /--token-stdin/);
  assert.match(installSh, /backup/i);
  assert.match(installPs, /-CheckOnly/);
  assert.match(installPs, /SHA-256|Get-FileHash/);
  assert.match(installPs, /SecureString|Read-Host -AsSecureString/);
  assert.doesNotMatch(installPs, /--token ['"$]/);
});

test('interface comum não mostra comandos, chaves nem seções avançadas; recuperação só na infraestrutura', () => {
  for (const name of ['UnionPbxAgentPanel', 'PbxCentralActivationDialog', 'PbxCentralActions', 'PbxCentralSteps', 'PbxInitialSetupAssistant']) {
    assert.doesNotMatch(ui(name), /python3|systemctl|ssh |--profile|Chave pública|private\.pem|<details|Configurações avançadas/i, name);
  }
  const imports = ['UnionPbxAgentPanel', 'PbxCentralActivationDialog', 'PbxCentralActions', 'PbxInitialSetupAssistant', 'UnionPbxExtensionsPage', 'PlatformIntegrationsPage'];
  assert.match(ui('PbxInfrastructureDialog'), /PbxManualRecoveryPanel/);
  assert.match(ui('PbxInfrastructureDialog'), /AdminModalMenu/);
  for (const name of imports.slice(0, 4)) assert.doesNotMatch(ui(name), /PbxManualRecoveryPanel/, name);
});

test('ativação mostra progresso real do servidor e usa chave de idempotência por tentativa', () => {
  const dialog = ui('PbxCentralActivationDialog');
  assert.match(dialog, /useCentralProgress/);
  assert.match(dialog, /idempot/i);
  assert.match(dialog, /centralVisualSteps|CentralStepList/);
  assert.doesNotMatch(dialog, /setTimeout\([^)]*\b(setStep|setProgress)\b/);
  assert.match(ui('PbxInitialSetupAssistant'), /autoOpen/);
});

test('configuração inicial pendente bloqueia a tela do PABX e "Fazer depois" volta para Ferramentas', () => {
  const assistant = ui('PbxInitialSetupAssistant');
  const admin = read('src/app/Admin.tsx');
  // O bloqueio vale na tela do PABX enquanto a central está ativa e a configuração não foi concluída.
  assert.match(assistant, /const blocking = autoOpen && needsSetup/);
  assert.match(assistant, /if \(blocking && !settingsOpen\) setOpen\(true\)/);
  assert.match(assistant, /if \(blocking\) onDismiss\?\.\(\)/);
  assert.doesNotMatch(assistant, /sessionStorage/);
  // O módulo fica visível ao fundo; ao dispensar o assistente, volta para Ferramentas.
  assert.match(admin, /isPageOpen=\{activeTab === "tools" && route\.resourceId === "union-pbx"\}/);
  assert.match(admin, /onDismiss=\{\(\) => navigateAdmin\("tools"\)\}/);
  assert.match(admin, /settingsOpen=\{pbxModalSection !== null\}/);
});

test('backups do agente ficam em /var/lib/union-pbx-agent/backups e a unit não grava em /root', () => {
  const agent = read('scripts/union-pbx-agent/agent.py');
  assert.match(agent, /LOCAL_BACKUP_DIR = Path\('\/var\/lib\/union-pbx-agent\/backups'\)/);
  assert.doesNotMatch(agent, /Path\(["']\/root["']\)/);
  const writable = unit.split('\n').find(line => line.startsWith('ReadWritePaths=')).split('=')[1].trim().split(/\s+/);
  assert.ok(writable.includes('/var/lib/union-pbx-agent'));
  assert.ok(!writable.includes('/root'));
  for (const setting of ['ProtectHome=read-only', 'ProtectSystem=strict', 'NoNewPrivileges=true', 'PrivateTmp=true']) assert.ok(unit.includes(setting), setting);
  assert.match(installSh, /\/var\/lib\/union-pbx-agent\/backups/);
});
