begin;
create function private.dispatch_fiscal_pending_status_worker()
returns void language plpgsql security definer set search_path='' as $$
declare target uuid; token_value text;
begin
 select b.id into target from public.fiscal_organization_bindings b
 join public.organizations o on o.id=b.organization_id and o.status='active'
 join public.organization_modules m on m.organization_id=o.id and m.module_key='fiscal' and m.is_enabled
 join public.fiscal_provider_accounts a on a.id=b.account_id and a.is_active and a.inventory_verified_at is not null
 where b.is_enabled and b.sync_enabled
 and not exists(select 1 from private.fiscal_capture_leases l where l.binding_id=b.id and l.expires_at>now())
 and (exists(select 1 from public.fiscal_goods_production_operations d where d.binding_id=b.id and d.organization_id=b.organization_id and d.account_id=b.account_id and d.state in ('issuing','queued','processing','awaiting_confirmation','issue_uncertain') and d.remote_id is not null and d.issue_requested_at is not null and d.updated_at<now()-interval '2 minutes' and (d.status_checked_at is null or d.status_checked_at<now()-interval '10 minutes'))
 or exists(select 1 from public.fiscal_nfse_production_drafts d where d.binding_id=b.id and d.organization_id=b.organization_id and d.account_id=b.account_id and d.state in ('issuing','queued','processing','awaiting_confirmation','issue_uncertain') and d.remote_id is not null and d.issue_requested_at is not null and d.updated_at<now()-interval '2 minutes' and (d.status_checked_at is null or d.status_checked_at<now()-interval '10 minutes')))
 order by b.id limit 1;
 if not found then return; end if;
 select token into token_value from private.fiscal_capture_worker_credentials where singleton;
 perform net.http_post(url:='https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/fiscal-capture-worker',headers:=jsonb_build_object('Content-Type','application/json','x-fiscal-worker-key',token_value),body:=jsonb_build_object('bindingId',target,'type','pending'),timeout_milliseconds:=60000);
end $$;
revoke all on function private.dispatch_fiscal_pending_status_worker() from public,anon,authenticated,service_role;
select cron.schedule('fiscal-pending-status-worker','*/2 * * * *','select private.dispatch_fiscal_pending_status_worker();');
select cron.alter_job((select jobid from cron.job where jobname='fiscal-pending-status-worker'),active:=false);
commit;
;
