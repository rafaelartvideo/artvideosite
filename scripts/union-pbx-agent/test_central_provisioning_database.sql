-- Executar somente em PostgreSQL descartável, depois da migração de provisionamento.
-- Todas as linhas sintéticas são revertidas ao final. Nenhuma ação real de PABX.
\set ON_ERROR_STOP on
begin;
do $$ begin
 if coalesce(current_setting('pbx.disposable',true),'')<>'true' then raise exception 'Somente em cluster descartavel.'; end if;
end $$;

-- Auxiliares do teste (somente nesta transação).
create function pg_temp.expect_err(p_sql text,p_state text,p_label text) returns void language plpgsql as $$
declare v_state text;
begin
 begin execute p_sql; exception when others then get stacked diagnostics v_state=returned_sqlstate;
  if v_state<>p_state then raise exception '% : esperado %, obtido % (%)',p_label,p_state,v_state,sqlerrm; end if; return; end;
 raise exception '% : deveria ter falhado com %',p_label,p_state;
end $$;
create function pg_temp.as_user(p_user uuid) returns void language sql as $$
 select set_config('request.jwt.claim.sub',coalesce(p_user::text,''),true);
$$;
create function pg_temp.key(p_seed text) returns text language sql as $$
 select encode(sha256(convert_to(p_seed,'UTF8')),'base64');
$$;
create function pg_temp.token_hash(p_token text) returns text language sql as $$
 select encode(sha256(convert_to(p_token,'UTF8')),'hex');
$$;

insert into auth.users values ('10000000-0000-4000-8000-000000000002') on conflict do nothing;
insert into public.profiles(id) values ('10000000-0000-4000-8000-000000000002') on conflict do nothing;

do $$
declare
 admin_id uuid:='10000000-0000-4000-8000-000000000001'; other_id uuid:='10000000-0000-4000-8000-000000000002';
 platform_org uuid:=gen_random_uuid(); org_a uuid:=gen_random_uuid(); org_b uuid:=gen_random_uuid(); org_c uuid:=gen_random_uuid(); org_off uuid:=gen_random_uuid();
 reg jsonb; vps1 uuid; vps2 uuid; token text; res jsonb; job_a uuid; job_b uuid; claim jsonb; agent_a uuid; agent_a2 uuid;
 key_a text:=pg_temp.key('empresa-a'); n int; r record;
