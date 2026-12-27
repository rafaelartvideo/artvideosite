-- Histórico de migrations registrado no banco (versão e nome), para o teste de adoção.
select json_agg(json_build_object('v', version, 'n', name) order by version) as r
from supabase_migrations.schema_migrations
