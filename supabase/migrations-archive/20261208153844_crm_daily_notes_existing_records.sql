begin;
create table public.crm_daily_notes (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 note_date date not null,
 content text,
 entity_record_id uuid references public.entity_records(id) on delete cascade,
 order_history_note_id uuid references public.service_order_history_notes(id) on delete cascade,
 color text not null default 'yellow' check(color in ('yellow','blue','green','pink','purple','gray')),
 pinned boolean not null default false,
 completed boolean not null default false,
 x integer check(x between 0 and 10000),
 y integer check(y between 0 and 10000),
 width integer not null default 280 check(width between 220 and 640),
 height integer not null default 200 check(height between 140 and 640),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check ((entity_record_id is null and order_history_note_id is null and content is not null and char_length(btrim(content)) between 1 and 2000)
 or (content is null and num_nonnulls(entity_record_id,order_history_note_id)=1)),
 check(not completed or not pinned)
);
create index crm_daily_notes_day_idx on public.crm_daily_notes(organization_id,owner_id,note_date,created_at desc);
create index crm_daily_notes_pinned_idx on public.crm_daily_notes(organization_id,owner_id) where pinned and not completed;
create unique index crm_daily_notes_entity_record_idx on public.crm_daily_notes(entity_record_id) where entity_record_id is not null;
create unique index crm_daily_notes_order_record_idx on public.crm_daily_notes(order_history_note_id) where order_history_note_id is not null;
alter table public.crm_daily_notes enable row level security;
revoke all on public.crm_daily_notes from public,anon,authenticated;
grant select,insert,delete on public.crm_daily_notes to authenticated;
grant update(note_date,content,color,pinned,completed,x,y,width,height) on public.crm_daily_notes to authenticated;
create policy daily_notes_read on public.crm_daily_notes for select to authenticated using (
 owner_id=(select auth.uid()) and private.is_organization_member(organization_id)
 and (entity_record_id is null or exists(select 1 from public.entity_records r where r.id=entity_record_id and r.organization_id=crm_daily_notes.organization_id))
 and (order_history_note_id is null or exists(select 1 from public.service_order_history_notes n where n.id=order_history_note_id and n.organization_id=crm_daily_notes.organization_id)));
create policy daily_notes_insert on public.crm_daily_notes for insert to authenticated with check (
 owner_id=(select auth.uid()) and private.is_organization_member(organization_id)
 and (entity_record_id is null or exists(select 1 from public.entity_records r where r.id=entity_record_id and r.organization_id=crm_daily_notes.organization_id and r.created_by=(select auth.uid())))
 and (order_history_note_id is null or exists(select 1 from public.service_order_history_notes n where n.id=order_history_note_id and n.organization_id=crm_daily_notes.organization_id and n.author_id=(select auth.uid()))));
create policy daily_notes_update on public.crm_daily_notes for update to authenticated using (
 owner_id=(select auth.uid()) and private.is_organization_member(organization_id)
 and (entity_record_id is null or exists(select 1 from public.entity_records r where r.id=entity_record_id and r.organization_id=crm_daily_notes.organization_id))
 and (order_history_note_id is null or exists(select 1 from public.service_order_history_notes n where n.id=order_history_note_id and n.organization_id=crm_daily_notes.organization_id)))
 with check (owner_id=(select auth.uid()) and private.is_organization_member(organization_id));
create policy daily_notes_delete on public.crm_daily_notes for delete to authenticated using(owner_id=(select auth.uid()) and private.is_organization_member(organization_id));
create function private.touch_crm_daily_note() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at=now(); return new; end $$;
revoke all on function private.touch_crm_daily_note() from public,anon,authenticated;
create trigger touch_crm_daily_note before update on public.crm_daily_notes for each row execute function private.touch_crm_daily_note();
-- Both inserts succeed together, or neither succeeds. Existing record RLS is enforced.
create function public.create_crm_daily_note_v1(p_organization_id uuid,p_note_date date,p_content text,p_color text,p_pinned boolean,p_entity_id uuid default null,p_order_id uuid default null)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_id uuid; v_entity_record uuid; v_order_note uuid;
begin
 if auth.uid() is null or not private.is_organization_member(p_organization_id) then raise exception 'Sem acesso à empresa.' using errcode='42501'; end if;
 if p_note_date is null or p_content is null or char_length(btrim(p_content)) not between 1 and 2000 or num_nonnulls(p_entity_id,p_order_id)>1 then raise exception 'Nota inválida.' using errcode='22023'; end if;
 if p_entity_id is not null then
  insert into public.entity_records(organization_id,entity_id,created_by,record_type,title,content)
  values(p_organization_id,p_entity_id,auth.uid(),'note','Nota do dia',btrim(p_content)) returning id into v_entity_record;
 elsif p_order_id is not null then
  if not exists(select 1 from public.service_orders o where o.id=p_order_id and o.organization_id=p_organization_id) then raise exception 'OS indisponível nesta empresa.' using errcode='42501'; end if;
  insert into public.service_order_history_notes(organization_id,service_order_id,author_id,content)
  values(p_organization_id,p_order_id,auth.uid(),btrim(p_content)) returning id into v_order_note;
 end if;
 insert into public.crm_daily_notes(organization_id,note_date,content,entity_record_id,order_history_note_id,color,pinned)
 values(p_organization_id,p_note_date,case when v_entity_record is null and v_order_note is null then btrim(p_content) else null end,v_entity_record,v_order_note,p_color,p_pinned)
 returning id into v_id;
 return v_id;
end $$;
revoke all on function public.create_crm_daily_note_v1(uuid,date,text,text,boolean,uuid,uuid) from public,anon;
grant execute on function public.create_crm_daily_note_v1(uuid,date,text,text,boolean,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;