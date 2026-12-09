begin;
-- Store the resolved display identity separately from provider data. CRM names
-- remain subject to customers.view; the public fallback never grants CRM access.
create table public.union_whatsapp_resolved_names (
  conversation_id uuid not null references public.union_whatsapp_conversations(id) on delete cascade,
  audience text not null check(audience in ('inbox','crm')),
  name text not null check(length(btrim(name)) between 1 and 160),
  source text not null check(source in ('manual','crm','device','imported','profile','conversation','phone')),
  customer_id uuid,
  updated_at timestamptz not null default now(),
  primary key(conversation_id,audience),
  check ((audience='crm')=(source='crm')),
  check ((source='crm')=(customer_id is not null))
);
alter table public.union_whatsapp_resolved_names enable row level security;
revoke all on public.union_whatsapp_resolved_names from public,anon,authenticated;
grant select on public.union_whatsapp_resolved_names to authenticated;
grant select,insert,update,delete on public.union_whatsapp_resolved_names to service_role;
create policy union_whatsapp_resolved_names_read on public.union_whatsapp_resolved_names
for select to authenticated using (
  exists (select 1 from public.union_whatsapp_conversations c
    where c.id=conversation_id and (audience='inbox' or
      private.has_effective_organization_permission(c.organization_id,'customers.view')))
);
create function private.wa_name_national(p text) returns text
language sql immutable strict set search_path=pg_catalog as $$
  select case when length(d) in (12,13) and left(d,2)='55' then substring(d from 3) else d end
  from (select regexp_replace(p,'[^0-9]','','g') d) s
$$;
create function private.wa_name_phone_group(p text) returns text
language sql immutable strict set search_path=pg_catalog,private as $$
  select case when n ~ '^[1-9][0-9][0-9]{8,9}$' then left(n,2)||right(n,8) end
  from (select private.wa_name_national(p) n) s
$$;
-- Exact match wins; only the same ninth-digit alternatives as the original
-- CRM resolver are allowed, and tied customers are never picked arbitrarily.
create function private.wa_name_crm(p_org uuid,p_phone text)
returns table(customer_id uuid,name text)
language sql stable set search_path=pg_catalog,public,private as $$
  with n as (select private.wa_name_national(p_phone) as national),
  variants as (
    select national,0 priority from n where national ~ '^[1-9][0-9][0-9]{8,9}$'
    union all select left(national,2)||substring(national from 4),1 from n
      where national ~ '^[1-9][0-9]9[6-9][0-9]{7}$'
    union all select left(national,2)||'9'||substring(national from 3),1 from n
      where national ~ '^[1-9][0-9][6-9][0-9]{7}$'
  ), matches as (
    select c.id,coalesce(nullif(btrim(c.full_name),''),nullif(btrim(c.trade_name),''),
      nullif(btrim(c.legal_name),''),'Cliente') name,min(v.priority) priority
    from public.customers c join variants v on
      private.wa_name_national(c.whatsapp)=v.national or private.wa_name_national(c.phone)=v.national
    where c.organization_id=p_org group by c.id,c.full_name,c.trade_name,c.legal_name
  ), best as (select * from matches where priority=(select min(priority) from matches))
  select id,name from best where (select count(*) from best)=1
$$;
create function private.wa_refresh_resolved_name(p_id uuid,p_notify boolean default false)
returns void language plpgsql security definer set search_path=pg_catalog,public,private as $$
declare c public.union_whatsapp_conversations%rowtype;
  k public.union_whatsapp_contacts%rowtype;
  crm record; public_name text; public_source text; changed boolean:=false; affected integer;
