begin;
alter table public.service_types add column if not exists situation_flow jsonb not null default '{}'::jsonb;
create or replace function private.ensure_type_flow_defaults(p_org uuid) returns void
language plpgsql security definer set search_path='' as $f$
declare r record; sid uuid; previous text:=coalesce(current_setting('app.order_flow_seed',true),'');
begin
 perform set_config('app.order_flow_seed',p_org::text,true);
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
 ('delivered','Produto entregue','#16a34a',array['produto-entregue','produto-entregue-2']),
 ('completed','OS concluída','#2563eb',array['os-concluida','concluida']),
 ('cancelled','Cancelada','#dc2626',array['cancelada','os-cancelada'])
 ) as x(key,name,color,aliases) loop
  select id into sid from public.os_situations where organization_id=p_org and (automation_key=r.key or (automation_key is null and slug=any(r.aliases)))
   order by (automation_key is not null) desc,is_active desc,created_at,id limit 1;
  if sid is null then
   insert into public.os_situations(organization_id,name,slug,color,is_active,sort_order,automation_key)
   values(p_org,r.name,'auto-'||replace(r.key,'_','-'),r.color,true,coalesce((select max(sort_order)+1 from public.os_situations where organization_id=p_org),0),r.key)
   returning id into sid;
  else
   update public.os_situations set automation_key=r.key,is_active=true where id=sid and organization_id=p_org;
  end if;
 end loop;
 perform set_config('app.order_flow_seed',previous,true);
 return;
end
$f$;
create or replace function private.seed_order_flow_situations() returns trigger
language plpgsql security definer set search_path='' as $f$
begin
 if new.automatic_order_situations and (tg_op='INSERT' or not old.automatic_order_situations or private.order_flow_situation(new.organization_id,'completed') is null or private.order_flow_situation(new.organization_id,'cancelled') is null) then perform private.ensure_type_flow_defaults(new.organization_id);end if;
 return new;
end
$f$;

