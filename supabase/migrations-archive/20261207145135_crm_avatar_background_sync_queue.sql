begin;
create table private.crm_avatar_sync_control (
 singleton boolean primary key default true check(singleton),
 token text not null default (gen_random_uuid()::text||gen_random_uuid()::text),
 enabled boolean not null default false,
 last_claim_at timestamptz,
 last_seed_at timestamptz
);
insert into private.crm_avatar_sync_control(singleton) values(true);
create table private.crm_avatar_sync_queue (
 organization_id uuid not null, channel_id uuid not null, account_phone text not null, chat_jid text not null,
 priority_at timestamptz not null, next_at timestamptz not null default now(), lease_until timestamptz, lease_id uuid,
 failures integer not null default 0, last_result text, last_processed_at timestamptz,
 primary key(organization_id,channel_id,account_phone,chat_jid)
);
create index crm_avatar_sync_due_idx on private.crm_avatar_sync_queue(next_at,priority_at desc);
alter table private.crm_avatar_sync_control enable row level security;
alter table private.crm_avatar_sync_queue enable row level security;
revoke all on private.crm_avatar_sync_control,private.crm_avatar_sync_queue from public,anon,authenticated,service_role;
create function private.seed_crm_avatar_sync()
returns void language plpgsql security invoker set search_path='' as $$
begin
 insert into private.crm_avatar_sync_queue(organization_id,channel_id,account_phone,chat_jid,priority_at,next_at)
 select d.organization_id,d.channel_id,d.account_phone,d.chat_jid,max(d.priority_at),
 coalesce(max(a.checked_at+case when a.storage_path is null then interval '1 day' else interval '7 days' end),now())
 from (
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,c.updated_at priority_at from public.union_whatsapp_contacts c
 union all
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,coalesce(c.last_message_at,c.updated_at) from public.union_whatsapp_conversations c
 ) d
 join public.whatsapp_channel_connections ch on ch.id=d.channel_id and ch.organization_id=d.organization_id and ch.phone=d.account_phone
 join public.organizations o on o.id=d.organization_id and o.status='active'
 left join public.union_whatsapp_avatar_cache a on a.organization_id=d.organization_id and a.channel_id=d.channel_id and a.account_phone=d.account_phone and a.chat_jid=d.chat_jid
 where ch.provider='wuzapi' and ch.state='connected' and ch.webhook_ready
 and d.chat_jid ~ '^[0-9]{5,20}@(lid|s[.]whatsapp[.]net|c[.]us)$'
 group by d.organization_id,d.channel_id,d.account_phone,d.chat_jid
 on conflict(organization_id,channel_id,account_phone,chat_jid) do update set priority_at=greatest(crm_avatar_sync_queue.priority_at,excluded.priority_at);
end $$;
revoke all on function private.seed_crm_avatar_sync() from public,anon,authenticated,service_role;
create function public.crm_avatar_sync_claim(p_token text)
returns table(organization_id uuid,channel_id uuid,account_phone text,chat_jid text,lease_id uuid)
language plpgsql security definer set search_path='' as $$
declare ctl private.crm_avatar_sync_control%rowtype;
begin
 select * into ctl from private.crm_avatar_sync_control where singleton for update;
 if not ctl.enabled or p_token is distinct from ctl.token then raise exception 'worker unauthorized' using errcode='42501'; end if;
 if ctl.last_claim_at>now()-interval '110 seconds' then return; end if;
 if ctl.last_seed_at is null or ctl.last_seed_at<now()-interval '10 minutes' then
 perform private.seed_crm_avatar_sync();
 update private.crm_avatar_sync_control set last_seed_at=now() where singleton;
 end if;
 return query with candidate as (
 select q.organization_id,q.channel_id,q.account_phone,q.chat_jid from private.crm_avatar_sync_queue q
 join public.whatsapp_channel_connections ch on ch.id=q.channel_id and ch.organization_id=q.organization_id and ch.phone=q.account_phone
 join public.organizations o on o.id=q.organization_id and o.status='active'
 where ch.provider='wuzapi' and ch.state='connected' and ch.webhook_ready
 and q.next_at<=now() and (q.lease_until is null or q.lease_until<=now())
 order by q.next_at,q.priority_at desc,q.chat_jid limit 1 for update of q skip locked
 ) update private.crm_avatar_sync_queue q set lease_id=gen_random_uuid(),lease_until=now()+interval '3 minutes'
 from candidate c where q.organization_id=c.organization_id and q.channel_id=c.channel_id and q.account_phone=c.account_phone and q.chat_jid=c.chat_jid
 returning q.organization_id,q.channel_id,q.account_phone,q.chat_jid,q.lease_id;
 if found then update private.crm_avatar_sync_control set last_claim_at=now() where singleton; end if;
end $$;
revoke all on function public.crm_avatar_sync_claim(text) from public,anon,authenticated;
grant execute on function public.crm_avatar_sync_claim(text) to service_role;
create function public.crm_avatar_sync_finish(p_token text,p_lease uuid,p_result text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from private.crm_avatar_sync_control where singleton and token=p_token) then raise exception 'worker unauthorized' using errcode='42501'; end if;
 if p_result not in ('saved','no_photo','retry') then raise exception 'invalid status'; end if;
 update private.crm_avatar_sync_queue q set
 failures=case when p_result='retry' then least(q.failures+1,10) else 0 end,
 next_at=now()+case p_result when 'saved' then interval '7 days' when 'no_photo' then interval '1 day'
 else make_interval(mins=>least(1440,15*(2^least(q.failures,6))::integer)) end,
 lease_id=null,lease_until=null,last_processed_at=now(),last_result=p_result
 where q.lease_id=p_lease;
 return found;
end $$;
revoke all on function public.crm_avatar_sync_finish(text,uuid,text) from public,anon,authenticated;
grant execute on function public.crm_avatar_sync_finish(text,uuid,text) to service_role;
create function private.dispatch_crm_avatar_sync()
returns void language plpgsql security definer set search_path='' as $$
declare tok text;
begin
 select token into tok from private.crm_avatar_sync_control where singleton and enabled;
 if tok is null then return; end if;
 perform net.http_post(url:='https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/union-whatsapp-avatar-worker',headers:=jsonb_build_object('Content-Type','application/json','x-avatar-worker-key',tok),body:='{}'::jsonb,timeout_milliseconds:=60000);
end $$;
revoke all on function private.dispatch_crm_avatar_sync() from public,anon,authenticated,service_role;
select private.seed_crm_avatar_sync();
select cron.schedule('union-whatsapp-avatar-sync','*/2 * * * *','select private.dispatch_crm_avatar_sync();');
commit;