begin
  select * into c from public.union_whatsapp_conversations where id=p_id;
  if not found then return; end if;
  select * into k from public.union_whatsapp_contacts where organization_id=c.organization_id
    and channel_id=c.channel_id and account_phone=c.account_phone and chat_jid=c.chat_jid;
  if nullif(btrim(k.display_name),'') is not null then public_name:=k.display_name; public_source:='manual';
  elsif nullif(btrim(k.device_name),'') is not null then public_name:=k.device_name; public_source:='device';
  elsif k.wuzapi_verified_saved and nullif(btrim(k.imported_name),'') is not null then public_name:=k.imported_name; public_source:='imported';
  elsif nullif(btrim(k.profile_name),'') is not null then public_name:=k.profile_name; public_source:='profile';
  elsif nullif(btrim(c.contact_name),'') is not null and c.contact_name<>'Contato WhatsApp'
    and (c.contact_name !~ '^[+0-9 ()-]+
    then public_name:=c.contact_name; public_source:='conversation';
  else public_name:=coalesce(nullif(btrim(c.contact_phone),''),'Contato WhatsApp'); public_source:='phone';
  end if;
  insert into public.union_whatsapp_resolved_names(conversation_id,audience,name,source)
  values(c.id,'inbox',left(btrim(public_name),160),public_source)
  on conflict(conversation_id,audience) do update set name=excluded.name,source=excluded.source,updated_at=now()
    where (union_whatsapp_resolved_names.name,union_whatsapp_resolved_names.source)
      is distinct from (excluded.name,excluded.source);
  get diagnostics affected=row_count; changed:=affected>0;
  select * into crm from private.wa_name_crm(c.organization_id,c.contact_phone) where public_source<>'manual';
  if public_source<>'manual' and crm.customer_id is not null then
    insert into public.union_whatsapp_resolved_names(conversation_id,audience,name,source,customer_id)
    values(c.id,'crm',left(btrim(crm.name),160),'crm',crm.customer_id)
    on conflict(conversation_id,audience) do update set name=excluded.name,customer_id=excluded.customer_id,updated_at=now()
      where (union_whatsapp_resolved_names.name,union_whatsapp_resolved_names.customer_id)
        is distinct from (excluded.name,excluded.customer_id);
  else
    delete from public.union_whatsapp_resolved_names where conversation_id=c.id and audience='crm';
  end if;
  get diagnostics affected=row_count; changed:=changed or affected>0;
  if p_notify and changed then
    update public.union_whatsapp_conversations set updated_at=now() where id=c.id;
  end if;
end $$;
create function private.wa_resolved_conversation_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,private as $$
begin
  if tg_op='INSERT' then perform private.wa_refresh_resolved_name(new.id);
  elsif (new.organization_id,new.channel_id,new.account_phone,new.chat_jid,new.contact_phone,new.contact_name)
      is distinct from (old.organization_id,old.channel_id,old.account_phone,old.chat_jid,old.contact_phone,old.contact_name)
    then perform private.wa_refresh_resolved_name(new.id);
  end if;
  return new;
end $$;
create trigger wa_resolved_conversation_event after insert or update of organization_id,channel_id,account_phone,chat_jid,contact_phone,contact_name
on public.union_whatsapp_conversations for each row execute function private.wa_resolved_conversation_event();
create function private.wa_resolved_contact_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,private as $$
declare v uuid;
begin
  if tg_op='UPDATE' and (new.organization_id,new.channel_id,new.account_phone,new.chat_jid,new.display_name,new.device_name,new.imported_name,new.profile_name,new.wuzapi_verified_saved)
      is not distinct from (old.organization_id,old.channel_id,old.account_phone,old.chat_jid,old.display_name,old.device_name,old.imported_name,old.profile_name,old.wuzapi_verified_saved) then return new; end if;
  if tg_op<>'DELETE' then
    for v in select id from public.union_whatsapp_conversations where organization_id=new.organization_id and channel_id=new.channel_id and account_phone=new.account_phone and chat_jid=new.chat_jid
    loop perform private.wa_refresh_resolved_name(v,true); end loop;
  end if;
  if tg_op='DELETE' or (tg_op='UPDATE' and (old.organization_id,old.channel_id,old.account_phone,old.chat_jid) is distinct from (new.organization_id,new.channel_id,new.account_phone,new.chat_jid)) then
    for v in select id from public.union_whatsapp_conversations where organization_id=old.organization_id and channel_id=old.channel_id and account_phone=old.account_phone and chat_jid=old.chat_jid
    loop perform private.wa_refresh_resolved_name(v,true); end loop;
  end if;
  return null;
end $$;
create trigger wa_resolved_contact_event after insert or update of organization_id,channel_id,account_phone,chat_jid,display_name,device_name,imported_name,profile_name,wuzapi_verified_saved or delete
on public.union_whatsapp_contacts for each row execute function private.wa_resolved_contact_event();
create index wa_resolved_conversation_phone_group_idx on public.union_whatsapp_conversations(organization_id,private.wa_name_phone_group(contact_phone));
create function private.wa_resolved_customer_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,private as $$
declare v uuid; org uuid; groups text[]:='{}';
begin
  if tg_op='UPDATE' and (new.full_name,new.trade_name,new.legal_name,new.phone,new.whatsapp)
    is not distinct from (old.full_name,old.trade_name,old.legal_name,old.phone,old.whatsapp) then return new; end if;
  if tg_op<>'DELETE' then
    org:=new.organization_id; groups:=array[private.wa_name_phone_group(new.phone),private.wa_name_phone_group(new.whatsapp)];
  end if;
  if tg_op<>'INSERT' then
    org:=old.organization_id; groups:=groups||array[private.wa_name_phone_group(old.phone),private.wa_name_phone_group(old.whatsapp)];
  end if;
  for v in select id from public.union_whatsapp_conversations where organization_id=org
    and private.wa_name_phone_group(contact_phone)=any(groups)
  loop perform private.wa_refresh_resolved_name(v,true); end loop;
  return null;
end $$;
create trigger wa_resolved_customer_event after insert or update of full_name,trade_name,legal_name,phone,whatsapp or delete
on public.customers for each row execute function private.wa_resolved_customer_event();
revoke all on function private.wa_refresh_resolved_name(uuid,boolean),private.wa_resolved_conversation_event(),private.wa_resolved_contact_event(),private.wa_resolved_customer_event(),private.wa_name_crm(uuid,text) from public,anon,authenticated;
-- The migration is additive; existing source names, conversations and messages are retained.
do $$ declare v uuid; begin
  for v in select id from public.union_whatsapp_conversations order by id
  loop perform private.wa_refresh_resolved_name(v); end loop;
end $$;
notify pgrst,'reload schema';
commit;
 or regexp_replace(c.contact_name,'[^0-9]','','g') is distinct from regexp_replace(coalesce(c.contact_phone,''),'[^0-9]','','g'))
    then public_name:=c.contact_name; public_source:='conversation';
  else public_name:=coalesce(nullif(btrim(c.contact_phone),''),'Contato WhatsApp'); public_source:='phone';
  end if;
  insert into public.union_whatsapp_resolved_names(conversation_id,audience,name,source)
  values(c.id,'inbox',left(btrim(public_name),160),public_source)
  on conflict(conversation_id,audience) do update set name=excluded.name,source=excluded.source,updated_at=now()
    where (union_whatsapp_resolved_names.name,union_whatsapp_resolved_names.source)
      is distinct from (excluded.name,excluded.source);
  get diagnostics affected=row_count; changed:=affected>0;
  select * into crm from private.wa_name_crm(c.organization_id,c.contact_phone) where public_source<>'manual';
  if public_source<>'manual' and crm.customer_id is not null then
    insert into public.union_whatsapp_resolved_names(conversation_id,audience,name,source,customer_id)
    values(c.id,'crm',left(btrim(crm.name),160),'crm',crm.customer_id)
    on conflict(conversation_id,audience) do update set name=excluded.name,customer_id=excluded.customer_id,updated_at=now()
      where (union_whatsapp_resolved_names.name,union_whatsapp_resolved_names.customer_id)
        is distinct from (excluded.name,excluded.customer_id);
  else
    delete from public.union_whatsapp_resolved_names where conversation_id=c.id and audience='crm';
  end if;
  get diagnostics affected=row_count; changed:=changed or affected>0;
  if p_notify and changed then
    update public.union_whatsapp_conversations set updated_at=now() where id=c.id;
  end if;
