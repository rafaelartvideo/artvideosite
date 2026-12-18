begin;
create table public.crm_manual_leads (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 name text not null check(char_length(btrim(name)) between 2 and 160),
 phone text not null default '' check(char_length(phone)<=32),
 interest text not null check(char_length(btrim(interest)) between 2 and 200),
 origin text not null default 'other' check(origin in ('whatsapp','phone','site','referral','store','other')),
 stage text not null default 'new' check(stage in ('new','qualified','proposal','negotiation','won','lost')),
 estimated_value numeric(14,2) check(estimated_value>=0),
 loss_reason text not null default '' check(char_length(loss_reason)<=500),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint crm_lead_loss_reason check(stage<>'lost' or char_length(btrim(loss_reason))>=2)
);
create index crm_manual_leads_stage_idx on public.crm_manual_leads(organization_id,stage,updated_at desc,id);
create index crm_manual_leads_recent_idx on public.crm_manual_leads(organization_id,updated_at desc,id);
alter table public.crm_manual_leads enable row level security;
revoke all on public.crm_manual_leads from public,anon,authenticated;
grant select on public.crm_manual_leads to authenticated;
grant insert(organization_id,name,phone,interest,origin,estimated_value),update(name,phone,interest,origin,stage,estimated_value,loss_reason) on public.crm_manual_leads to authenticated;
create policy crm_manual_lead_read on public.crm_manual_leads for select to authenticated using((select auth.uid()) is not null and private.has_effective_organization_permission(organization_id,'customers.view'));
create policy crm_manual_lead_insert on public.crm_manual_leads for insert to authenticated with check((select auth.uid()) is not null and created_by=(select auth.uid()) and stage='new' and private.has_effective_organization_permission(organization_id,'customers.view') and (private.has_effective_organization_permission(organization_id,'customers.edit') or private.has_effective_organization_permission(organization_id,'customers.update')));
create policy crm_manual_lead_update on public.crm_manual_leads for update to authenticated using((select auth.uid()) is not null and private.has_effective_organization_permission(organization_id,'customers.view') and (private.has_effective_organization_permission(organization_id,'customers.edit') or private.has_effective_organization_permission(organization_id,'customers.update'))) with check((select auth.uid()) is not null and private.has_effective_organization_permission(organization_id,'customers.view') and (private.has_effective_organization_permission(organization_id,'customers.edit') or private.has_effective_organization_permission(organization_id,'customers.update')));
create trigger crm_manual_lead_touch before update on public.crm_manual_leads for each row execute function private.crm_relationship_touch();
commit;