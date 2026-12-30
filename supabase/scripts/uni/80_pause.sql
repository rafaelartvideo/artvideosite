-- Desliga o Uni na Artvideo imediatamente. Preserva conversas, consumo, licença e concessões.
-- Religar é rodar 10_enable_artvideo.sql (não usar UPDATE direto: ele dispara o gatilho dos gestores).
-- Desligamento global, para qualquer empresa: update public.system_modules set is_active=false where key='uni';
update public.organization_modules om set is_enabled=false, updated_at=now()
 from public.organizations o
 where o.id=om.organization_id and o.slug='artvideo' and om.module_key='uni';
