-- Concede o Uni a pessoas específicas da Artvideo (concessão individual, sem alterar cargos).
-- Editar as duas listas numa CÓPIA fora do repositório: e-mails não são versionados.
-- gestores: uni.use, uni.knowledge.read, uni.knowledge.manage, uni.usage.view
-- usuarios: uni.use, uni.knowledge.read
begin;
do $$
declare
 gestores text[] := array['EMAIL_DO_GESTOR'];
 usuarios text[] := array[]::text[];
 org uuid; person record; member uuid; keys text[];
begin
 select id into strict org from public.organizations
  where slug='artvideo' and status='active' and settings->>'is_artvideo_tenant'='true';
 for person in
  select lower(btrim(e)) as email, true as manager from unnest(gestores) e
  union all select lower(btrim(e)), false from unnest(usuarios) e
 loop
  select m.user_id into member from auth.users u
   join public.organization_members m on m.user_id=u.id and m.organization_id=org and m.status='active'
   where lower(u.email)=person.email;
  if member is null then raise exception 'Não é membro ativo da Artvideo: %', person.email; end if;
  keys := case when person.manager
   then array['uni.use','uni.knowledge.read','uni.knowledge.manage','uni.usage.view']
   else array['uni.use','uni.knowledge.read'] end;
  insert into public.user_permission_overrides(organization_id,user_id,permission_id,is_allowed)
   select org,member,p.id,true from public.permissions p where p.key=any(keys)
   on conflict (organization_id,user_id,permission_id) do update set is_allowed=true;
 end loop;
end $$;
commit;