begin
 insert into public.organizations(id,name,slug,settings) values
  (platform_org,'Plataforma','plat-'||replace(platform_org::text,'-',''),jsonb_build_object('is_platform_operator','true')),
  (org_a,'Empresa A','a-'||replace(org_a::text,'-',''),'{}'::jsonb),(org_b,'Empresa B','b-'||replace(org_b::text,'-',''),'{}'::jsonb),
  (org_c,'Empresa C','c-'||replace(org_c::text,'-',''),'{}'::jsonb),(org_off,'Empresa sem modulo','o-'||replace(org_off::text,'-',''),'{}'::jsonb);
 insert into public.organization_members(organization_id,user_id,status) values (platform_org,admin_id,'active'),(org_a,other_id,'active');
 insert into public.organization_modules(organization_id,module_key,is_enabled) values (org_a,'pbx',true),(org_b,'pbx',true),(org_c,'pbx',true)
 on conflict (organization_id,module_key) do update set is_enabled=true;

 -- 1) Sem permissão: usuário comum, anônimo e sem sessão não administram a infraestrutura.
 perform pg_temp.as_user(other_id);
 perform pg_temp.expect_err('select public.pbx_vps_register(''VPS teste'')','42501','usuario comum registra VPS');
 perform pg_temp.expect_err(format('select public.pbx_central_request(%L,''provision'',''chave-qualquer'')',org_a),'42501','usuario comum ativa central');
 perform pg_temp.expect_err('select public.pbx_platform_infrastructure()','42501','usuario comum le infraestrutura');
 perform pg_temp.as_user(null);
 perform pg_temp.expect_err('select public.pbx_vps_register(''VPS teste'')','42501','sem sessao registra VPS');

 -- 2) Administrador registra a VPS; token é guardado apenas como hash e vale uma vez.
 perform pg_temp.as_user(admin_id);
 reg:=public.pbx_vps_register('VPS principal'); vps1:=(reg->>'vps_id')::uuid; token:=reg->>'enrollment_token';
 if token !~ '^uwpv1_' then raise exception 'token em formato inesperado'; end if;
 if exists(select 1 from public.pbx_vps_enrollments where token_hash=token) then raise exception 'token em claro armazenado'; end if;
 perform pg_temp.expect_err(format('select public.pbx_vps_enroll(%L,%L)',pg_temp.token_hash('token-errado'),pg_temp.key('vps1')),'28000','token invalido');
 perform pg_temp.expect_err(format('select public.pbx_vps_enroll(%L,%L)',pg_temp.token_hash(token),'curta'),'23514','chave invalida');
 perform public.pbx_vps_enroll(pg_temp.token_hash(token),pg_temp.key('vps1'),'1.0');
 perform pg_temp.expect_err(format('select public.pbx_vps_enroll(%L,%L)',pg_temp.token_hash(token),pg_temp.key('vps1')),'28000','reuso do token');
 perform pg_temp.expect_err('select public.pbx_vps_register(''VPS principal'')','23505','registrar VPS ja inscrita');

 -- 3) Elegibilidade: módulo comercial desligado e central da plataforma não são provisionados.
 perform pg_temp.expect_err(format('select public.pbx_central_request(%L,''provision'',''chave-sem-modulo'')',org_off),'55000','modulo desligado');
 perform pg_temp.expect_err(format('select public.pbx_central_request(%L,''provision'',''chave-plataforma'')',platform_org),'55000','central da plataforma');
 perform pg_temp.expect_err(format('select public.pbx_central_request(%L,''restart'',''chave-restart-1'')',org_a),'55000','operacao em central nao ativada');

 -- 4) Ativação: job único por empresa, idempotente, e outra operação é recusada enquanto ativa.
 res:=public.pbx_central_request(org_a,'provision','ativar-empresa-a-001'); job_a:=(res->>'job_id')::uuid;
 if (res->>'reused')::boolean then raise exception 'primeiro pedido nao deveria ser reutilizado'; end if;
 res:=public.pbx_central_request(org_a,'provision','ativar-empresa-a-001');
 if (res->>'job_id')::uuid<>job_a or not (res->>'reused')::boolean then raise exception 'pedido repetido duplicou o job'; end if;
 res:=public.pbx_central_request(org_a,'provision','ativar-empresa-a-002');
 if (res->>'job_id')::uuid<>job_a then raise exception 'outra chave duplicou a operacao em andamento'; end if;
 perform pg_temp.expect_err(format('select public.pbx_central_request(%L,''suspend'',''suspender-a-0001'')',org_a),'55P03','outra operacao durante a ativacao');
 perform pg_temp.expect_err(format($q$insert into public.pbx_provisioning_jobs(organization_id,vps_id,kind,idempotency_key) values(%L,%L,'restart','duplicado-concorrente')$q$,org_a,vps1),'23505','segundo job ativo na mesma empresa');
 select count(*) into n from public.pbx_provisioning_steps where job_id=job_a;
 if n<>6 then raise exception 'ativacao deveria ter 6 etapas, tem %',n; end if;

 -- 5) A VPS reivindica; outra VPS não enxerga nem altera o job.
 reg:=public.pbx_vps_register('VPS secundaria'); vps2:=(reg->>'vps_id')::uuid;
 perform public.pbx_vps_enroll(pg_temp.token_hash(reg->>'enrollment_token'),pg_temp.key('vps2'),'1.0');
 if public.pbx_vps_claim_job(vps2) is not null then raise exception 'VPS errada reivindicou o job'; end if;
 claim:=public.pbx_vps_claim_job(vps1);
 if (claim->>'id')::uuid<>job_a or claim->>'organization_id'<>org_a::text then raise exception 'job reivindicado incorreto'; end if;
 if public.pbx_vps_claim_job(vps1) is not null then raise exception 'segunda reivindicacao simultanea na mesma VPS'; end if;
 if public.pbx_vps_report_step(vps2,job_a,'prepare','done') then raise exception 'VPS errada alterou etapa'; end if;
 if not public.pbx_vps_report_step(vps1,job_a,'prepare','done','Preparado') then raise exception 'etapa nao registrada'; end if;
 perform pg_temp.expect_err(format('select public.pbx_vps_report_step(%L,%L,%L,%L)',vps1,job_a,'inexistente','done'),'22023','etapa desconhecida');
 perform pg_temp.expect_err(format('select public.pbx_vps_register_agent(%L,%L,%L)',vps2,job_a,pg_temp.key('a1')),'42501','registro por outra VPS');

 -- 6) Registro do agente: idempotente, sem trocar chave existente, sem acesso cruzado.
 agent_a:=public.pbx_vps_register_agent(vps1,job_a,pg_temp.key('a1'));
 agent_a2:=public.pbx_vps_register_agent(vps1,job_a,pg_temp.key('a1'));
 if agent_a<>agent_a2 then raise exception 'registro repetido criou outro agente'; end if;
 perform pg_temp.expect_err(format('select public.pbx_vps_register_agent(%L,%L,%L)',vps1,job_a,pg_temp.key('a2')),'23505','chave diferente para agente ativo');
 if (select organization_id from public.pbx_agents where id=agent_a)<>org_a then raise exception 'agente em outra empresa'; end if;
 if (public.pbx_vps_agent_ready(vps1,job_a)->>'ready')::boolean then raise exception 'agente nao admitido nao pode estar pronto'; end if;

 -- 7) Falha com nova tentativa e esgotamento; a empresa B não é afetada.
 res:=public.pbx_vps_finish_job(vps1,job_a,false,'Falha temporaria',true);
 if res->>'final'<>'retry' then raise exception 'esperava retry, obteve %',res; end if;
 if (select status from public.pbx_provisioning_jobs where id=job_a)<>'queued' then raise exception 'job deveria voltar a fila'; end if;
 update public.pbx_provisioning_jobs set next_attempt_at=now() where id=job_a;
 perform public.pbx_vps_claim_job(vps1); perform public.pbx_vps_finish_job(vps1,job_a,false,'Falha temporaria',true);
 update public.pbx_provisioning_jobs set next_attempt_at=now() where id=job_a;
 perform public.pbx_vps_claim_job(vps1);
 res:=public.pbx_vps_finish_job(vps1,job_a,false,'Falha definitiva',true);
 if res->>'final'<>'failed' then raise exception 'esperava falha final apos esgotar tentativas'; end if;
 if (select status from public.pbx_centrals where organization_id=org_a)<>'failed' then raise exception 'central deveria estar em falha'; end if;
 if exists(select 1 from public.pbx_centrals where organization_id=org_b) then raise exception 'falha de A afetou B'; end if;

 -- 8) Nova tentativa depois da falha reutiliza o agente já autorizado e conclui.
 res:=public.pbx_central_request(org_a,'provision','ativar-empresa-a-003'); job_a:=(res->>'job_id')::uuid;
 claim:=public.pbx_vps_claim_job(vps1);
 if (claim->>'id')::uuid<>job_a then raise exception 'reativacao nao reivindicada'; end if;
 if public.pbx_vps_register_agent(vps1,job_a,pg_temp.key('a1'))<>agent_a then raise exception 'reprovisionamento trocou o agente'; end if;
 res:=public.pbx_vps_finish_job(vps1,job_a,true);
 if res->>'final'<>'succeeded' or (select status from public.pbx_centrals where organization_id=org_a)<>'active' then raise exception 'ativacao nao concluida'; end if;
 res:=public.pbx_central_request(org_a,'provision','ativar-empresa-a-004');
 if not coalesce((res->>'already_active')::boolean,false) then raise exception 'central ativa deveria responder already_active'; end if;

 -- 9) Empresa B é independente de A: job próprio, mesmo VPS, uma operação por vez na VPS.
 res:=public.pbx_central_request(org_b,'provision','ativar-empresa-b-001'); job_b:=(res->>'job_id')::uuid;
 if job_b=job_a then raise exception 'empresas compartilharam job'; end if;
 -- A balanceamento enviou B à VPS com menos centrais (a secundária); aqui a movemos para a VPS 1 para testar a serialização.
 if (select vps_id from public.pbx_centrals where organization_id=org_b)<>vps2 then raise exception 'balanceamento deveria preferir a VPS com menos centrais'; end if;
 update public.pbx_centrals set vps_id=vps1 where organization_id=org_b;
 update public.pbx_provisioning_jobs set vps_id=vps1,lease_expires_at=now()+interval '5 minutes',status='running',attempt=1 where id=job_b;
 res:=public.pbx_central_request(org_a,'restart','reiniciar-a-0001'); job_a:=(res->>'job_id')::uuid;
 if public.pbx_vps_claim_job(vps1) is not null then raise exception 'VPS executou duas operacoes ao mesmo tempo'; end if;
 -- Lease vencido da B: o batimento devolve à fila sem perder a operação.
 update public.pbx_provisioning_jobs set lease_expires_at=now()-interval '1 minute' where id=job_b;
 perform public.pbx_vps_heartbeat(vps1,jsonb_build_object('metrics',jsonb_build_object('cpu_percent',10)));
 if (select status from public.pbx_provisioning_jobs where id=job_b)<>'queued' then raise exception 'lease vencido nao recuperado'; end if;
 update public.pbx_provisioning_jobs set status='cancelled',finished_at=now() where id in (job_a,job_b);
 update public.pbx_centrals set status='failed' where organization_id=org_b;

 -- 10) Suspensão e reativação afetam só a empresa A; revogação exige chave nova.
 res:=public.pbx_central_request(org_a,'suspend','suspender-a-0002'); job_a:=(res->>'job_id')::uuid;
 perform public.pbx_vps_claim_job(vps1); perform public.pbx_vps_finish_job(vps1,job_a,true);
 if (select enabled from public.pbx_agents where id=agent_a) then raise exception 'agente suspenso continua habilitado'; end if;
 if (select status from public.pbx_centrals where organization_id=org_a)<>'suspended' then raise exception 'central nao suspensa'; end if;
 perform pg_temp.expect_err(format('select public.pbx_central_request(%L,''provision'',''reativar-sem-resume'')',org_a),'55000','provisionar central suspensa');
 res:=public.pbx_central_request(org_a,'resume','reativar-a-0001'); job_a:=(res->>'job_id')::uuid;
 perform public.pbx_vps_claim_job(vps1); perform public.pbx_vps_finish_job(vps1,job_a,true);
 if not (select enabled from public.pbx_agents where id=agent_a) or (select status from public.pbx_centrals where organization_id=org_a)<>'active' then raise exception 'reativacao falhou'; end if;
 res:=public.pbx_central_request(org_a,'rotate_key','rotacionar-a-001'); job_a:=(res->>'job_id')::uuid;
 perform public.pbx_vps_claim_job(vps1);
 perform public.pbx_vps_stage_agent_key(vps1,job_a,pg_temp.key('a-nova'));
 if (select next_public_key from public.pbx_agents where id=agent_a)<>pg_temp.key('a-nova') or (select public_key from public.pbx_agents where id=agent_a)<>pg_temp.key('a1') then
  raise exception 'rotacao deve manter a chave atual ate a nova assinar'; end if;
 perform public.pbx_vps_finish_job(vps1,job_a,true);
 res:=public.pbx_central_request(org_a,'revoke','revogar-a-00001'); job_a:=(res->>'job_id')::uuid;
 perform public.pbx_vps_claim_job(vps1); perform public.pbx_vps_finish_job(vps1,job_a,true);
 select * into r from public.pbx_centrals where organization_id=org_a;
 if r.status<>'revoked' or not r.fresh_key_required or r.agent_id is not null then raise exception 'revogacao incompleta'; end if;
 if (public.pbx_central_progress(org_a)->>'status')<>'not_activated' then raise exception 'central revogada deve aparecer como nao ativada'; end if;
 res:=public.pbx_central_request(org_a,'provision','ativar-empresa-a-005');
 if not (select (params->>'fresh_key')::boolean from public.pbx_provisioning_jobs where id=(res->>'job_id')::uuid) then raise exception 'nova ativacao apos revogacao deve exigir chave nova'; end if;
 update public.pbx_provisioning_jobs set status='cancelled',finished_at=now() where id=(res->>'job_id')::uuid;

 -- 11) Central já existente (Artvideo): adotada sem alterar chave, credenciais nem estado do agente.
 insert into public.pbx_agents(id,organization_id,label,public_key,enabled,last_sequence,protocol_version,profile_id,profile_context)
 values (gen_random_uuid(),org_c,'Existente',pg_temp.key('existente'),true,41,3,org_c,'uwi-'||replace(org_c::text,'-',''));
 perform public.pbx_vps_heartbeat(vps1,jsonb_build_object('observed',jsonb_build_array(
  jsonb_build_object('organization_id',org_c,'service','active'),
  jsonb_build_object('organization_id',org_off,'service','active'))));
 select * into r from public.pbx_centrals where organization_id=org_c;
 if r.source is distinct from 'adopted' or r.status<>'active' or r.vps_id<>vps1 then raise exception 'central existente nao foi adotada'; end if;
 if exists(select 1 from public.pbx_centrals where organization_id=org_off) then raise exception 'perfil sem agente habilitado nao deve ser adotado'; end if;
 select * into r from public.pbx_agents where organization_id=org_c;
 if r.public_key<>pg_temp.key('existente') or r.last_sequence<>41 or not r.enabled then raise exception 'adocao alterou o agente existente'; end if;
 perform pg_temp.expect_err(format('select public.pbx_central_request(%L,''rotate_key'',''rotacionar-c-001'')',org_c),'55000','rotacionar central adotada');
 perform pg_temp.expect_err(format('select public.pbx_central_request(%L,''revoke'',''revogar-c-000001'')',org_c),'55000','revogar central adotada');
