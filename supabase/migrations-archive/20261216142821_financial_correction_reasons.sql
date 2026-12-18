begin;
create table if not exists public.financial_correction_reasons (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 reason text not null check (reason=btrim(reason) and char_length(reason) between 3 and 200),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 primary key(organization_id,reason)
);
create unique index if not exists financial_correction_reasons_normalized_uidx on public.financial_correction_reasons(organization_id,lower(reason));
alter table public.financial_correction_reasons enable row level security;
revoke all on public.financial_correction_reasons from public,anon,authenticated;
grant select on public.financial_correction_reasons to authenticated;
grant insert(organization_id,reason) on public.financial_correction_reasons to authenticated;
drop policy if exists financial_correction_reasons_select on public.financial_correction_reasons;
create policy financial_correction_reasons_select on public.financial_correction_reasons for select to authenticated using(private.can_access_finance(organization_id,'finance.settlements.create') and (private.can_access_finance(organization_id,'finance.receivables.edit') or private.can_access_finance(organization_id,'finance.payables.edit')));
drop policy if exists financial_correction_reasons_insert on public.financial_correction_reasons;
create policy financial_correction_reasons_insert on public.financial_correction_reasons for insert to authenticated with check(created_by=auth.uid() and private.can_access_finance(organization_id,'finance.settlements.create') and (private.can_access_finance(organization_id,'finance.receivables.edit') or private.can_access_finance(organization_id,'finance.payables.edit')));
commit;