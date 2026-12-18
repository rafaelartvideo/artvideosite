alter table public.organization_company_settings add column if not exists require_forwarded_quote_before_contact boolean not null default false;
insert into public.permissions(key,label,description,module_name,sort_order) values
('orders.quote_contact.override','Contatar cliente antes do orçamento','Permite enviar mensagens pelos modais da OS antes de preencher e encaminhar o orçamento, sem conceder permissões adicionais de WhatsApp.','Ordens de Serviço — Desbloqueio',1395)
on conflict(key) do nothing;
insert into public.role_permissions(role_id,permission_id)
select r.id,p.id from public.roles r cross join public.permissions p
where p.key='orders.quote_contact.override' and lower(btrim(r.name)) in ('gestor','gestor do sistema')
on conflict do nothing;
update public.organization_company_settings c set require_forwarded_quote_before_contact=true
from public.organizations o where o.id=c.organization_id and coalesce((o.settings->>'is_artvideo_tenant')::boolean,false);