create or replace function private.validate_service_type_flow() returns trigger
language plpgsql security definer set search_path='' as $f$
declare e record; sid uuid;
begin
 if tg_op='INSERT' and new.situation_flow='{}'::jsonb then return new;end if;
 if tg_op='UPDATE' and new.situation_flow is not distinct from old.situation_flow then return new;end if;
 if jsonb_typeof(new.situation_flow)<>'object' or new.situation_flow-array['enabled','events']<>'{}'::jsonb
  or (new.situation_flow?'enabled' and jsonb_typeof(new.situation_flow->'enabled')<>'boolean')
  or (new.situation_flow?'events' and jsonb_typeof(new.situation_flow->'events')<>'object')
 then raise exception 'Configuração do fluxo inválida.' using errcode='22023';end if;
 if auth.uid() is not null and not private.can_manage_own_operation_config(new.organization_id,'service_types',case when tg_op='INSERT' then 'service_types.create' else 'service_types.edit' end) then raise exception 'Sem permissão para configurar o fluxo deste atendimento.' using errcode='42501';end if;
 for e in select * from jsonb_each(coalesce(new.situation_flow->'events','{}'::jsonb)) loop
  if e.key not in ('created_store','created_dropoff','pickup_capital','pickup_interior','collected','received','visit','pickup_cancelled','quote_draft','quote_pending','quote_approved','quote_rejected','quote_renegotiation','solved','unsolved','delivery_capital','delivery_interior','delivered','delivery_cancelled','completed','cancelled','return_started','reopened') then raise exception 'Evento de situação inválido.' using errcode='22023';end if;
  if e.value='null'::jsonb then
   if e.key in ('created_store','created_dropoff','pickup_capital','pickup_interior','visit','return_started','reopened') then raise exception 'As situações iniciais não podem ficar vazias.' using errcode='22023';end if;
   continue;
  end if;
  if jsonb_typeof(e.value)<>'string' then raise exception 'Situação inválida.' using errcode='22023';end if;
  sid:=(e.value#>>'{}')::uuid;
  if not exists(select 1 from public.os_situations s where s.id=sid and s.organization_id=new.organization_id and s.is_active and s.slug not in ('descarte','equipamento-devolvido-sem-reparo','aguardando-retirada-sem-reparo','aguardando-descarte')) then raise exception 'Selecione uma situação ativa desta empresa, fora dos encerramentos especiais.' using errcode='22023';end if;
 end loop;
 if coalesce((new.situation_flow->>'enabled')::boolean,false) and not new.is_disposal then
  perform private.ensure_type_flow_defaults(new.organization_id);
 end if;
 return new;
end
$f$;
create trigger validate_service_type_flow before insert or update of situation_flow on public.service_types for each row execute function private.validate_service_type_flow();

-- Do not deactivate/delete a situation referenced by a configured event.
create or replace function private.guard_configured_flow_situation() returns trigger
language plpgsql security definer set search_path='' as $f$
begin
 if tg_op='UPDATE' and new.is_active then return new;end if;
 if exists(select 1 from public.service_types st cross join lateral jsonb_each(coalesce(st.situation_flow->'events','{}'::jsonb)) e where st.organization_id=old.organization_id and e.value=to_jsonb(old.id::text)) then
  raise exception 'Esta situação está vinculada ao fluxo de um atendimento. Altere o fluxo antes de inativar ou excluir.' using errcode='23514';
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end
$f$;
create trigger guard_configured_flow_situation before update of is_active or delete on public.os_situations for each row execute function private.guard_configured_flow_situation();

create or replace function private.order_type_flow_enabled(p_org uuid,p_type uuid) returns boolean
language sql stable security definer set search_path='' as $f$
 select coalesce((select (st.situation_flow->>'enabled')::boolean from public.service_types st where st.organization_id=p_org and st.id=p_type),private.order_flow_enabled(p_org))
$f$;
create or replace function private.order_type_flow_target(p_org uuid,p_type uuid,p_event text,p_default text) returns uuid
language plpgsql stable security definer set search_path='' as $f$
declare v jsonb; sid uuid;
begin
 if not private.order_type_flow_enabled(p_org,p_type) then return null;end if;
 select st.situation_flow->'events' into v from public.service_types st where st.organization_id=p_org and st.id=p_type;
 if p_event is null then return null;end if;
 if v?p_event then
  if v->p_event='null'::jsonb then return null;end if;
  select s.id into sid from public.os_situations s where s.organization_id=p_org and s.id=(v->>p_event)::uuid and s.is_active;
  return sid;
 end if;
 return private.order_flow_situation(p_org,p_default);
end
$f$;
create or replace function private.order_type_flow_reserved(p_org uuid,p_type uuid,p_situation uuid) returns boolean
language sql stable security definer set search_path='' as $f$
 select exists(select 1 from public.os_situations s where s.organization_id=p_org and s.id=p_situation and s.automation_key is not null)
 or exists(select 1 from public.service_types st cross join lateral jsonb_each(coalesce(st.situation_flow->'events','{}'::jsonb)) e where st.organization_id=p_org and st.id=p_type and e.value=to_jsonb(p_situation::text))
$f$;
create or replace function private.order_flow_managed(p public.service_orders) returns boolean
language sql stable security definer set search_path='' as $f$
 select p.order_intake_mode is not null and p.return_root_id is null and p.closure_outcome is null
   and private.order_type_flow_enabled(p.organization_id,p.service_type_id)
   and not exists(select 1 from public.service_types st where st.id=p.service_type_id and st.organization_id=p.organization_id and st.is_disposal)
$f$;
create or replace function private.order_flow_lifecycle_target(p_old public.service_orders,p_new public.service_orders) returns uuid
language plpgsql stable security definer set search_path='' as $f$
declare k text; fallback text; region text;
begin
 -- Special signed exits have their own protected transitions; never override them.
 if not private.order_flow_managed(p_new) then return null;end if;
 if p_old.id is not null and p_old.completed_at is null and p_old.cancelled_at is null then
  if p_new.cancelled_at is not null then return private.order_type_flow_target(p_new.organization_id,p_new.service_type_id,'cancelled','cancelled');end if;
  if p_new.completed_at is not null then return private.order_type_flow_target(p_new.organization_id,p_new.service_type_id,'completed','completed');end if;
 end if;
 if p_new.cancelled_at is not null or p_new.completed_at is not null then return null;end if;
 if p_old.id is null then
  if p_new.order_intake_mode='pickup' then
   region:=private.order_flow_region(p_new.organization_id,p_new.service_city,p_new.service_state);
   if region is null then raise exception 'Defina a cidade e região de coleta antes de abrir a OS.' using errcode='22023';end if;
   k:='pickup_'||region;fallback:=k;
  elsif p_new.order_intake_mode='dropoff' or (p_new.order_intake_mode='store' and cardinality(p_new.equipment_provisional_fields)>0) then k:='created_dropoff';fallback:='receipt';
  elsif p_new.order_intake_mode='onsite' then k:='visit';fallback:='visit';
  else k:='created_store';fallback:='assessment';end if;
 elsif p_old.completed_at is null and p_old.cancelled_at is null then
  if p_new.is_solved is true and p_old.is_solved is distinct from true then k:='solved';fallback:='solved';
  elsif p_new.is_solved is distinct from true and p_old.is_solved is true then
   k:='unsolved';fallback:=case when exists(select 1 from public.service_order_quote_proposals q where q.organization_id=p_new.organization_id and q.service_order_id=p_new.id and q.status='approved') then 'quote_approved' else 'assessment' end;
  elsif p_old.equipment_received_at is null and p_new.equipment_received_at is not null then k:='received';fallback:='assessment';end if;
 end if;
 return private.order_type_flow_target(p_new.organization_id,p_new.service_type_id,k,fallback);
end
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
 and private.order_type_flow_reserved(new.organization_id,new.service_type_id,new.situation_id) then
  raise exception 'Esta situação é automática. Selecione uma situação manual ou execute a ação correspondente.' using errcode='23514';
 end if;
 return new;
end
$f$;
drop trigger if exists aad_order_flow_lifecycle on public.service_orders;
create trigger aad_order_flow_lifecycle before insert or update of order_intake_mode,order_intake_received_at,order_type,situation_id,equipment_received_at,is_solved,completed_at,cancelled_at on public.service_orders for each row execute function private.apply_order_flow_lifecycle();

create or replace function private.set_order_flow_event(p_org uuid,p_order uuid,p_key text,p_received timestamptz default null) returns void
language plpgsql security definer set search_path='' as $f$
declare o public.service_orders; target uuid; received timestamptz; previous text:=coalesce(current_setting('app.order_flow_event',true),'');
begin
 select * into o from public.service_orders where id=p_order and organization_id=p_org for update;
 if not found or o.order_intake_mode is null or o.return_root_id is not null or o.closure_outcome is not null or o.completed_at is not null or o.cancelled_at is not null then return;end if;
 if exists(select 1 from public.service_types st where st.id=o.service_type_id and st.organization_id=o.organization_id and st.is_disposal) then return;end if;
 if private.order_flow_managed(o) then target:=private.order_type_flow_target(p_org,o.service_type_id,p_key,case p_key when 'collected' then 'receipt' when 'received' then 'assessment' when 'pickup_cancelled' then 'receipt' when 'delivery_cancelled' then 'solved' when 'quote_draft' then 'assessment' when 'quote_renegotiation' then 'assessment' else p_key end);end if;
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
 k:=case new.status when 'awaiting_approval' then 'quote_pending' when 'approved' then 'quote_approved' when 'rejected' then 'quote_rejected' when 'renegotiation' then 'quote_renegotiation' when 'draft' then 'quote_draft' else null end;
 if k is not null and exists(select 1 from public.service_orders o where o.id=new.service_order_id and o.organization_id=new.organization_id and o.is_solved is distinct from true) then
  perform private.set_order_flow_event(new.organization_id,new.service_order_id,k);
 end if;
 return new;
end
$f$;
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
   perform private.set_order_flow_event(new.organization_id,new.order_id,'received',coalesce(new.finished_at,now()));
   if o.equipment_provisional_fields=array['receipt']::text[] and private.has_effective_organization_permission(o.organization_id,'orders.edit') then
    begin
     update public.service_orders set equipment_received_at=now() where id=o.id and organization_id=o.organization_id and equipment_received_at is null;
    exception when sqlstate '22023' or sqlstate '42501' then
     -- Dados reais incompletos: manter bloqueios de recebimento existentes.
     null;
    end;
   end if;
  elsif new.status='collected' then perform private.set_order_flow_event(new.organization_id,new.order_id,'collected');
  elsif new.status in ('requested','assigned','arrived') then
   region:=private.order_flow_region(o.organization_id,o.service_city,o.service_state);
   if region is not null then perform private.set_order_flow_event(new.organization_id,new.order_id,'pickup_'||region);end if;
  elsif new.status='cancelled' then perform private.set_order_flow_event(new.organization_id,new.order_id,'pickup_cancelled');end if;
 elsif new.kind='delivery' and o.is_solved is true then
  if new.status='delivered' then perform private.set_order_flow_event(new.organization_id,new.order_id,'delivered');
  elsif new.status='cancelled' then perform private.set_order_flow_event(new.organization_id,new.order_id,'delivery_cancelled');
  elsif new.status in ('requested','assigned','loaded','arrived') then
   region:=private.order_flow_region(o.organization_id,o.service_city,o.service_state);
   if region is not null then perform private.set_order_flow_event(new.organization_id,new.order_id,'delivery_'||region);end if;
  end if;
 end if;
 return new;
end
$f$;

-- Extend trigger column lists: derived changes must also be checked and recorded on close.
drop trigger if exists trg_validate_service_order_type_situation on public.service_orders;
create trigger trg_validate_service_order_type_situation before insert or update of service_type_id,situation_id,completed_at,cancelled_at on public.service_orders for each row execute function public.validate_service_order_type_situation();
drop trigger if exists trg_service_order_situation_started_at on public.service_orders;
create trigger trg_service_order_situation_started_at before insert or update of situation_id,equipment_received_at,is_solved,completed_at,cancelled_at on public.service_orders for each row execute function private.set_service_order_situation_started_at();
drop trigger if exists trg_track_service_order_situation_visit on public.service_orders;
create trigger trg_track_service_order_situation_visit after insert or update of situation_id,equipment_received_at,is_solved,completed_at,cancelled_at on public.service_orders for each row execute function private.track_service_order_situation_visit();

-- Preserve existing authorization checks; only adapt the event recognition and read payloads.
do $patch$
declare d text; a text; b text;
begin
 d:=pg_get_functiondef('public.validate_service_order_type_situation()'::regprocedure);
 a:='exists(select 1 from public.os_situations s where s.id=new.situation_id and s.organization_id=new.organization_id and s.automation_key is not null)';
 b:='private.order_type_flow_reserved(new.organization_id,new.service_type_id,new.situation_id)';
 if position(a in d)=0 then raise exception 'Contrato de validação de situação mudou';end if;
 execute replace(d,a,b);
 d:=replace(pg_get_functiondef('private.set_service_order_situation_started_at()'::regprocedure),chr(13),'');
 a:='new.situation_started_at := clock_timestamp();';
 if position(a in d)=0 then raise exception 'Contrato de início de situação mudou';end if;
 execute replace(d,a,'new.situation_started_at := coalesce(new.completed_at,new.cancelled_at,clock_timestamp());');
 d:=replace(pg_get_functiondef('private.track_service_order_situation_visit()'::regprocedure),chr(13),'');
 a:='  elsif new.completed_at is distinct from old.completed_at and new.completed_at is not null then';
 b:='  end if;'||chr(10)||'  if (new.completed_at is distinct from old.completed_at and new.completed_at is not null) or (new.cancelled_at is distinct from old.cancelled_at and new.cancelled_at is not null) then';
 if position(a in d)=0 then raise exception 'Contrato de histórico mudou';end if;
 execute replace(replace(d,a,b),'greatest(new.completed_at, entered_at)','greatest(coalesce(new.completed_at,new.cancelled_at), entered_at)');
 d:=pg_get_functiondef('public.load_service_types_configuration_v1(uuid)'::regprocedure);
 a:='''quote_workflow_enabled'', item.quote_workflow_enabled,';
 if position(a in d)=0 then raise exception 'Contrato de atendimento mudou';end if;
 d:=replace(d,a,a||chr(10)||'          ''situation_flow'', item.situation_flow,');
 a:='''hours'', item.hours,';
 if position(a in d)=0 then raise exception 'Contrato de situações mudou';end if;
 execute replace(d,a,a||chr(10)||'          ''automation_key'', item.automation_key,'||chr(10)||'          ''slug'', item.slug,');
 d:=pg_get_functiondef('public.load_orders_reference_data_v1(uuid)'::regprocedure);
 a:='''quote_workflow_enabled'', item.quote_workflow_enabled,';
 if position(a in d)=0 then raise exception 'Contrato de referência da OS mudou';end if;
 execute replace(d,a,a||chr(10)||'          ''situation_flow'', item.situation_flow,');
end
$patch$;


do $entry$
declare d text; a text; b text;
begin
 d:=pg_get_functiondef('public.create_service_order_return_v1(uuid,text,text)'::regprocedure);
 a:=' if v_situation is null then raise exception';
 b:=' select coalesce((select s.id from public.service_types st join public.os_situations s
      on s.organization_id=st.organization_id and s.is_active and (s.id=(st.situation_flow->''events''->>''return_started'')::uuid or (not coalesce(st.situation_flow->''events''?''return_started'',false) and s.automation_key=''assessment''))
      where st.organization_id=v_root.organization_id and st.id=v_root.service_type_id
        and (st.situation_flow->>''enabled'')::boolean is true),v_situation) into v_situation;
'||a;
 if position(a in d)=0 then raise exception 'Contrato de início do retorno mudou';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('public.reopen_service_order_as_new_v2(uuid,text)'::regprocedure);
 a:='  if v_situation is null then raise exception';
 b:='  if private.order_type_flow_enabled(v_source.organization_id,v_source.service_type_id)
     and not exists(select 1 from public.service_types st where st.id=v_source.service_type_id and st.organization_id=v_source.organization_id and st.is_disposal) then
    v_situation:=coalesce(private.order_type_flow_target(v_source.organization_id,v_source.service_type_id,''reopened'',''assessment''),v_situation);
  end if;
'||a;
 if position(a in d)=0 then raise exception 'Contrato de reabertura mudou';end if;
 execute replace(d,a,b);
 -- These existing creation RPCs do not set an intake mode. Allow their configured
 -- initial situations even when they are not part of the manual SLA list.
 d:=pg_get_functiondef('public.validate_service_order_type_situation()'::regprocedure);
 a:='if new.situation_id=private.order_flow_lifecycle_target(null::public.service_orders,new) then return new;end if;';
 b:=a||chr(10)||'    if new.order_intake_mode is null and new.situation_id=private.order_type_flow_target(new.organization_id,new.service_type_id,case when new.return_root_id is not null then ''return_started'' else ''reopened'' end,''assessment'') then return new;end if;';
 if position(a in d)=0 then raise exception 'Contrato de validação da entrada mudou';end if;
 execute replace(d,a,b);
end
$entry$;

-- Existing opt-in organizations receive the new default situations, never rewrite historical orders.
update public.organization_company_settings set automatic_order_situations=true where automatic_order_situations;
revoke all on function private.ensure_type_flow_defaults(uuid),private.validate_service_type_flow(),private.guard_configured_flow_situation(),private.order_type_flow_enabled(uuid,uuid),private.order_type_flow_target(uuid,uuid,text,text),private.order_type_flow_reserved(uuid,uuid,uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
