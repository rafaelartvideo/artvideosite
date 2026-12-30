-- Somente leitura. Rodar antes de aplicar as migrations do Uni.
-- Esperado antes da aplicação: objetos_uni = 0, modulo_uni = ausente, artvideo = 1, gatilho_gestor = 1,
-- gatilho_permissoes = O.
select 'objetos_uni' as item,
 ((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'uni\_%')
 +(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'uni\_%'))::text as valor
union all select 'modulo_uni', coalesce((select 'presente, ativo='||is_active::text from public.system_modules where key='uni'),'ausente')
union all select 'permissoes_uni', (select count(*) from public.permissions where key like 'uni.%')::text
union all select 'artvideo', (select count(*) from public.organizations where slug='artvideo' and status='active' and settings->>'is_artvideo_tenant'='true')::text
union all select 'gatilho_gestor', (select count(*) from pg_trigger where tgrelid='public.organization_modules'::regclass and tgname='grant_permissions_to_gestors_on_module_activation' and tgenabled<>'D')::text
union all select 'gatilho_permissoes', coalesce((select tgenabled::text from pg_trigger where tgrelid='public.permissions'::regclass and tgname='grant_new_permissions_to_gestors'),'ausente')
union all select 'pg_cron', (select count(*) from pg_extension where extname='pg_cron')::text
union all select 'ultima_migration', (select max(version) from supabase_migrations.schema_migrations)
order by item;
