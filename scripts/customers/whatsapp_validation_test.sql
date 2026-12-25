-- Regras de segurança da validação do WhatsApp, executadas contra a migration real.
-- Qualquer falha lança exceção e interrompe a execução.
insert into public.organizations values
  ('00000000-0000-4000-8000-00000000000a', 'Empresa A'), ('00000000-0000-4000-8000-00000000000b', 'Empresa B');
insert into public.customers values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', '11912345678'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a', null),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-00000000000b', '11912345678');
insert into public.entities values
  ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c2');
insert into public.organization_company_settings (organization_id, name) values ('00000000-0000-4000-8000-00000000000a', 'Empresa A');
insert into public.organization_modules values ('00000000-0000-4000-8000-00000000000a', 'whatsapp', true);
insert into public.whatsapp_channel_connections values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-00000000000a', 'wuzapi', 'service', 'connected', true, '5511999990000');
insert into public.test_permissions values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000001', 'customers.edit'),
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000002', 'customers.edit'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-000000000001', 'customers.edit');

alter table public.customers add column full_name text default 'Cliente de teste';

create function public.t_check(p_condition boolean, p_label text) returns void language plpgsql as $$
begin if p_condition is not true then raise exception 'FALHOU: %', p_label; end if; end $$;

-- Envio bem-sucedido simulado: reserva o desafio e marca como enviado. HMACs são cadeias fixas de teste.
create function public.t_send(p_id uuid, p_phone text, p_customer uuid default null, p_hmac text default repeat('a', 64),
  p_org uuid default '00000000-0000-4000-8000-00000000000a', p_user uuid default '00000000-0000-4000-8000-000000000001')
returns text language plpgsql as $$
declare v jsonb;
begin
  v := public.wa_validation_start_v1(p_id, p_org, p_user, '00000000-0000-4000-8000-0000000000d1', p_customer, p_phone, p_hmac);
  if v->>'status' = 'ok' then perform public.wa_validation_mark_send_v1(p_id, p_org, 'sent'); end if;
  return v->>'status';
end $$;

create function public.t_verify(p_id uuid, p_phone text, p_hmac text default repeat('a', 64), p_proof text default repeat('p', 40),
  p_org uuid default '00000000-0000-4000-8000-00000000000a', p_user uuid default '00000000-0000-4000-8000-000000000001',
  p_context uuid default '00000000-0000-4000-8000-0000000000d1')
returns jsonb language sql as $$
  select public.wa_validation_verify_v1(p_id, p_org, p_user, p_context, p_phone, p_hmac,
    encode(sha256(convert_to(p_proof, 'UTF8')), 'hex'));
$$;

-- Envelhece os desafios para simular a passagem do tempo sem esperar.
create function public.t_age(p_interval interval) returns void language sql as $$
  update public.customer_whatsapp_validation_challenges
    set created_at = created_at - p_interval, expires_at = expires_at - p_interval;
$$;
create function public.t_clear() returns void language sql as $$
  delete from public.customer_whatsapp_validation_challenges;
  delete from public.customer_whatsapp_validations;
$$;

do $$
declare
  org_a uuid := '00000000-0000-4000-8000-00000000000a';
  org_b uuid := '00000000-0000-4000-8000-00000000000b';
  user_2 uuid := '00000000-0000-4000-8000-000000000002';
  cust uuid := '00000000-0000-4000-8000-0000000000c1';
  phone text := '5511912345678';
  wrong text := repeat('b', 64);
  c1 uuid; c2 uuid; r jsonb; i int;
