begin;
alter table public.fiscal_captured_documents
 add column fiscal_direction text not null default 'unknown' check(fiscal_direction in ('issued','received','both','other','unknown')),
 add column recipient_name text,
 add column direction_checked_at timestamptz;
-- A chave identifica o emitente, não prova que terceiros sejam destinatários.
update public.fiscal_captured_documents set fiscal_direction='issued'
 where document_type in ('nfe','nfce') and fiscal_key~'^[0-9]{44}$'
 and substring(fiscal_key from 21 for 2)=case document_type when 'nfe' then '55' else '65' end
 and substring(fiscal_key from 7 for 14)=cnpj;
update public.fiscal_captured_documents set fiscal_direction='other',direction_checked_at=now()
 where document_type in ('eventonfe','eventocte');
create index fiscal_capture_direction_page_idx on public.fiscal_captured_documents(organization_id,binding_id,fiscal_direction,issued_date_key desc,id);
create index fiscal_capture_direction_pending_idx on public.fiscal_captured_documents(binding_id,document_type,captured_at,id) where direction_checked_at is null;
-- Credential follows the existing internal worker pattern. No client grants.
create table private.fiscal_capture_worker_credentials (
 singleton boolean primary key default true check(singleton),
 token text not null check(length(token)=64)
);
alter table private.fiscal_capture_worker_credentials enable row level security;
revoke all on private.fiscal_capture_worker_credentials from public,anon,authenticated,service_role;
insert into private.fiscal_capture_worker_credentials(token) values(replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''));
create function public.verify_fiscal_capture_worker_token(p_token text)
returns boolean language sql security definer set search_path='' as $$
 select coalesce(length(p_token)=64 and exists(select 1 from private.fiscal_capture_worker_credentials where token=p_token),false);
$$;
revoke all on function public.verify_fiscal_capture_worker_token(text) from public,anon,authenticated;
grant execute on function public.verify_fiscal_capture_worker_token(text) to service_role;
create table private.fiscal_capture_schedule (
 binding_id uuid not null references public.fiscal_organization_bindings(id) on delete cascade,
 document_type text not null check(document_type in ('nfe','nfce','nfse','cte','eventonfe','eventocte')),
 last_attempt_at timestamptz,
 next_attempt_at timestamptz not null default now(),
 last_success_at timestamptz,
 empty_runs integer not null default 0,
 failures integer not null default 0,
 last_processed integer not null default 0,
 last_classified integer not null default 0,
 last_status text not null default 'waiting',
 primary key(binding_id,document_type)
);
alter table private.fiscal_capture_schedule enable row level security;
revoke all on private.fiscal_capture_schedule from public,anon,authenticated,service_role;
-- A single lease per binding covers both manual and scheduled imports.
create table private.fiscal_capture_leases (
 binding_id uuid primary key references public.fiscal_organization_bindings(id) on delete cascade,
 lease_token uuid not null, expires_at timestamptz not null
);
alter table private.fiscal_capture_leases enable row level security;
revoke all on private.fiscal_capture_leases from public,anon,authenticated,service_role;
create function public.fiscal_capture_claim(p_binding uuid,p_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.fiscal_organization_bindings where id=p_binding and is_enabled and sync_enabled) then return false; end if;
 insert into private.fiscal_capture_leases(binding_id,lease_token,expires_at)
 values(p_binding,p_token,now()+interval '3 minutes')
 on conflict(binding_id) do update set lease_token=excluded.lease_token,expires_at=excluded.expires_at
 where private.fiscal_capture_leases.expires_at<=now();
 return found;
end $$;
create function public.fiscal_capture_release(p_binding uuid,p_token uuid)
returns void language sql security definer set search_path='' as $$
 delete from private.fiscal_capture_leases where binding_id=p_binding and lease_token=p_token;
