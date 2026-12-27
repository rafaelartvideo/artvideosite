-- Adoção do baseline no histórico de produção. NÃO altera o schema: só a tabela de histórico.
-- Executar SOMENTE com autorização específica, depois do backup lógico externo e da checagem
-- de deriva (docs/audits/2026-12-18-migration-baseline.md). Tudo numa transação.
begin;
create table supabase_migrations.schema_migrations_pre_baseline as table supabase_migrations.schema_migrations;
do $$
begin
  if (select count(*) from supabase_migrations.schema_migrations_pre_baseline)
     <> (select count(*) from supabase_migrations.schema_migrations) then
    raise exception 'cópia do histórico incompleta';
  end if;
end $$;
delete from supabase_migrations.schema_migrations where version <> '20261218150000';
insert into supabase_migrations.schema_migrations (version, name, statements)
values ('20261218150000', 'production_baseline', array['-- baseline registrado sem execução; ver docs/audits/2026-12-18-migration-baseline.md'])
on conflict (version) do nothing;
commit;