begin
  perform set_config('test.uid', '00000000-0000-4000-8000-000000000001', false);

  -- reenvio antes e depois do intervalo; o código anterior deixa de valer
  c1 := gen_random_uuid(); c2 := gen_random_uuid();
  perform public.t_check(public.t_send(c1, phone) = 'ok', 'primeiro envio');
  perform public.t_check(public.t_send(c2, phone) = 'cooldown', 'reenvio antes de 60s');
  perform public.t_age(interval '61 seconds');
  perform public.t_check(public.t_send(c2, phone) = 'ok', 'reenvio depois de 60s');
  perform public.t_check(public.t_verify(c1, phone)->>'status' = 'superseded', 'código anterior invalidado');

  -- número diferente, contexto, usuário e empresa não aproveitam o código
  perform public.t_check(public.t_verify(c2, '5511988887777')->>'status' = 'phone_changed', 'número alterado');
  perform public.t_check(public.t_verify(c2, phone, p_context => gen_random_uuid())->>'status' = 'not_found', 'outro contexto');
  perform public.t_check(public.t_verify(c2, phone, p_user => user_2)->>'status' = 'not_found', 'outro usuário');
  perform public.t_check(public.t_verify(c2, phone, p_org => org_b)->>'status' = 'not_found', 'outra empresa');

  -- cinco tentativas por desafio
  for i in 1..4 loop
    r := public.t_verify(c2, phone, wrong);
    perform public.t_check(r->>'status' = 'invalid_code' and (r->>'attempts_left')::int = 5 - i, 'tentativa ' || i);
  end loop;
  perform public.t_check(public.t_verify(c2, phone, wrong)->>'status' = 'locked', 'quinta tentativa bloqueia');
  perform public.t_check(public.t_verify(c2, phone)->>'status' = 'locked', 'código certo depois do bloqueio');

  -- limite somado entre reenvios (10 erros por hora no número)
  perform public.t_age(interval '61 seconds');
  c1 := gen_random_uuid();
  perform public.t_check(public.t_send(c1, phone) = 'ok', 'novo desafio após bloqueio');
  for i in 1..5 loop perform public.t_verify(c1, phone, wrong); end loop;
  perform public.t_age(interval '61 seconds');
  perform public.t_check(public.t_send(gen_random_uuid(), phone) = 'attempts_limited', 'limite agregado de tentativas');
  perform public.t_clear();

  -- limite de envios por número
  for i in 1..5 loop
    perform public.t_check(public.t_send(gen_random_uuid(), phone) = 'ok', 'envio ' || i);
    perform public.t_age(interval '61 seconds');
  end loop;
  perform public.t_check(public.t_send(gen_random_uuid(), phone) = 'rate_limited', 'sexto envio na hora');
  perform public.t_clear();

  -- expiração
  c1 := gen_random_uuid();
  perform public.t_send(c1, phone);
  perform public.t_age(interval '5 minutes 1 second');
  perform public.t_check(public.t_verify(c1, phone)->>'status' = 'expired', 'código expirado');
  perform public.t_clear();

  -- código ainda não enviado, falho ou cancelado não vale
  c1 := gen_random_uuid();
  perform public.wa_validation_start_v1(c1, org_a, '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-0000000000d1', null, phone, repeat('a', 64));
  perform public.t_check(public.t_verify(c1, phone)->>'status' = 'not_found', 'desafio ainda enviando');
  perform public.wa_validation_mark_send_v1(c1, org_a, 'failed');
  perform public.t_check(public.t_verify(c1, phone)->>'status' = 'not_found', 'envio falho');
  -- falha de envio não impõe o intervalo de 60s
  c2 := gen_random_uuid();
  perform public.t_check(public.t_send(c2, phone) = 'ok', 'reenvio imediato após falha');
  perform public.wa_validation_cancel_v1(c2, org_a, '00000000-0000-4000-8000-000000000001');
  perform public.t_check(public.t_verify(c2, phone)->>'status' = 'not_found', 'desafio cancelado');
  perform public.t_clear();

  -- cliente existente: validação gravada na hora, uso único
  c1 := gen_random_uuid();
  perform public.t_send(c1, phone, cust);
  r := public.t_verify(c1, phone);
  perform public.t_check(r->>'status' = 'verified' and (r->>'applied')::boolean, 'cliente existente validado');
  perform public.t_check(public.t_verify(c1, phone)->>'status' = 'not_found', 'código não é reutilizado');
  r := public.customer_whatsapp_validation_status_v1(org_a, cust, '(11) 91234-5678');
  perform public.t_check((r->>'validated')::boolean and (r->>'enabled')::boolean = false
    and (r->>'integration_configured')::boolean and (r->>'connected')::boolean, 'situação validada com máscara diferente');
  perform public.t_check((public.customer_whatsapp_validation_status_v1(org_a, null, phone)->>'validated')::boolean = false,
    'sem cliente não há validação');

  -- isolamento: a outra empresa não enxerga, mesmo com o mesmo número
  perform public.t_check((public.customer_whatsapp_validation_status_v1(org_b, cust, phone)->>'validated')::boolean = false,
    'isolamento entre empresas');
  perform public.t_check((public.customer_whatsapp_validation_status_v1(org_b, '00000000-0000-4000-8000-0000000000c3', phone)->>'validated')::boolean = false,
    'mesmo número em outra empresa');

  -- só máscara mudou: mantém; número mudou: invalida, e voltar ao antigo exige novo código
  update public.customers set whatsapp = '(11) 9 1234-5678' where id = cust;
  perform public.t_check((public.customer_whatsapp_validation_status_v1(org_a, cust, phone)->>'validated')::boolean, 'máscara preserva');
  update public.customers set whatsapp = '11988887777' where id = cust;
  update public.customers set whatsapp = '11912345678' where id = cust;
  perform public.t_check((public.customer_whatsapp_validation_status_v1(org_a, cust, phone)->>'validated')::boolean = false,
    'troca de número invalida');
  perform public.t_clear();

  -- cadastro ainda não salvo: comprovação temporária, de uso único e do mesmo usuário
  c1 := gen_random_uuid();
  perform public.t_send(c1, '5511977776666');
  r := public.t_verify(c1, '5511977776666', p_proof => repeat('z', 40));
  perform public.t_check(r->>'status' = 'verified' and not (r->>'applied')::boolean, 'validado antes de salvar');
  perform public.t_check(public.consume_customer_whatsapp_validation_v1(org_a, '00000000-0000-4000-8000-0000000000c2', repeat('y', 40))->>'applied' = 'false',
    'comprovação falsa');
  perform public.t_check(public.consume_customer_whatsapp_validation_v1(org_a, '00000000-0000-4000-8000-0000000000c2', repeat('z', 40))->>'reason' = 'phone_mismatch',
    'número salvo diferente');
  update public.customers set whatsapp = '11977776666' where id = '00000000-0000-4000-8000-0000000000c2';
  perform set_config('test.uid', '00000000-0000-4000-8000-000000000002', false);
  perform public.t_check(public.consume_customer_whatsapp_validation_v1(org_a, '00000000-0000-4000-8000-0000000000c2', repeat('z', 40))->>'applied' = 'false',
    'comprovação de outro usuário');
  perform set_config('test.uid', '00000000-0000-4000-8000-000000000001', false);
  perform public.t_check(public.consume_customer_whatsapp_validation_v1(org_b, '00000000-0000-4000-8000-0000000000c3', repeat('z', 40))->>'applied' = 'false',
    'comprovação em outra empresa');
  -- pelo id do cadastro (entities), como no módulo Cadastros
  perform public.t_check(public.consume_customer_whatsapp_validation_v1(org_a, '00000000-0000-4000-8000-0000000000e2', repeat('z', 40))->>'applied' = 'true',
    'comprovação consumida');
  perform public.t_check(public.consume_customer_whatsapp_validation_v1(org_a, '00000000-0000-4000-8000-0000000000c2', repeat('z', 40))->>'applied' = 'false',
    'comprovação é de uso único');

  -- telas de consulta (lote): só os pares validados, por cliente ou cadastro, dentro da empresa
  perform public.t_check((select count(*) = 2 from public.customer_whatsapp_validated_numbers_v1(org_a,
    array['00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000e2',
      '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c1']::uuid[],
    array['5511977776666', '(11) 97777-6666', '5511911111111', '5511977776666'])), 'lote devolve só o validado');
  perform public.t_check(not exists (select 1 from public.customer_whatsapp_validated_numbers_v1(org_b,
    array['00000000-0000-4000-8000-0000000000c2']::uuid[], array['5511977776666'])), 'lote isolado por empresa');
  begin
    perform public.customer_whatsapp_validated_numbers_v1(org_a, array[cust], array[]::text[]);
    raise exception 'FALHOU: lote com listas desalinhadas';
  exception when invalid_parameter_value then null;
  end;

  -- sem permissão
  perform set_config('test.uid', '00000000-0000-4000-8000-0000000000ff', false);
  begin
    perform public.customer_whatsapp_validated_numbers_v1(org_a, array[cust], array[phone]);
    raise exception 'FALHOU: lote sem permissão';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.customer_whatsapp_validation_status_v1(org_a, cust, phone);
    raise exception 'FALHOU: situação sem permissão';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.consume_customer_whatsapp_validation_v1(org_a, cust, repeat('z', 40));
    raise exception 'FALHOU: consumo sem permissão';
  exception when insufficient_privilege then null;
  end;

  -- limpeza periódica
  perform public.t_age(interval '31 days');
  perform private.wa_validation_maintenance_v1();
  perform public.t_check(not exists (select 1 from public.customer_whatsapp_validation_challenges), 'retenção dos desafios');
  perform public.t_check(exists (select 1 from public.customer_whatsapp_validations where revoked_at is null), 'validação é preservada');
  perform public.t_check(not exists (select 1 from public.customer_whatsapp_validation_events where phone_last4 !~ '^[0-9]{4}$'), 'eventos só com final do número');

  perform set_config('test.uid', '00000000-0000-4000-8000-000000000001', false);
  -- trocar o número invalida só a validação: os demais dados do cliente permanecem
  update public.customers set whatsapp = '11966665555' where id = '00000000-0000-4000-8000-0000000000c2';
  perform public.t_check((select full_name = 'Cliente de teste' and organization_id = org_a
    from public.customers where id = '00000000-0000-4000-8000-0000000000c2'), 'demais dados preservados');
  perform public.t_check(not exists (select 1 from public.customer_whatsapp_validated_numbers_v1(org_a,
    array['00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c2']::uuid[],
    array['5511977776666', '5511966665555'])), 'número trocado perde a validação');
