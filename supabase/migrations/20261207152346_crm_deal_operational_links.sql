begin;
CREATE OR REPLACE FUNCTION private.crm_deal_a_pipeline_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare selected public.crm_pipeline_stages%rowtype;
begin
 if tg_op='UPDATE' and old.pipeline_id is not null and new.pipeline_id is distinct from old.pipeline_id then raise exception 'Não é permitido trocar o funil deste negócio.';end if;
 if new.pipeline_id is null then
 select p.id into new.pipeline_id from public.crm_pipelines p where p.organization_id=new.organization_id order by p.is_default desc,p.created_at,p.id limit 1;
 end if;
 if new.pipeline_id is not null then
 if new.pipeline_stage_id is null or (tg_op='UPDATE' and new.pipeline_stage_id is not distinct from old.pipeline_stage_id and new.stage is distinct from old.stage) then
 select s.id into new.pipeline_stage_id from public.crm_pipeline_stages s where s.organization_id=new.organization_id and s.pipeline_id=new.pipeline_id and s.category=new.stage order by s.position,s.id limit 1;
 end if;
 select * into selected from public.crm_pipeline_stages s where s.organization_id=new.organization_id and s.pipeline_id=new.pipeline_id and s.id=new.pipeline_stage_id;
 if not found then raise exception 'Etapa inválida para este funil.';end if;
 new.stage=selected.category;
 end if;
 if new.origin_lead_id is not null and (tg_op='INSERT' or new.origin_lead_id is distinct from old.origin_lead_id) and not exists(select 1 from public.crm_manual_leads l where l.id=new.origin_lead_id and l.organization_id=new.organization_id and l.customer_entity_id=new.entity_id and l.stage<>'lost') then raise exception 'Lead não vinculado ao cliente ou perdido.';end if;
 return new;
end $function$;
create table public.crm_deal_operational_links (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
 deal_id uuid not null references public.crm_deals(id) on delete cascade,
 service_order_id uuid references public.service_orders(id) on delete cascade,
 proposal_id uuid references public.sales_proposals(id) on delete cascade,
 sale_id uuid references public.sales_orders(id) on delete cascade,
 created_by uuid not null default auth.uid(),created_at timestamptz not null default now(),
 check(num_nonnulls(service_order_id,proposal_id,sale_id)=1)
);
create unique index crm_deal_link_os_unique on public.crm_deal_operational_links(service_order_id) where service_order_id is not null;
create unique index crm_deal_link_proposal_unique on public.crm_deal_operational_links(proposal_id) where proposal_id is not null;
create unique index crm_deal_link_sale_unique on public.crm_deal_operational_links(sale_id) where sale_id is not null;
create index crm_deal_link_deal_idx on public.crm_deal_operational_links(organization_id,deal_id,created_at desc);
alter table public.crm_deal_operational_links enable row level security;
revoke all on public.crm_deal_operational_links from public,anon,authenticated;
grant select,delete on public.crm_deal_operational_links to authenticated;
grant insert(organization_id,deal_id,service_order_id,proposal_id,sale_id) on public.crm_deal_operational_links to authenticated;
create function private.crm_deal_link_allowed(p_org uuid,p_deal uuid,p_os uuid,p_proposal uuid,p_sale uuid,p_write boolean)
returns boolean language sql stable security invoker set search_path='' as $$
select auth.uid() is not null and num_nonnulls(p_os,p_proposal,p_sale)=1 and exists(
 select 1 from public.crm_deals d join public.entities e on e.id=d.entity_id and e.organization_id=d.organization_id
 where d.id=p_deal and d.organization_id=p_org and e.legacy_customer_id is not null
 and private.crm_customer_relationship_allowed(p_org,d.entity_id,p_write)
 and (
 (p_os is not null and exists(select 1 from public.service_orders o where o.id=p_os and o.organization_id=p_org and o.customer_id=e.legacy_customer_id))
 or (p_proposal is not null and exists(select 1 from public.sales_proposals o where o.id=p_proposal and o.organization_id=p_org and o.customer_id=e.legacy_customer_id))
 or (p_sale is not null and exists(select 1 from public.sales_orders o where o.id=p_sale and o.organization_id=p_org and o.customer_id=e.legacy_customer_id))
 ));
$$;
revoke all on function private.crm_deal_link_allowed(uuid,uuid,uuid,uuid,uuid,boolean) from public,anon;
grant execute on function private.crm_deal_link_allowed(uuid,uuid,uuid,uuid,uuid,boolean) to authenticated;
create policy crm_deal_links_read on public.crm_deal_operational_links for select to authenticated using(private.crm_deal_link_allowed(organization_id,deal_id,service_order_id,proposal_id,sale_id,false));
create policy crm_deal_links_insert on public.crm_deal_operational_links for insert to authenticated with check(created_by=auth.uid() and private.crm_deal_link_allowed(organization_id,deal_id,service_order_id,proposal_id,sale_id,true));
create policy crm_deal_links_delete on public.crm_deal_operational_links for delete to authenticated using(private.crm_deal_link_allowed(organization_id,deal_id,service_order_id,proposal_id,sale_id,true));
commit;