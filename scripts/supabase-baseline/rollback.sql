-- Rollback da adoção: devolve o histórico exatamente como estava. Não altera o schema.
begin;
do $$
begin
  if to_regclass('supabase_migrations.schema_migrations_pre_baseline') is null then
    raise exception 'cópia do histórico não encontrada; não prosseguir';
  end if;
end $$;
delete from supabase_migrations.schema_migrations;
insert into supabase_migrations.schema_migrations select * from supabase_migrations.schema_migrations_pre_baseline;
commit;
