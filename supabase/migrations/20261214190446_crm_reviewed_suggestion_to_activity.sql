begin;
alter table public.crm_customer_activities add column suggestion_key text check(suggestion_key is null or suggestion_key ~ '^[0-9a-f]{32}$');
create unique index crm_activity_suggestion_once on public.crm_customer_activities(organization_id,entity_id,suggestion_key) where suggestion_key is not null;
grant insert(suggestion_key) on public.crm_customer_activities to authenticated;
create function public.crm_create_suggested_activity(p_org uuid,p_entity uuid,p_kind text,p_label text)
returns table(activity_id uuid,created boolean)
language plpgsql security invoker set search_path='' as $$
declare item record; dedupe text; result uuid; title_text text;
begin
 if not private.crm_customer_relationship_allowed(p_org,p_entity,true) then raise exception 'Forbidden' using errcode='42501';end if;
 select * into item from public.crm_customer_purchase_profile(p_org,p_entity) p
 where p.kind=p_kind and p.label=p_label and ((p.kind='product' and p.operations>=2) or (p.kind in ('equipment','service') and p.last_operation<=now()-interval '180 days'));
 if not found then raise exception 'Sugestão indisponível ou desatualizada.' using errcode='23514';end if;
 dedupe:=md5(concat_ws('|',item.kind,item.label,extract(epoch from item.last_operation)::text));
 title_text:=left(case when item.kind='product' then 'Avaliar recompra: ' else 'Verificar necessidade: ' end||item.label,160);
 insert into public.crm_customer_activities(organization_id,entity_id,title,kind,due_at,suggestion_key)
 values(p_org,p_entity,title_text,'follow_up',now()+interval '1 day',dedupe)
 on conflict(organization_id,entity_id,suggestion_key) where suggestion_key is not null do nothing returning id into result;
 if result is not null then return query select result,true;return;end if;
 select a.id into result from public.crm_customer_activities a where a.organization_id=p_org and a.entity_id=p_entity and a.suggestion_key=dedupe;
 if result is not null then return query select result,false;end if;
end $$;
revoke all on function public.crm_create_suggested_activity(uuid,uuid,text,text) from public,anon;
grant execute on function public.crm_create_suggested_activity(uuid,uuid,text,text) to authenticated;
commit;