end $$;

-- Reprovisionar central ativa e adotada devolve already_active sem criar job.
do $$
declare org_c uuid:=(select organization_id from public.pbx_centrals where source='adopted' limit 1); res jsonb; admin_id uuid:='10000000-0000-4000-8000-000000000001';
begin
 perform pg_temp.as_user(admin_id);
 res:=public.pbx_central_request(org_c,'provision','reprovisionar-c-002');
 if not coalesce((res->>'already_active')::boolean,false) then raise exception 'central adotada ativa nao pode ser reprovisionada'; end if;
 if exists(select 1 from public.pbx_provisioning_jobs where organization_id=org_c) then raise exception 'job criado para central adotada'; end if;
end $$;

-- 12) Auditoria imutável, inclusive para service_role.
do $$ begin
 if (select count(*) from public.pbx_provisioning_audit)<10 then raise exception 'auditoria vazia'; end if;
 perform pg_temp.expect_err('update public.pbx_provisioning_audit set action=''x''','42501','alterar auditoria');
 perform pg_temp.expect_err('delete from public.pbx_provisioning_audit','42501','apagar auditoria');
 perform pg_temp.expect_err('truncate public.pbx_provisioning_audit','42501','truncar auditoria');
 if exists(select 1 from public.pbx_provisioning_audit where detail::text ~* '(private|BEGIN)' or action ~* 'secret') then raise exception 'auditoria com dado sensivel'; end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name in ('pbx_vps_hosts','pbx_vps_enrollments','pbx_centrals','pbx_provisioning_jobs','pbx_provisioning_steps','pbx_provisioning_audit') and column_name ~ 'private_key|secret|password') then
  raise exception 'coluna de segredo nas tabelas de provisionamento'; end if;
