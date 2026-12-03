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
 primary key(binding_id,document_type)
);
alter table private.fiscal_capture_schedule enable row level security;
revoke all on private.fiscal_capture_schedule from public,anon,authenticated,service_role;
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
 where (s.last_attempt_at is null or s.last_attempt_at<now()-interval '5 minutes')
 order by s.last_attempt_at nulls first,s.binding_id,s.document_type limit 1 for update of s skip locked;
 if not found then return; end if;
 select token into token_value from private.fiscal_capture_worker_credentials where singleton;
 update private.fiscal_capture_schedule set last_attempt_at=now() where binding_id=job.binding_id and document_type=job.document_type;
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
 else raise notice 'Fiscal capture scheduler requires pg_cron and pg_net';
 end if;
end $$;
commit;