$$;
create function public.fiscal_capture_report(p_binding uuid,p_type text,p_token uuid,p_processed integer,p_classified integer,p_more boolean,p_failed boolean,p_backlog boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from private.fiscal_capture_leases where binding_id=p_binding and lease_token=p_token and expires_at>now()) then return; end if;
 update private.fiscal_capture_schedule set
  last_success_at=case when p_failed then last_success_at else now() end,
  failures=case when p_failed then least(failures+1,10) else 0 end,
  empty_runs=case when p_failed then empty_runs when p_processed=0 then least(empty_runs+1,10) else 0 end,
  last_processed=greatest(p_processed,0),last_classified=greatest(p_classified,0),
  last_status=case when p_failed then 'error' when p_more or p_backlog then 'backlog' else 'ok' end,
  next_attempt_at=now()+make_interval(mins=>case when p_failed then least(120,15*(1<<least(failures,3))) when p_more or p_backlog then 2 when p_processed=0 and empty_runs>=2 then 30 else 15 end)
 where binding_id=p_binding and document_type=p_type;
end $$;
revoke all on function public.fiscal_capture_claim(uuid,uuid),public.fiscal_capture_release(uuid,uuid),public.fiscal_capture_report(uuid,text,uuid,integer,integer,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.fiscal_capture_claim(uuid,uuid),public.fiscal_capture_release(uuid,uuid),public.fiscal_capture_report(uuid,text,uuid,integer,integer,boolean,boolean,boolean) to service_role;
create function private.dispatch_fiscal_capture_worker()
returns void language plpgsql security definer set search_path='' as $$
declare job private.fiscal_capture_schedule%rowtype; token_value text;
begin
 if not exists(select 1 from pg_extension where extname='pg_net') then return; end if;
 insert into private.fiscal_capture_schedule(binding_id,document_type)
 select b.id,t.model from public.fiscal_organization_bindings b
 cross join (values ('nfe'),('nfce'),('nfse'),('cte'),('eventonfe'),('eventocte')) t(model)
 join public.organizations o on o.id=b.organization_id and o.status='active'
 join public.organization_modules m on m.organization_id=o.id and m.module_key='fiscal' and m.is_enabled
 join public.fiscal_provider_accounts a on a.id=b.account_id and a.is_active and a.inventory_verified_at is not null
 where b.is_enabled and b.sync_enabled
 on conflict do nothing;
 select s.* into job from private.fiscal_capture_schedule s
 join public.fiscal_organization_bindings b on b.id=s.binding_id and b.is_enabled and b.sync_enabled
 join public.organizations o on o.id=b.organization_id and o.status='active'
 join public.organization_modules m on m.organization_id=o.id and m.module_key='fiscal' and m.is_enabled
 join public.fiscal_provider_accounts a on a.id=b.account_id and a.is_active and a.inventory_verified_at is not null
 where s.next_attempt_at<=now()
 and not exists(select 1 from private.fiscal_capture_leases l where l.binding_id=s.binding_id and l.expires_at>now())
 order by s.next_attempt_at,s.binding_id,s.document_type limit 1 for update of s skip locked;
 if not found then return; end if;
 select token into token_value from private.fiscal_capture_worker_credentials where singleton;
 update private.fiscal_capture_schedule set last_attempt_at=now(),next_attempt_at=now()+interval '15 minutes',last_status='dispatched' where binding_id=job.binding_id and document_type=job.document_type;
 execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 60000)'
 using 'https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/fiscal-capture-worker',
 jsonb_build_object('Content-Type','application/json','x-fiscal-worker-key',token_value),
 jsonb_build_object('bindingId',job.binding_id,'type',job.document_type);
end $$;
revoke all on function private.dispatch_fiscal_capture_worker() from public,anon,authenticated,service_role;
-- Existing CRM installations already use these extensions; don't install them silently.
do $$begin
 if exists(select 1 from pg_extension where extname='pg_cron') and exists(select 1 from pg_extension where extname='pg_net') then
 perform cron.schedule('fiscal-capture-worker','* * * * *','select private.dispatch_fiscal_capture_worker();');
 -- Enable only after worker and read API are deployed and verified.
 perform cron.alter_job((select jobid from cron.job where jobname='fiscal-capture-worker'),active:=false);
 else raise notice 'Fiscal capture scheduler requires pg_cron and pg_net';
 end if;
end $$;
commit;
