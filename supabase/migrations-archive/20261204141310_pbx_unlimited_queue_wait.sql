-- Zero means no overall wait deadline; existing queues retain their settings.
alter table public.pbx_agents add column if not exists unlimited_queue_wait_ready boolean not null default false;
alter table public.pbx_queues drop constraint pbx_queues_max_wait_seconds_check;
alter table public.pbx_queues add constraint pbx_queues_max_wait_seconds_check check (max_wait_seconds=0 or max_wait_seconds between 30 and 300);
create function private.pbx_unlimited_queue_wait_ready(p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select bool_and(a.unlimited_queue_wait_ready) from public.pbx_agents a where a.organization_id=p_org and a.enabled),false)
 and (select auth.uid()) is not null and private.pbx_has_permission(p_org,'pbx.manage');
$$;
revoke all on function private.pbx_unlimited_queue_wait_ready(uuid) from public,anon,authenticated;
grant execute on function private.pbx_unlimited_queue_wait_ready(uuid) to authenticated;
create function public.pbx_unlimited_queue_wait_ready(p_org uuid) returns boolean
language sql stable set search_path='' as $$ select private.pbx_unlimited_queue_wait_ready(p_org); $$;
revoke all on function public.pbx_unlimited_queue_wait_ready(uuid) from public,anon,authenticated;
grant execute on function public.pbx_unlimited_queue_wait_ready(uuid) to authenticated;
do $migration$
declare body text:=pg_get_functiondef('private.pbx_save_queue(uuid,uuid,text,integer,text,integer,integer,boolean,uuid[])'::regprocedure);
begin
 if strpos(body,'p_max_wait_seconds not between 30 and 300')=0 then raise exception 'Unexpected queue validator';end if;
 body:=replace(body,'p_max_wait_seconds not between 30 and 300','(p_max_wait_seconds<>0 and p_max_wait_seconds not between 30 and 300)');
 body:=replace(body,'  if exists(select 1 from public.pbx_extensions x','  if p_max_wait_seconds=0 and not private.pbx_unlimited_queue_wait_ready(p_organization_id) then raise exception ''Atualize o agente da central para usar espera ilimitada.'' using errcode=''23514''; end if;
  if exists(select 1 from public.pbx_extensions x');
 if strpos(body,'Atualize o agente da central')=0 then raise exception 'Missing compatibility guard';end if;
 execute body;
end $migration$;
