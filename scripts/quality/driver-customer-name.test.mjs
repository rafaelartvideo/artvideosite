import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync('supabase/migrations/20261229020000_driver_app_concluded_stop_identity.sql', 'utf8');
const expression = "coalesce(nullif(btrim(j.pickup_contact),''),nullif(c.full_name,''),nullif(c.trade_name,''),c.legal_name) as customer_name";

test('o nome do cliente vale em qualquer situação da parada; o telefone continua só nas pendentes', () => {
  assert.ok(sql.includes(expression), 'customer_name não pode depender da situação da parada');
  assert.ok(sql.includes("case when j.status in ('assigned','loaded','arrived') then coalesce(j.pickup_phone"));
  assert.ok(sql.includes("'customer_name', coalesce("), 'o histórico também informa o cliente');
  assert.ok(sql.includes("case when j.status<>'cancelled' and j.order_id is not null then ("), 'etiqueta em coletas, entregas e paradas concluídas');
});

test('a migration só recria as duas funções, sem mudar acesso nem dados', () => {
  assert.equal((sql.match(/create or replace function/gi) ?? []).length, 2);
  assert.ok(sql.includes('private.driver_portal_context(p_org)'));
  assert.ok(sql.includes('private.driver_owns_shift(p_org, p_shift, true)'));
  assert.ok(sql.includes('c.organization_id=j.organization_id'));
  assert.ok(sql.includes('c.organization_id = j.organization_id'));
  assert.doesNotMatch(sql, /\b(drop|truncate|delete\s+from|update\s+public\.|alter\s+table|grant|revoke)\b/i);
});
