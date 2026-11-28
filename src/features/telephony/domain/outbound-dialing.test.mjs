import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformWithEsbuild} from 'vite';

async function load(){
  const path='src/features/telephony/application/outbound-dialing.ts';
  const {code}=await transformWithEsbuild(readFileSync(path,'utf8'),path,{loader:'ts'});
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}
test('normaliza telefone nacional com DDD para o formato FVX já validado',async()=>{
  const {normalizeNationalDestination:normalize}=await load();
  for(const value of ['(79) 98803-7605','79988037605','079988037605','5579988037605','+55 (79) 98803-7605'])
    assert.equal(normalize(value),'5579988037605');
  assert.equal(normalize('(11) 4290-1575'),'551142901575');
});
test('recusa SIP, injeção, DDI estrangeiro, números especiais e DDD inválido',async()=>{
  const {normalizeNationalDestination:normalize}=await load();
  for(const value of ['', '301','900','08001234567','03001234567','+14155552671','20988037605',
    '0079988037605','79988037605@evil.example','sip:79988037605','79988037605\n','79988037605\r',
    '79988037605\r\nHeader: yes','79988037605;foo'])
    assert.equal(normalize(value),null,value);
});
test('discador externo preserva saída Union e exige autorização específica para parceiros',()=>{
  const page=readFileSync('src/features/telephony/presentation/UnionPbxToolPage.tsx','utf8');
  const admin=readFileSync('src/app/Admin.tsx','utf8');
  assert.match(admin,/allowExternalCalls=\{isPlatformOperatorOrganization\}/);
  // O acesso ao discador depende de registro, estado ocioso e permissões;
  // não exigir que a lógica fique numa expressão inline específica.
  assert.match(page,/const registeredAndIdle = registration === "registered" && callState === "idle" && !incomingRetry && !outputPending/);
  assert.match(page,/disabled=\{!registeredAndIdle \|\| !canMakeCalls/);
  assert.match(page,/onClick=\{dialMode === "external" && canUseExternal \? callExternal : callInternal\}/);
  assert.match(page,/const destination = normalizeNationalDestination\(externalTarget\)/);
  assert.match(page,/if \(!canUseExternal \|\| !destination/);
  assert.match(page,/externalDialingAllowed\(allowExternalCalls,isPlatformOperatorOrganization,activeOrganizationId,sipUser,externalGrant\)/);
  assert.match(page,/supabase.rpc\('pbx_can_dial_external'/);
  assert.match(page,/label=\{dialMode === "external" && canUseExternal \? "Número com DDD"/);
});

test('click-to-call da OS e demais links tel usa a sessao SIP da Union, sem cruzar empresas', () => {
  const pbx = readFileSync('src/features/telephony/presentation/UnionPbxToolPage.tsx', 'utf8');
  const event = readFileSync('src/features/orders/domain/order-contact-actions.ts', 'utf8');
  const os = readFileSync('src/features/orders/presentation/OrderDetailsContent.tsx', 'utf8');
  const completion = readFileSync('src/features/orders/presentation/OrderCompletionModal.tsx', 'utf8');
  const monitor = readFileSync('src/features/orders/presentation/OrderDetailsPage.tsx', 'utf8');
  assert.ok(pbx.includes('if (!activeOrganizationId) return;'));
  assert.ok(!pbx.includes('if (!isPlatformOperatorOrganization || !canUseExternal || !activeOrganizationId) return;'));
  assert.match(pbx,/needsExternalGrant=isPageOpen\|\|registration==="registered"\|\|Boolean\(pendingDialRequest\)/);
  assert.match(pbx,/if \(!canUseExternal \|\| !canMakeExternalCalls\)/);
  assert.match(pbx,/disabled=\{!canUseExternal \|\| !canMakeExternalCalls \|\| registration !== "registered"/);
  assert.match(pbx,/isPlatformOperatorOrganization && \(!managedExtension \|\| manualMode\)/);
  assert.ok(pbx.includes('requestedOrganizationId !== activeOrganizationId'));
  assert.ok(pbx.includes('normalizeNationalDestination(rawPhone)'));
  assert.ok(pbx.includes('window.addEventListener(PHONE_CALL_EVENT, handleIntegrationCall)'));
  assert.ok(pbx.includes('document.addEventListener("click", handlePhoneAnchorClick, true)'));
  assert.ok(pbx.includes('anchor.hasAttribute("data-phone-number")'));
  assert.ok(pbx.includes('originateExternal(destination, rawPhone)'));
  assert.ok(pbx.includes('title="Ligar pelo PABX Union"'));
  assert.ok(pbx.includes('Conecte seu ramal aqui, sem sair da tela atual'));
  assert.ok(pbx.includes('uaRef.current.call(`sip:${destination}@${SIP_HOST}`'));
  assert.ok(event.includes('organizationId: organizationId || null'));
  assert.ok(os.includes('notifyPhoneCallIntegration(callContact.phone, detail.id, detail.organization_id)'));
  assert.ok(completion.includes('notifyPhoneCallIntegration(callContact.phone, orderId, organizationId)'));
  assert.ok(monitor.includes('notifyPhoneCallIntegration(phoneContactLinks(contactPhone).phone, detail.id)'));
});

test('ao ligar com ramal desconectado abre modal de conexao no proprio cadastro ou OS', () => {
  const page = readFileSync('src/features/telephony/presentation/UnionPbxToolPage.tsx', 'utf8');
  assert.ok(page.includes('setPendingDialRequest({ phone: rawPhone })'));
  assert.ok(page.includes('title="Ligar pelo PABX Union"'));
  assert.ok(page.includes('Conecte seu ramal aqui, sem sair da tela atual'));
  assert.ok(page.includes('onClick={() => void connectManaged()}'));
  assert.ok(page.includes('onClick={connect}'));
  assert.ok(page.includes('registration !== "registered" || callState !== "idle"'));
  assert.ok(page.includes('originateExternal(destination, raw)'));
});

test('DDD 55 is not confused with the Brazilian country prefix in CRM contacts',async()=>{const path='src/features/orders/domain/order-contact-actions.ts';const {code}=await transformWithEsbuild(readFileSync(path,'utf8'),path,{loader:'ts'});const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));assert.equal(m.normalizeBrazilPhone('(55) 99999-0000'),'5555999990000');assert.equal(m.normalizeBrazilPhone('+55 (55) 99999-0000'),'5555999990000');});
