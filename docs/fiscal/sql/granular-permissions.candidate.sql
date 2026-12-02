-- Preserve existing role grants and explicit individual allow/deny overrides.
-- Legacy prerequisites remain mandatory during the transition.
begin;
insert into public.permissions(key,label,description,module_name,sort_order) values
('fiscal.drafts.create','Criar rascunhos fiscais','Criar rascunhos fiscais conforme o vínculo e a autorização fiscal da empresa','Fiscal',5340),
('fiscal.drafts.edit','Editar rascunhos fiscais','Editar rascunhos fiscais conforme o vínculo e a autorização fiscal da empresa','Fiscal',5341),
('fiscal.drafts.discard','Descartar rascunhos fiscais','Descartar rascunhos fiscais conforme o vínculo e a autorização fiscal da empresa','Fiscal',5342),
('fiscal.issue.product','Emitir nota de produto','Emitir nota de produto conforme o vínculo e a autorização fiscal da empresa','Fiscal',5343),
('fiscal.issue.service','Emitir nota de serviço','Emitir nota de serviço conforme o vínculo e a autorização fiscal da empresa','Fiscal',5344),
('fiscal.events.cancel','Cancelar notas fiscais','Cancelar notas fiscais conforme o vínculo e a autorização fiscal da empresa','Fiscal',5345),
('fiscal.events.correct','Emitir carta de correção','Emitir carta de correção conforme o vínculo e a autorização fiscal da empresa','Fiscal',5346),
('fiscal.recovery.manage','Recuperar emissões fiscais','Recuperar emissões fiscais conforme o vínculo e a autorização fiscal da empresa','Fiscal',5347)
on conflict(key) do nothing;
with mapping(child,parent) as (values ('fiscal.drafts.create','fiscal.drafts.manage'),('fiscal.drafts.edit','fiscal.drafts.manage'),('fiscal.drafts.discard','fiscal.drafts.manage'),('fiscal.issue.product','fiscal.homologation.issue'),('fiscal.issue.service','fiscal.homologation.issue'),('fiscal.events.cancel','fiscal.homologation.events'),('fiscal.events.correct','fiscal.homologation.events'),('fiscal.recovery.manage','fiscal.homologation.issue'))
insert into public.role_permissions(role_id,permission_id)
select distinct rp.role_id,c.id from mapping m join public.permissions p on p.key=m.parent join public.permissions c on c.key=m.child join public.role_permissions rp on rp.permission_id=p.id
on conflict do nothing;
with mapping(child,parent) as (values ('fiscal.drafts.create','fiscal.drafts.manage'),('fiscal.drafts.edit','fiscal.drafts.manage'),('fiscal.drafts.discard','fiscal.drafts.manage'),('fiscal.issue.product','fiscal.homologation.issue'),('fiscal.issue.service','fiscal.homologation.issue'),('fiscal.events.cancel','fiscal.homologation.events'),('fiscal.events.correct','fiscal.homologation.events'),('fiscal.recovery.manage','fiscal.homologation.issue'))
insert into public.user_permission_overrides(organization_id,user_id,permission_id,is_allowed,created_by)
select distinct u.organization_id,u.user_id,c.id,u.is_allowed,u.created_by from mapping m join public.permissions p on p.key=m.parent join public.permissions c on c.key=m.child join public.user_permission_overrides u on u.permission_id=p.id
on conflict do nothing;
commit;
