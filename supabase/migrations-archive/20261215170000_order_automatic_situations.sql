-- Fluxo operacional opt-in: sem reclassificar OS históricas ou alterar valores.
begin;
alter table public.organization_company_settings
 add column if not exists automatic_order_situations boolean not null default false,
 add column if not exists capital_municipalities text[] not null default '{}'::text[];
alter table public.os_situations add column if not exists automation_key text;
create unique index if not exists os_situations_org_automation_key_uidx
 on public.os_situations(organization_id,automation_key) where automation_key is not null;
alter table public.service_orders
 add column if not exists order_intake_mode text check(order_intake_mode in ('store','pickup','dropoff','onsite')),
 add column if not exists order_intake_received_at timestamptz;
-- Coleta não agendada permanece solicitada; sem datas fictícias.
alter table public.logistics_jobs alter column window_start drop not null, alter column window_end drop not null;
alter table public.logistics_jobs add constraint logistics_jobs_window_required_for_assignment check ((window_start is not null and window_end is not null and window_end>window_start) or (window_start is null and window_end is null and kind='pickup' and order_id is not null and shift_id is null and status in ('requested','cancelled')));
-- O campo novo é histórico de entrada, não muda o significado de order_type nos documentos e filtros.

create or replace function private.order_flow_normalize(v text) returns text
language sql immutable set search_path='' as $f$
 select lower(translate(btrim(coalesce(v,'')),'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç','AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))
$f$;
create or replace function private.order_flow_region(p_org uuid,p_city text,p_uf text) returns text
language sql stable security definer set search_path='' as $f$
 select case
  when private.order_flow_normalize(p_city)='' or private.order_flow_normalize(p_uf)='' then null
  when cardinality(c.capital_municipalities)>0 then
    case when exists(select 1 from unnest(c.capital_municipalities) x where private.order_flow_normalize(x)=private.order_flow_normalize(p_uf||'|'||p_city)) then 'capital' else 'interior' end
  when nullif(btrim(c.city),'') is null or nullif(btrim(c.state),'') is null then null
  when private.order_flow_normalize(c.city)=private.order_flow_normalize(p_city) and private.order_flow_normalize(c.state)=private.order_flow_normalize(p_uf) then 'capital'
  else 'interior' end
 from public.organization_company_settings c where c.organization_id=p_org
$f$;
create or replace function private.order_flow_enabled(p_org uuid) returns boolean
language sql stable security definer set search_path='' as $f$
 select coalesce((select automatic_order_situations from public.organization_company_settings where organization_id=p_org),false)
$f$;
create or replace function private.order_flow_situation(p_org uuid,p_key text) returns uuid
language sql stable security definer set search_path='' as $f$
 select id from public.os_situations where organization_id=p_org and automation_key=p_key and is_active
$f$;
-- Só o trigger de configuração atribui a identidade permanente de uma situação.
create or replace function private.guard_system_order_situation() returns trigger
language plpgsql security definer set search_path='' as $f$
begin
 if tg_op='DELETE' then
  if old.automation_key is not null then raise exception 'Situações automáticas do sistema não podem ser excluídas.' using errcode='23514';end if;
  return old;
 end if;
 if tg_op='INSERT' then
  if new.automation_key is not null and not coalesce(pg_trigger_depth()>1 and current_setting('app.order_flow_seed',true)=new.organization_id::text,false) then raise exception 'Identidade de situação reservada ao sistema.' using errcode='42501';end if;
  return new;
 end if;
 if old.automation_key is not null and (new.automation_key is distinct from old.automation_key or new.slug is distinct from old.slug or not new.is_active) then raise exception 'A identidade e ativação de uma situação do sistema são fixas.' using errcode='23514';end if;
 if new.automation_key is distinct from old.automation_key and not coalesce(pg_trigger_depth()>1 and current_setting('app.order_flow_seed',true)=new.organization_id::text,false) then raise exception 'Identidade de situação reservada ao sistema.' using errcode='42501';end if;
 return new;
end
$f$;
drop trigger if exists a_order_flow_system_situation on public.os_situations;
create trigger a_order_flow_system_situation before insert or update or delete on public.os_situations for each row execute function private.guard_system_order_situation();

create or replace function private.seed_order_flow_situations() returns trigger
language plpgsql security definer set search_path='' as $f$
declare r record; sid uuid; previous text:=coalesce(current_setting('app.order_flow_seed',true),'');
begin
 if not new.automatic_order_situations then return new;end if;
 if tg_op='UPDATE' and old.automatic_order_situations then return new;end if;
 if cardinality(new.capital_municipalities)>100 then raise exception 'Selecione até 100 municípios.';end if;
 if cardinality(new.capital_municipalities)=0 and (nullif(btrim(new.city),'') is null or nullif(btrim(new.state),'') is null) then raise exception 'Configure a região da capital ou a cidade da assistência antes de ativar.';end if;
 perform set_config('app.order_flow_seed',new.organization_id::text,true);
 for r in select * from (values
 ('pickup_capital','Aguardando coleta capital','#eab308',array['aguardando-coleta-capital']),
 ('pickup_interior','Aguardando coleta interior','#eab308',array['aguardando-coleta-interior']),
 ('receipt','Aguardando recebimento','#f59e0b',array['aguardando-recebimento','aguardando-recebimento-na-loja']),
 ('visit','Aguardando atendimento em domicílio','#2563eb',array['aguardando-atendimento-em-domicilio']),
 ('assessment','Aguardando avaliação','#2563eb',array['aguardando-avaliacao','aguardando-avaliacao-2']),
 ('quote_pending','Aguardando aprovação do orçamento','#eab308',array['aguardando-aprovacao-do-orcamento','aguardando-aprovacao-do-orcamento-2']),
 ('quote_approved','Orçamento aprovado','#9333ea',array['orcamento-aprovado']),
 ('quote_rejected','Orçamento rejeitado','#dc2626',array['orcamento-rejeitado']),
 ('solved','Produto pronto','#16a34a',array['produto-pronto','solucionada']),
 ('delivery_capital','Aguardando entrega capital','#16a34a',array['aguardando-entrega-capital']),
 ('delivery_interior','Aguardando entrega interior','#16a34a',array['aguardando-entrega-interior']),
 ('delivered','Produto entregue','#16a34a',array['produto-entregue','produto-entregue-2'])
 ) as x(key,name,color,aliases) loop
  select id into sid from public.os_situations where organization_id=new.organization_id and (automation_key=r.key or (automation_key is null and slug=any(r.aliases)))
   order by (automation_key is not null) desc,is_active desc,created_at,id limit 1;
  if sid is null then
   insert into public.os_situations(organization_id,name,slug,color,is_active,sort_order,automation_key)
   values(new.organization_id,r.name,'auto-'||replace(r.key,'_','-'),r.color,true,coalesce((select max(sort_order)+1 from public.os_situations where organization_id=new.organization_id),0),r.key)
   returning id into sid;
  else
   update public.os_situations set automation_key=r.key,is_active=true where id=sid and organization_id=new.organization_id;
  end if;
 end loop;
 perform set_config('app.order_flow_seed',previous,true);
 return new;
end
$f$;
drop trigger if exists order_flow_seed_situations on public.organization_company_settings;
create trigger order_flow_seed_situations after insert or update of automatic_order_situations on public.organization_company_settings for each row execute function private.seed_order_flow_situations();

create or replace function private.validate_order_flow_settings() returns trigger
language plpgsql set search_path='' as $f$
begin
 if cardinality(new.capital_municipalities)>100 or exists(select 1 from unnest(new.capital_municipalities) x where x is null or x !~ '^[A-Z]{2}\|[^|]+$' or length(x)>150) then raise exception 'Lista de municípios inválida.' using errcode='22023';end if;
 if new.automatic_order_situations and cardinality(new.capital_municipalities)=0 and (nullif(btrim(new.city),'') is null or nullif(btrim(new.state),'') is null) then raise exception 'Configure a região da capital ou a cidade da assistência.' using errcode='22023';end if;
 return new;
end
$f$;
drop trigger if exists validate_order_flow_settings on public.organization_company_settings;
create trigger validate_order_flow_settings before insert or update of automatic_order_situations,capital_municipalities,city,state on public.organization_company_settings for each row execute function private.validate_order_flow_settings();

-- As OS legadas têm order_intake_mode nulo: não inferimos posse a partir de endereço.
create or replace function private.order_flow_managed(p public.service_orders) returns boolean
language sql stable security definer set search_path='' as $f$
 select p.order_intake_mode is not null and p.return_root_id is null and p.closure_outcome is null
   and private.order_flow_enabled(p.organization_id)
   and not exists(select 1 from public.service_types st where st.id=p.service_type_id and st.organization_id=p.organization_id and st.is_disposal)
$f$;
create or replace function private.order_flow_lifecycle_target(p_old public.service_orders,p_new public.service_orders) returns uuid
language plpgsql stable security definer set search_path='' as $f$
declare k text; region text;
begin
 if not private.order_flow_managed(p_new) or p_new.cancelled_at is not null or p_new.completed_at is not null then return null;end if;
 if p_old.id is null then
  if p_new.order_intake_mode='pickup' then
   region:=private.order_flow_region(p_new.organization_id,p_new.service_city,p_new.service_state);
   if region is null then raise exception 'Defina a cidade e região de coleta antes de abrir a OS.' using errcode='22023';end if;
   k:='pickup_'||region;
  elsif p_new.order_intake_mode='dropoff' or (p_new.order_intake_mode='store' and cardinality(p_new.equipment_provisional_fields)>0) then k:='receipt';
  elsif p_new.order_intake_mode='onsite' then k:='visit';
  else k:='assessment';end if;
 elsif p_old.completed_at is null and p_old.cancelled_at is null then
  if p_new.is_solved is true and p_old.is_solved is distinct from true then k:='solved';
  elsif p_new.is_solved is distinct from true and p_old.is_solved is true then
   k:=case when exists(select 1 from public.service_order_quote_proposals q where q.organization_id=p_new.organization_id and q.service_order_id=p_new.id and q.status='approved') then 'quote_approved' else 'assessment' end;
  elsif p_old.equipment_received_at is null and p_new.equipment_received_at is not null then k:='assessment';end if;
 end if;
 return private.order_flow_situation(p_new.organization_id,k);
end
$f$;
-- Permite somente situação/recebimento físico provenientes de eventos internos já autorizados.
create or replace function private.is_order_flow_nested_event(p_old public.service_orders,p_new public.service_orders) returns boolean
language sql stable security definer set search_path='' as $f$
 select coalesce(pg_trigger_depth()>1 and current_setting('app.order_flow_event',true)=p_old.id::text||':'||coalesce(p_new.situation_id::text,'')||':'||coalesce(p_new.order_intake_received_at::text,'')
  and p_old.organization_id=p_new.organization_id and p_old.order_intake_mode is not null
  and (to_jsonb(p_new)-'situation_id'-'situation_started_at'-'updated_at'-'order_intake_received_at')
    is not distinct from (to_jsonb(p_old)-'situation_id'-'situation_started_at'-'updated_at'-'order_intake_received_at'),false)
$f$;
create or replace function private.apply_order_flow_lifecycle() returns trigger
language plpgsql security definer set search_path='' as $f$
declare target uuid; automatic boolean;
begin
 if tg_op='INSERT' then
  if new.order_intake_received_at is not null then raise exception 'Recebimento físico é registrado pelo fluxo.' using errcode='42501';end if;
  if new.order_intake_mode is not null then
   if (new.order_intake_mode='store' and new.order_type<>'internal') or (new.order_intake_mode<>'store' and new.order_type<>'external') then raise exception 'Posse e forma de atendimento incompatíveis.' using errcode='22023';end if;
   if new.order_intake_mode in ('pickup','dropoff') and not ('receipt'=any(new.equipment_provisional_fields)) then raise exception 'Registre a entrada pendente para este equipamento.' using errcode='22023';end if;
  end if;
  target:=private.order_flow_lifecycle_target(null::public.service_orders,new);
  if target is not null then new.situation_id:=target;end if;
  return new;
 end if;
 if new.order_intake_mode is distinct from old.order_intake_mode then raise exception 'A forma de entrada original da OS não pode ser alterada.' using errcode='42501';end if;
 if new.order_intake_mode is not null and new.order_type is distinct from old.order_type then raise exception 'A posse muda pelo recebimento ou logística, não pela edição do tipo de entrada.' using errcode='23514';end if;
 if private.is_order_flow_nested_event(old,new) then return new;end if;
 if new.order_intake_received_at is distinct from old.order_intake_received_at then raise exception 'Recebimento físico é registrado pelo fluxo.' using errcode='42501';end if;
 if new.order_intake_mode='pickup' and old.equipment_received_at is null and new.equipment_received_at is not null and old.order_intake_received_at is null and exists(select 1 from public.logistics_jobs j where j.organization_id=new.organization_id and j.order_id=new.id and j.kind='pickup' and j.status not in ('received','cancelled')) then raise exception 'Confirme primeiro a chegada da coleta à assistência ou cancele a coleta não realizada.' using errcode='23514';end if;
 target:=private.order_flow_lifecycle_target(old,new);
 if target is not null then new.situation_id:=target;
 elsif private.order_flow_managed(new) and new.situation_id is distinct from old.situation_id
 and new.completed_at is null and new.cancelled_at is null
 and not coalesce(current_setting('app.special_order_exit',true)='true',false) and not coalesce(current_setting('app.unrepaired_return_transition',true)='true',false)
 and exists(select 1 from public.os_situations s where s.organization_id=new.organization_id and s.id=new.situation_id and s.automation_key is not null) then
  raise exception 'Esta situação é automática. Selecione uma situação manual ou execute a ação correspondente.' using errcode='23514';
 end if;
 return new;
end
$f$;
drop trigger if exists aad_order_flow_lifecycle on public.service_orders;
create trigger aad_order_flow_lifecycle before insert or update of order_intake_mode,order_intake_received_at,order_type,situation_id,equipment_received_at,is_solved on public.service_orders for each row execute function private.apply_order_flow_lifecycle();

-- A situação derivada pode não estar na lista MANUAL de um tipo. Não ampliar permissões
-- nem criar vínculos manuais: somente aceitar a situação computada a partir do evento.
do $patch$
declare d text; old_part text; new_part text;
begin
 d:=pg_get_functiondef('public.validate_service_order_type_situation()'::regprocedure);
 old_part:='BEGIN';
 new_part:='BEGIN
  if tg_op=''INSERT'' then
    if new.situation_id=private.order_flow_lifecycle_target(null::public.service_orders,new) then return new;end if;
  else
    if private.is_order_flow_nested_event(old,new) or new.situation_id=private.order_flow_lifecycle_target(old,new) then return new;end if;
    if old.situation_id is not distinct from new.situation_id and old.service_type_id is not distinct from new.service_type_id and exists(select 1 from public.os_situations s where s.id=new.situation_id and s.organization_id=new.organization_id and s.automation_key is not null) then return new;end if;
  end if;';
 if position(old_part in d)=0 then raise exception 'Contrato do validador de situação mudou';end if;
 execute replace(d,old_part,new_part);

 d:=pg_get_functiondef('private.guard_service_order_sensitive_update()'::regprocedure);
 old_part:='if new.situation_id is distinct from old.situation_id';
 new_part:='if new.situation_id is distinct from old.situation_id
     and not private.is_order_flow_nested_event(old,new)
     and new.situation_id is distinct from private.order_flow_lifecycle_target(old,new)';
 if position(old_part in d)=0 then raise exception 'Contrato de permissão de situação mudou';end if;
 execute replace(d,old_part,new_part);

 d:=pg_get_functiondef('private.guard_service_order_tenant_write()'::regprocedure);
 old_part:='  if (select auth.uid()) is null then';
 new_part:='  if tg_op=''UPDATE'' then
    if private.is_order_flow_nested_event(old,new) then return new;end if;
  end if;
  if (select auth.uid()) is null then';
 if position(old_part in d)=0 then raise exception 'Contrato de autorização da OS mudou';end if;
 execute replace(d,old_part,new_part);
end
$patch$;

-- UPDATE OF situation_id sozinho não observa alterações de NEW por outro trigger.
-- Limitar a execução pelo evento de entrada/solução e manter o histórico e o SLA originais.
drop trigger if exists trg_service_order_situation_started_at on public.service_orders;
create trigger trg_service_order_situation_started_at before insert or update of situation_id,equipment_received_at,is_solved on public.service_orders for each row execute function private.set_service_order_situation_started_at();
drop trigger if exists trg_track_service_order_situation_visit on public.service_orders;
create trigger trg_track_service_order_situation_visit after insert or update of situation_id,equipment_received_at,is_solved,completed_at on public.service_orders for each row execute function private.track_service_order_situation_visit();
drop trigger if exists service_orders_checklist_gates on public.service_orders;
create trigger service_orders_checklist_gates before update of situation_id,equipment_received_at,is_solved,completed_at,cancelled_at on public.service_orders for each row execute function private.validate_service_order_checklist_gates();

create or replace function private.set_order_flow_event(p_org uuid,p_order uuid,p_key text,p_received timestamptz default null) returns void
language plpgsql security definer set search_path='' as $f$
declare o public.service_orders; target uuid; received timestamptz; previous text:=coalesce(current_setting('app.order_flow_event',true),'');
begin
 select * into o from public.service_orders where id=p_order and organization_id=p_org for update;
 if not found or o.order_intake_mode is null or o.return_root_id is not null or o.closure_outcome is not null or o.completed_at is not null or o.cancelled_at is not null then return;end if;
 if exists(select 1 from public.service_types st where st.id=o.service_type_id and st.organization_id=o.organization_id and st.is_disposal) then return;end if;
 if private.order_flow_managed(o) then target:=private.order_flow_situation(p_org,p_key);end if;
 target:=coalesce(target,o.situation_id);
 received:=coalesce(o.order_intake_received_at,p_received);
 if target is not distinct from o.situation_id and received is not distinct from o.order_intake_received_at then return;end if;
 perform set_config('app.order_flow_event',o.id::text||':'||coalesce(target::text,'')||':'||coalesce(received::text,''),true);
 update public.service_orders set situation_id=target,order_intake_received_at=received where id=o.id and organization_id=p_org;
 perform set_config('app.order_flow_event',previous,true);
end
$f$;
create or replace function private.order_flow_from_quote() returns trigger
language plpgsql security definer set search_path='' as $f$
declare k text;
begin
 if tg_op='UPDATE' and new.status is not distinct from old.status then return new;end if;
 k:=case new.status when 'awaiting_approval' then 'quote_pending' when 'approved' then 'quote_approved' when 'rejected' then 'quote_rejected' when 'renegotiation' then 'assessment' else null end;
 if k is not null and exists(select 1 from public.service_orders o where o.id=new.service_order_id and o.organization_id=new.organization_id and o.is_solved is distinct from true) then
  perform private.set_order_flow_event(new.organization_id,new.service_order_id,k);
 end if;
 return new;
end
$f$;
drop trigger if exists z_order_flow_quote on public.service_order_quote_proposals;
create trigger z_order_flow_quote after insert or update of status on public.service_order_quote_proposals for each row execute function private.order_flow_from_quote();

create or replace function private.order_flow_from_logistics() returns trigger
language plpgsql security definer set search_path='' as $f$
declare o public.service_orders; k text; region text;
begin
 if new.order_id is null then return new;end if;
 if tg_op='UPDATE' and new.status is not distinct from old.status and new.order_id is not distinct from old.order_id then return new;end if;
 select * into o from public.service_orders where id=new.order_id and organization_id=new.organization_id;
 if not found or o.order_intake_mode is null or o.completed_at is not null or o.cancelled_at is not null or o.return_root_id is not null or o.closure_outcome is not null then return new;end if;
 if new.kind='pickup' and o.order_intake_mode='pickup' and o.is_solved is distinct from true and o.order_intake_received_at is null and o.equipment_received_at is null then
  if new.status='received' then
   -- Chegada física não confirma fotos, série ou checklist que ainda faltam.
   perform private.set_order_flow_event(new.organization_id,new.order_id,'assessment',coalesce(new.finished_at,now()));
   if o.equipment_provisional_fields=array['receipt']::text[] and private.has_effective_organization_permission(o.organization_id,'orders.edit') then
    begin
     update public.service_orders set equipment_received_at=now() where id=o.id and organization_id=o.organization_id and equipment_received_at is null;
    exception when sqlstate '22023' or sqlstate '42501' then
     -- Dados reais incompletos: manter bloqueios de recebimento existentes.
     null;
    end;
   end if;
  elsif new.status='collected' then perform private.set_order_flow_event(new.organization_id,new.order_id,'receipt');
  elsif new.status in ('requested','assigned','arrived') then
   region:=private.order_flow_region(o.organization_id,o.service_city,o.service_state);
   if region is not null then perform private.set_order_flow_event(new.organization_id,new.order_id,'pickup_'||region);end if;
  elsif new.status='cancelled' then perform private.set_order_flow_event(new.organization_id,new.order_id,'receipt');end if;
 elsif new.kind='delivery' and o.is_solved is true then
  if new.status='delivered' then perform private.set_order_flow_event(new.organization_id,new.order_id,'delivered');
  elsif new.status='cancelled' then perform private.set_order_flow_event(new.organization_id,new.order_id,'solved');
  elsif new.status in ('requested','assigned','loaded','arrived') then
   region:=private.order_flow_region(o.organization_id,o.service_city,o.service_state);
   if region is not null then perform private.set_order_flow_event(new.organization_id,new.order_id,'delivery_'||region);end if;
  end if;
 end if;
 return new;
end
$f$;
drop trigger if exists z_order_flow_logistics on public.logistics_jobs;
create trigger z_order_flow_logistics after insert or update of status,order_id on public.logistics_jobs for each row execute function private.order_flow_from_logistics();

-- Preservar criação atômica da OS. A solicitação de coleta, se informada, usa a
-- mesma tabela e a mesma autorização/RLS da logística, sem inventar horário.
do $patch$
declare d text; old_part text; new_part text;
begin
 d:=pg_get_functiondef('public.create_service_order_atomic(uuid,uuid,jsonb,uuid[],uuid[],jsonb,jsonb)'::regprocedure);
 if position('    order_type,' in d)=0 or position('    v_source.order_type,' in d)=0 then raise exception 'Contrato de criação atômica mudou';end if;
 d:=replace(d,'    order_type,','    order_type,'||chr(10)||'    order_intake_mode,');
 d:=replace(d,'    v_source.order_type,','    v_source.order_type,'||chr(10)||'    v_source.order_intake_mode,');
 old_part:='  return jsonb_build_object('||chr(10)||'    ''id'', v_order.id,';
 new_part:='  if v_order.order_intake_mode = ''pickup'' then
    if not (private.can_access_field_tracking(p_organization_id,''field_tracking.view'') and private.can_access_field_tracking(p_organization_id,''field_tracking.manage'')) and not (private.can_access_field_tracking(p_organization_id,''field_tracking.jobs.view'') and private.can_access_field_tracking(p_organization_id,''field_tracking.jobs.request_pickup'') and private.has_effective_organization_permission(p_organization_id,''orders.view'')) then raise exception ''Solicitação de coleta não autorizada.'' using errcode=''42501'';end if;
    if (nullif(p_payload->>''pickup_window_start'','''') is null) <> (nullif(p_payload->>''pickup_window_end'','''') is null) or (p_payload->>''pickup_window_end'')::timestamptz <= (p_payload->>''pickup_window_start'')::timestamptz or (p_payload->>''pickup_window_end'')::timestamptz<=now() then raise exception ''Confira o período de coleta.'' using errcode=''22023'';end if;
    insert into public.logistics_jobs(organization_id,order_id,kind,address,window_start,window_end)
    values(p_organization_id,p_order_id,''pickup'',concat_ws('', '',nullif(v_order.service_street,''''),nullif(v_order.service_number,''''),nullif(v_order.service_complement,''''),nullif(v_order.service_neighborhood,''''),nullif(v_order.service_city,''''),nullif(v_order.service_state,''''),nullif(v_order.service_zip_code,'''')),(p_payload->>''pickup_window_start'')::timestamptz,(p_payload->>''pickup_window_end'')::timestamptz);
  end if;
'||old_part;
 if position(old_part in d)=0 then raise exception 'Contrato de retorno da criação atômica mudou';end if;
 execute replace(d,old_part,new_part);
end
$patch$;
-- Expor a chave no bootstrap já utilizado e a confirmação física no resumo da OS.
do $patch$
declare d text; a text;
begin
 d:=pg_get_functiondef('public.load_orders_reference_data_v1(uuid)'::regprocedure);
 a:='''situations'','||chr(10)||'    coalesce(('||chr(10)||'      select jsonb_agg('||chr(10)||'        jsonb_build_object('||chr(10)||'          ''id'', item.id,';
 if position(a in d)=0 then raise exception 'Contrato das situações no bootstrap mudou';end if;
 execute replace(d,a,a||chr(10)||'          ''automation_key'', item.automation_key,');
 d:=pg_get_functiondef('public.get_service_order_workspace_v1(uuid,uuid)'::regprocedure);
 a:='    ''situation_id'', so.situation_id,';
 if position(a in d)=0 then raise exception 'Contrato do resumo da OS mudou';end if;
 execute replace(d,a,a||chr(10)||'    ''order_intake_mode'', so.order_intake_mode,'||chr(10)||'    ''order_intake_received_at'', so.order_intake_received_at,'||chr(10)||'    ''equipment_received_at'', so.equipment_received_at,');
end
$patch$;
-- Não conceder RPCs novas a usuários ou serviços externos.
revoke all on function private.order_flow_normalize(text), private.order_flow_region(uuid,text,text),
 private.order_flow_enabled(uuid),private.order_flow_situation(uuid,text),
 private.guard_system_order_situation(),private.seed_order_flow_situations(),private.validate_order_flow_settings(),
 private.order_flow_managed(public.service_orders),private.order_flow_lifecycle_target(public.service_orders,public.service_orders),
 private.is_order_flow_nested_event(public.service_orders,public.service_orders),private.apply_order_flow_lifecycle(),
 private.set_order_flow_event(uuid,uuid,text,timestamptz),private.order_flow_from_quote(),private.order_flow_from_logistics()
 from public,anon,authenticated;
commit;
