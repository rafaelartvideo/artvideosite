begin;
create table public.crm_pipelines (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
 name text not null check(char_length(btrim(name)) between 2 and 100),
 is_default boolean not null default false, created_at timestamptz not null default now(),
 unique(organization_id,id), unique(organization_id,name)
);
create unique index crm_pipelines_default_idx on public.crm_pipelines(organization_id) where is_default;
create table public.crm_pipeline_stages (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null, pipeline_id uuid not null,
 name text not null check(char_length(btrim(name)) between 2 and 100),
 category text not null check(category in ('qualified','proposal','negotiation','won','lost')),
 position integer not null check(position between 1 and 10000),
 probability integer not null check(probability between 0 and 100 and (category<>'won' or probability=100) and (category<>'lost' or probability=0) and (category in ('won','lost') or probability between 1 and 99)),
 foreign key(organization_id,pipeline_id) references public.crm_pipelines(organization_id,id),
 unique(organization_id,pipeline_id,id), unique(pipeline_id,name)
);
alter table public.crm_pipelines enable row level security;
alter table public.crm_pipeline_stages enable row level security;
revoke all on public.crm_pipelines,public.crm_pipeline_stages from public,anon,authenticated;
grant select on public.crm_pipelines,public.crm_pipeline_stages to authenticated;
grant insert(organization_id,name),update(name) on public.crm_pipelines to authenticated;
grant insert(organization_id,pipeline_id,name,category,position,probability),update(name,position,probability) on public.crm_pipeline_stages to authenticated;
create function private.crm_pipeline_permission(p_org uuid,p_write boolean) returns boolean language sql stable security invoker set search_path='' as $$
select auth.uid() is not null and private.has_effective_organization_permission(p_org,'customers.view') and
 (not p_write or private.has_effective_organization_permission(p_org,'customers.edit') or private.has_effective_organization_permission(p_org,'customers.update'));
$$;
revoke all on function private.crm_pipeline_permission(uuid,boolean) from public,anon;
grant execute on function private.crm_pipeline_permission(uuid,boolean) to authenticated;
create policy crm_pipelines_read on public.crm_pipelines for select to authenticated using(private.crm_pipeline_permission(organization_id,false));
create policy crm_pipelines_insert on public.crm_pipelines for insert to authenticated with check(private.crm_pipeline_permission(organization_id,true));
create policy crm_pipelines_update on public.crm_pipelines for update to authenticated using(private.crm_pipeline_permission(organization_id,true)) with check(private.crm_pipeline_permission(organization_id,true));
create policy crm_stages_read on public.crm_pipeline_stages for select to authenticated using(private.crm_pipeline_permission(organization_id,false));
create policy crm_stages_insert on public.crm_pipeline_stages for insert to authenticated with check(private.crm_pipeline_permission(organization_id,true));
create policy crm_stages_update on public.crm_pipeline_stages for update to authenticated using(private.crm_pipeline_permission(organization_id,true)) with check(private.crm_pipeline_permission(organization_id,true));
insert into public.crm_pipelines(organization_id,name,is_default) select id,'Comercial geral',true from public.organizations;
insert into public.crm_pipeline_stages(organization_id,pipeline_id,name,category,position,probability)
select p.organization_id,p.id,s.name,s.category,s.position,s.probability from public.crm_pipelines p cross join (values('Qualificação','qualified',10,20),('Proposta','proposal',20,50),('Negociação','negotiation',30,75),('Ganho','won',40,100),('Perdido','lost',50,0)) s(name,category,position,probability);
alter table public.crm_deals add column pipeline_id uuid, add column pipeline_stage_id uuid, add column origin_lead_id uuid references public.crm_manual_leads(id) on delete restrict;
alter table public.crm_deals add constraint crm_deal_pipeline_pair check ((pipeline_id is null)=(pipeline_stage_id is null)),
 add constraint crm_deal_pipeline_fk foreign key(organization_id,pipeline_id,pipeline_stage_id) references public.crm_pipeline_stages(organization_id,pipeline_id,id);
create unique index crm_deal_origin_lead_idx on public.crm_deals(origin_lead_id) where origin_lead_id is not null;
create index crm_deal_pipeline_idx on public.crm_deals(organization_id,pipeline_id,pipeline_stage_id,updated_at desc);
update public.crm_deals d set pipeline_id=p.id,pipeline_stage_id=s.id from public.crm_pipelines p join public.crm_pipeline_stages s on s.pipeline_id=p.id where p.organization_id=d.organization_id and p.is_default and s.category=d.stage;
grant insert(pipeline_id,pipeline_stage_id,origin_lead_id),update(pipeline_stage_id) on public.crm_deals to authenticated;
create function private.crm_deal_a_pipeline_guard() returns trigger language plpgsql security invoker set search_path='' as $$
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
 if new.origin_lead_id is not null and not exists(select 1 from public.crm_manual_leads l where l.id=new.origin_lead_id and l.organization_id=new.organization_id and l.customer_entity_id=new.entity_id and l.stage<>'lost') then raise exception 'Lead não vinculado ao cliente ou perdido.';end if;
 return new;
