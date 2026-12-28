-- Piloto de voz: somente a Artvideo e somente a pessoa informada. Exige a migration 20261229010000.
-- Editar o e-mail numa CÓPIA fora do repositório. Não concede permissão nem altera cargos e não muda o
-- orçamento: confere que continua em US$ 5 e, se não estiver, aborta tudo.
begin;
do $$
declare
 pessoa text := 'EMAIL_DO_GESTOR';
 org uuid; quem uuid; regras jsonb; recursos text[] := array['realtime_voice','read_aloud','voice_transcript']; recurso text;
begin
 select id into strict org from public.organizations
  where slug='artvideo' and status='active' and settings->>'is_artvideo_tenant'='true';
 select m.user_id into quem from auth.users u
  join public.organization_members m on m.user_id=u.id and m.organization_id=org and m.status='active'
  where lower(u.email)=lower(btrim(pessoa));
 if quem is null then raise exception 'Não é membro ativo da Artvideo'; end if;
 select company_rules into regras from public.uni_agent_entitlements where organization_id=org and monthly_budget_usd=5 for update;
 if not found then raise exception 'Licença ausente ou orçamento diferente de US$ 5: nada foi alterado'; end if;
 -- Lista presente significa "somente estes": os três recursos ficam restritos a essa pessoa.
 regras := coalesce(regras,'{}'::jsonb)||jsonb_build_object('users',coalesce(regras->'users','{}'::jsonb));
 foreach recurso in array recursos loop
  regras := jsonb_set(regras,array['users',recurso],jsonb_build_array(quem::text));
 end loop;
 update public.uni_agent_entitlements set
  features=features||'{"realtime_voice":true,"read_aloud":true,"voice_transcript":true}'::jsonb,
  company_rules=regras,
  voice_monthly_minutes=10,voice_max_session_seconds=600,voice_max_idle_seconds=60,voice_max_concurrent=1,
  allow_advanced=false,allow_web_search=false,updated_at=now()
  where organization_id=org;
end $$;
commit;