end $$;
create function private.wa_resolved_conversation_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,private as $$
begin
  if tg_op='INSERT' then perform private.wa_refresh_resolved_name(new.id);
  elsif (new.organization_id,new.channel_id,new.account_phone,new.chat_jid,new.contact_phone,new.contact_name)
      is distinct from (old.organization_id,old.channel_id,old.account_phone,old.chat_jid,old.contact_phone,old.contact_name)
    then perform private.wa_refresh_resolved_name(new.id);
  end if;
  return new;
end $$;
create trigger wa_resolved_conversation_event after insert or update of organization_id,channel_id,account_phone,chat_jid,contact_phone,contact_name
on public.union_whatsapp_conversations for each row execute function private.wa_resolved_conversation_event();
create function private.wa_resolved_contact_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,private as $$
declare v uuid;
begin
  if tg_op='UPDATE' and (new.organization_id,new.channel_id,new.account_phone,new.chat_jid,new.display_name,new.device_name,new.imported_name,new.profile_name,new.wuzapi_verified_saved)
      is not distinct from (old.organization_id,old.channel_id,old.account_phone,old.chat_jid,old.display_name,old.device_name,old.imported_name,old.profile_name,old.wuzapi_verified_saved) then return new; end if;
  if tg_op<>'DELETE' then
    for v in select id from public.union_whatsapp_conversations where organization_id=new.organization_id and channel_id=new.channel_id and account_phone=new.account_phone and chat_jid=new.chat_jid
    loop perform private.wa_refresh_resolved_name(v,true); end loop;
  end if;
  if tg_op='DELETE' or (tg_op='UPDATE' and (old.organization_id,old.channel_id,old.account_phone,old.chat_jid) is distinct from (new.organization_id,new.channel_id,new.account_phone,new.chat_jid)) then
    for v in select id from public.union_whatsapp_conversations where organization_id=old.organization_id and channel_id=old.channel_id and account_phone=old.account_phone and chat_jid=old.chat_jid
    loop perform private.wa_refresh_resolved_name(v,true); end loop;
  end if;
  return null;
