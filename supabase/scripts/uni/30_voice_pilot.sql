-- Piloto de voz: somente a Artvideo e somente a pessoa que já tem o acesso individual ao Uni (uni.use).
-- Exige a migration 20261229010000. Não usa e-mail: a conta é identificada pelo vínculo da ativação e o
-- script aborta se houver nenhuma ou mais de uma. Não concede permissão, não altera cargos e não muda o
-- orçamento: confere que continua em US$ 5 e, se não estiver, aborta tudo.
begin;
do $$
declare
 org uuid; pessoas uuid[]; quem uuid; regras jsonb; recurso text;
 recursos text[] := array['realtime_voice','read_aloud','voice_transcript','image_analysis','document_analysis'];
begin
 select id into strict org from public.organizations
  where slug='artvideo' and status='active' and settings->>'is_artvideo_tenant'='true';
 select array_agg(distinct m.user_id) into pessoas
  from public.user_permission_overrides x
  join public.permissions p on p.id=x.permission_id and p.key='uni.use'
  join public.organization_members m on m.user_id=x.user_id and m.organization_id=x.organization_id and m.status='active'
  where x.organization_id=org and x.is_allowed;
 if coalesce(cardinality(pessoas),0)<>1 then
  raise exception 'Esperada exatamente uma pessoa com acesso individual ao Uni; encontradas %. Nada foi alterado',coalesce(cardinality(pessoas),0);
 end if;
 quem := pessoas[1];
 select company_rules into regras from public.uni_agent_entitlements where organization_id=org and monthly_budget_usd=5 for update;
 if not found then raise exception 'Licença ausente ou orçamento diferente de US$ 5: nada foi alterado'; end if;
 -- Lista presente significa "somente estes": os recursos ficam restritos a essa pessoa.
 regras := coalesce(regras,'{}'::jsonb)||jsonb_build_object('users',coalesce(regras->'users','{}'::jsonb));
 foreach recurso in array recursos loop
  regras := jsonb_set(regras,array['users',recurso],jsonb_build_array(quem::text));
 end loop;
 update public.uni_agent_entitlements set
  features=features||'{"chat_text":true,"dictation":true,"read_aloud":true,"realtime_voice":true,"voice_transcript":true,"image_analysis":true,"document_analysis":true}'::jsonb,
  company_rules=regras,
  voice_monthly_minutes=15,voice_max_session_seconds=600,voice_max_idle_seconds=60,voice_max_concurrent=1,
  allow_advanced=false,allow_web_search=false,updated_at=now()
  where organization_id=org;
end $$;
commit;