end $$;

-- 13) Privilégios: anon/authenticated não leem tabelas nem executam funções de serviço; service_role não executa as do CRM.
set local role authenticated;
do $$ begin
 perform pg_temp.expect_err('select * from public.pbx_centrals','42501','authenticated le pbx_centrals');
 perform pg_temp.expect_err('select * from public.pbx_vps_hosts','42501','authenticated le pbx_vps_hosts');
 perform pg_temp.expect_err('select * from public.pbx_provisioning_audit','42501','authenticated le auditoria');
 perform pg_temp.expect_err('select public.pbx_vps_claim_job(gen_random_uuid())','42501','authenticated executa claim');
 perform pg_temp.expect_err('select private.pbx_pick_vps()','42501','authenticated executa helper privado');
end $$;
reset role;
set local role anon;
do $$ begin
 perform pg_temp.expect_err('select public.pbx_central_progress(gen_random_uuid())','42501','anon executa RPC do CRM');
 perform pg_temp.expect_err('select * from public.pbx_provisioning_jobs','42501','anon le jobs');
end $$;
reset role;
set local role service_role;
do $$ begin
 perform pg_temp.expect_err('select public.pbx_vps_register(''x'')','42501','service_role executa RPC do CRM');
 perform pg_temp.expect_err('select * from public.pbx_central_progress(gen_random_uuid())','42501','service_role le progresso do CRM');
end $$;
reset role;

-- 14) Resumo para empresa comum esconde detalhe técnico; administrador vê.
do $$
declare org_a uuid:=(select organization_id from public.organization_members where user_id='10000000-0000-4000-8000-000000000002' limit 1); r jsonb;
begin
 update public.pbx_centrals set last_error='detalhe interno' where organization_id=org_a;
 perform pg_temp.as_user('10000000-0000-4000-8000-000000000002');
 r:=public.pbx_central_progress(org_a);
 if r->>'organization_id'<>org_a::text then raise exception 'progresso da propria empresa deveria ser legivel'; end if;
 if r->>'error' is not null then raise exception 'membro comum nao deve ver detalhe do erro'; end if;
 perform pg_temp.expect_err(format('select public.pbx_central_progress(%L)',gen_random_uuid()),'42501','progresso de empresa alheia');
end $$;

rollback;