end $$;
create trigger wa_resolved_contact_event after insert or update of organization_id,channel_id,account_phone,chat_jid,display_name,device_name,imported_name,profile_name,wuzapi_verified_saved or delete
on public.union_whatsapp_contacts for each row execute function private.wa_resolved_contact_event();
create index wa_resolved_conversation_phone_group_idx on public.union_whatsapp_conversations(organization_id,private.wa_name_phone_group(contact_phone));
create function private.wa_resolved_customer_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,private as $$
declare v uuid; org uuid; groups text[]:='{}';
begin
  if tg_op='UPDATE' and (new.full_name,new.trade_name,new.legal_name,new.phone,new.whatsapp)
    is not distinct from (old.full_name,old.trade_name,old.legal_name,old.phone,old.whatsapp) then return new; end if;
  if tg_op<>'DELETE' then
    org:=new.organization_id; groups:=array[private.wa_name_phone_group(new.phone),private.wa_name_phone_group(new.whatsapp)];
  end if;
  if tg_op<>'INSERT' then
    org:=old.organization_id; groups:=groups||array[private.wa_name_phone_group(old.phone),private.wa_name_phone_group(old.whatsapp)];
  end if;
  for v in select id from public.union_whatsapp_conversations where organization_id=org
    and private.wa_name_phone_group(contact_phone)=any(groups)
  loop perform private.wa_refresh_resolved_name(v,true); end loop;
  return null;
end $$;
create trigger wa_resolved_customer_event after insert or update of full_name,trade_name,legal_name,phone,whatsapp or delete
on public.customers for each row execute function private.wa_resolved_customer_event();
revoke all on function private.wa_refresh_resolved_name(uuid,boolean),private.wa_resolved_conversation_event(),private.wa_resolved_contact_event(),private.wa_resolved_customer_event(),private.wa_name_crm(uuid,text) from public,anon,authenticated;
-- The migration is additive; existing source names, conversations and messages are retained.
do $$ declare v uuid; begin
  for v in select id from public.union_whatsapp_conversations order by id
  loop perform private.wa_refresh_resolved_name(v); end loop;
end $$;
notify pgrst,'reload schema';
commit;