end $$;
revoke all on function private.crm_deal_a_pipeline_guard() from public,anon,authenticated;
create trigger crm_deal_a_pipeline_guard before insert or update of pipeline_stage_id,stage,pipeline_id,origin_lead_id on public.crm_deals for each row execute function private.crm_deal_a_pipeline_guard();
alter table public.crm_deal_stage_events add column pipeline_stage_id uuid,add column previous_pipeline_stage_id uuid,add column stage_label text;
create or replace function private.crm_deal_record_stage() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.crm_customer_relationship_allowed(new.organization_id,new.entity_id,true) then raise exception 'Unauthorized';end if;
 if tg_op='INSERT' or new.stage is distinct from old.stage or new.pipeline_stage_id is distinct from old.pipeline_stage_id then
 insert into public.crm_deal_stage_events(deal_id,organization_id,entity_id,stage,previous_stage,actor_id,pipeline_stage_id,previous_pipeline_stage_id,stage_label)
 values(new.id,new.organization_id,new.entity_id,new.stage,case when tg_op='UPDATE' then old.stage else null end,auth.uid(),new.pipeline_stage_id,case when tg_op='UPDATE' then old.pipeline_stage_id else null end,(select s.name from public.crm_pipeline_stages s where s.id=new.pipeline_stage_id and s.organization_id=new.organization_id));
 end if;
 return new;
end $$;
drop trigger crm_deal_record_stage on public.crm_deals;
create trigger crm_deal_record_stage after insert or update of stage,pipeline_stage_id on public.crm_deals for each row execute function private.crm_deal_record_stage();
alter table public.crm_manual_leads add column owner_employee_id uuid references public.employees(id) on delete set null,
 add column qualification text not null default 'unrated' check(qualification in ('unrated','cold','warm','hot')),
 add column need_notes text not null default '' check(char_length(need_notes)<=2000),
 add column next_contact_at timestamptz;
grant insert(owner_employee_id,qualification,need_notes,next_contact_at),update(owner_employee_id,qualification,need_notes,next_contact_at) on public.crm_manual_leads to authenticated;
create trigger crm_lead_owner_guard before insert or update on public.crm_manual_leads for each row execute function private.crm_validate_owner();
create function public.crm_create_pipeline(p_org uuid,p_name text,p_template text) returns uuid language plpgsql security invoker set search_path='' as $$
declare pid uuid;
begin
 if not private.crm_pipeline_permission(p_org,true) then raise exception 'Forbidden';end if;
 if p_template not in ('general','repair','retail','recovery','contracts') then raise exception 'Modelo inválido';end if;
 insert into public.crm_pipelines(organization_id,name) values(p_org,btrim(p_name)) returning id into pid;
 insert into public.crm_pipeline_stages(organization_id,pipeline_id,name,category,position,probability)
 select p_org,pid,s.name,s.category,s.position,s.probability from (values
 (case p_template when 'repair' then 'Triagem' when 'retail' then 'Interesse' when 'recovery' then 'Novo contato' when 'contracts' then 'Prospecção' else 'Qualificação' end,'qualified',10,20),
 (case p_template when 'repair' then 'Orçamento' when 'recovery' then 'Renegociação' else 'Proposta' end,'proposal',20,50),
 (case p_template when 'repair' then 'Aguardando aprovação' when 'contracts' then 'Negociação contratual' else 'Negociação' end,'negotiation',30,75),
 ('Ganho','won',40,100),('Perdido','lost',50,0)) s(name,category,position,probability);
 return pid;
end $$;
revoke all on function public.crm_create_pipeline(uuid,text,text) from public,anon;
grant execute on function public.crm_create_pipeline(uuid,text,text) to authenticated;
create function public.crm_pipeline_summary(p_org uuid,p_pipeline uuid) returns table(stage_id uuid,quantity bigint,total numeric,weighted numeric)
language sql stable security invoker set search_path='' as $$
select d.pipeline_stage_id,count(*),coalesce(sum(d.estimated_value),0),coalesce(sum(d.estimated_value*s.probability/100),0) from public.crm_deals d join public.crm_pipeline_stages s on s.id=d.pipeline_stage_id and s.organization_id=d.organization_id where d.organization_id=p_org and d.pipeline_id=p_pipeline group by d.pipeline_stage_id;
$$;
revoke all on function public.crm_pipeline_summary(uuid,uuid) from public,anon;
grant execute on function public.crm_pipeline_summary(uuid,uuid) to authenticated;
commit;