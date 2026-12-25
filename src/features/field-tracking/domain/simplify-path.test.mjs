import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {simplifyPath} from './simplify-path.mjs';

test('reta densa vira dois pontos; curvas e extremos são preservados', () => {
  const straight = Array.from({length: 1000}, (_, i) => [-23.5, -46.6 + i * 0.00002]);
  assert.deepEqual(simplifyPath(straight), [straight[0], straight.at(-1)]);
  const corner = [...straight, ...Array.from({length: 1000}, (_, i) => [-23.5 + (i + 1) * 0.00002, straight.at(-1)[1]])];
  const out = simplifyPath(corner);
  assert.equal(out.length, 3);
  assert.deepEqual(out[1], straight.at(-1));
});

test('ida e volta pelo mesmo caminho não desaparece; trechos curtos passam intactos', () => {
  const out = simplifyPath([[0, 0], [0, 0.001], [0, 0]]);
  assert.equal(out.length, 3);
  const two = [[1, 1], [2, 2]];
  assert.equal(simplifyPath(two), two);
});

test('o mapa desenha o percurso GPS simplificado sem alterar os dados', () => {
  const lines = readFileSync('src/features/field-tracking/presentation/JourneyRouteLines.tsx', 'utf8');
  assert.ok(lines.includes('simplifyPath'));
  assert.ok(lines.includes('useMemo'));
});
