import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/features/auth/domain/login-notice.ts'],
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const { writeLoginNotice, takeLoginNotice } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
);

function fakeStorage() {
  const data = new Map();
  return {
    getItem: key => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
}

test('aviso gravado é exibido uma única vez na mesma aba', () => {
  globalThis.window = { sessionStorage: fakeStorage(), localStorage: fakeStorage() };
  writeLoginNotice('Seu horário de acesso ao CRM terminou.', 1_000);
  assert.equal(takeLoginNotice(2_000), 'Seu horário de acesso ao CRM terminou.');
  assert.equal(takeLoginNotice(2_000), '');
});

test('outra aba que recebeu o SIGNED_OUT primeiro usa o aviso compartilhado recente', () => {
  const shared = fakeStorage();
  globalThis.window = { sessionStorage: fakeStorage(), localStorage: shared };
  shared.setItem('unionworld:login:notice', JSON.stringify({ message: 'Motivo', at: 10_000 }));
  assert.equal(takeLoginNotice(20_000), 'Motivo');
  assert.equal(shared.getItem('unionworld:login:notice'), null);
});

test('aviso compartilhado antigo não aparece em um login posterior', () => {
  const shared = fakeStorage();
  globalThis.window = { sessionStorage: fakeStorage(), localStorage: shared };
  shared.setItem('unionworld:login:notice', JSON.stringify({ message: 'Antigo', at: 0 }));
  assert.equal(takeLoginNotice(10 * 60_000), '');
});

test('storage indisponível não derruba o login', () => {
  const blocked = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); }, removeItem() { throw new Error('bloqueado'); } };
  globalThis.window = { sessionStorage: blocked, localStorage: blocked };
  assert.doesNotThrow(() => writeLoginNotice('x'));
  assert.equal(takeLoginNotice(), '');
});