end $$;

-- O navegador não lê nem grava as tabelas e não executa o ciclo do código.
select public.t_check(not has_table_privilege(r.role, t.name, p.privilege), 'sem acesso direto: ' || r.role || ' ' || t.name || ' ' || p.privilege)
from (values ('anon'), ('authenticated')) r(role),
  (values ('public.customer_whatsapp_validations'), ('public.customer_whatsapp_validation_challenges'),
    ('public.customer_whatsapp_validation_events')) t(name),
  (values ('select'), ('insert'), ('update'), ('delete')) p(privilege);
select public.t_check(not has_function_privilege(r.role, f.signature, 'execute'), 'função interna fechada: ' || r.role || ' ' || f.signature)
from (values ('anon'), ('authenticated')) r(role),
  (values ('public.wa_validation_start_v1(uuid,uuid,uuid,uuid,uuid,text,text)'), ('public.wa_validation_mark_send_v1(uuid,uuid,text)'),
    ('public.wa_validation_verify_v1(uuid,uuid,uuid,uuid,text,text,text)'), ('public.wa_validation_cancel_v1(uuid,uuid,uuid)')) f(signature);
select public.t_check(not has_function_privilege('anon', 'public.consume_customer_whatsapp_validation_v1(uuid,uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.customer_whatsapp_validation_status_v1(uuid,uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.customer_whatsapp_validated_numbers_v1(uuid,uuid[],text[])', 'execute'), 'anon não consulta');

select public.t_clear();
