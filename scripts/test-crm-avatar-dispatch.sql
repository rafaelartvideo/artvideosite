-- Run in a disposable PostgreSQL 17 database. No HTTP requests are sent.
\set ON_ERROR_STOP on
begin;
create schema private;
create schema net;
create table private.crm_avatar_sync_control(singleton boolean, token text, enabled boolean, last_seed_at timestamptz);
create table private.crm_avatar_sync_queue(next_at timestamptz, lease_until timestamptz);
create table net.requests(id bigint generated always as identity);
create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
returns bigint language sql as $$
  insert into net.requests default values returning id;
$$;

create function private.dispatch_crm_avatar_sync()
returns void language plpgsql security definer set search_path='' as $$
declare tok text;
begin
 select token into tok from private.crm_avatar_sync_control where singleton and enabled;
 if tok is null then return; end if;
 perform net.http_post(url:='https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/union-whatsapp-avatar-worker',headers:=jsonb_build_object('Content-Type','application/json','x-avatar-worker-key',tok),body:='{}'::jsonb,timeout_milliseconds:=60000);
end $$;

insert into private.crm_avatar_sync_control values(true, 'test-key', true, now());
select private.dispatch_crm_avatar_sync();
do $$begin
  if (select count(*) from net.requests) <> 1 then raise exception 'baseline should dispatch while idle'; end if;
end$$;

\ir ../supabase/migrations-archive/20261208215520_crm_avatar_dispatch_skip_idle.sql
select private.dispatch_crm_avatar_sync();
insert into private.crm_avatar_sync_queue values(now() + interval '1 minute', null), (now(), now() + interval '1 minute');
select private.dispatch_crm_avatar_sync();
do $$begin
  if (select count(*) from net.requests) <> 1 then raise exception 'idle, future and leased work should not dispatch'; end if;
end$$;
insert into private.crm_avatar_sync_queue values(now(), null);
select private.dispatch_crm_avatar_sync();
update private.crm_avatar_sync_queue set next_at=now() + interval '1 minute';
update private.crm_avatar_sync_control set last_seed_at=now()-interval '11 minutes';
select private.dispatch_crm_avatar_sync();
update private.crm_avatar_sync_control set last_seed_at=null;
select private.dispatch_crm_avatar_sync();
update private.crm_avatar_sync_control set enabled=false;
select private.dispatch_crm_avatar_sync();
do $$begin
  if (select count(*) from net.requests) <> 4 then
    raise exception 'due work, seed discovery and the disabled switch must keep their behavior';
  end if;
end$$;
rollback;
