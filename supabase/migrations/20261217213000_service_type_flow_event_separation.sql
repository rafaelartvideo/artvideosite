begin;
-- Special state is determined by the protected attempt, not by situation text.
create or replace function private.active_order_exit_kind(p_org uuid,p_order uuid) returns text
language sql stable security definer set search_path='' as $f$
 select case
 when exists(select 1 from private.order_disposal_attempts a where a.organization_id=p_org and a.service_order_id=p_order and a.cancelled_at is null and a.completed_at is null) then 'disposal'
 when exists(select 1 from private.order_unrepaired_return_attempts a where a.organization_id=p_org and a.service_order_id=p_order and a.cancelled_at is null and a.completed_at is null) then 'unrepaired'
 else null end
$f$;
revoke all on function private.active_order_exit_kind(uuid,uuid) from public,anon,authenticated;
create or replace function private.read_order_terminal_pending_kind(p_org uuid,p_order uuid) returns text
language sql stable security definer set search_path='' as $f$
 select case when auth.uid() is not null and exists(select 1 from public.service_orders o where o.organization_id=p_org and o.id=p_order and private.can_view_service_order(o.id)) then private.active_order_exit_kind(p_org,p_order) end
$f$;
revoke all on function private.read_order_terminal_pending_kind(uuid,uuid) from public,anon,authenticated;
grant execute on function private.read_order_terminal_pending_kind(uuid,uuid) to authenticated;
create or replace function public.terminal_pending_kind(p_order public.service_orders) returns text
language sql stable security invoker set search_path='' as $f$
 select private.read_order_terminal_pending_kind(p_order.organization_id,p_order.id)
$f$;
revoke all on function public.terminal_pending_kind(public.service_orders) from public,anon,authenticated;
grant execute on function public.terminal_pending_kind(public.service_orders) to authenticated;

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
 ('completed','Atendimento finalizado','#2563eb',array['atendimento-finalizado']),
 ('cancelled','Atendimento interrompido','#dc2626',array['atendimento-interrompido'])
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
-- Rename only unused, generated situations; never rewrite orders or a custom label.
update public.os_situations s set name=case s.automation_key when 'completed' then 'Atendimento finalizado' else 'Atendimento interrompido' end
where ((s.slug='auto-completed' and s.automation_key='completed' and lower(s.name)='os concluída') or (s.slug='auto-cancelled' and s.automation_key='cancelled' and lower(s.name)='cancelada'))
and not exists(select 1 from public.service_orders o where o.situation_id=s.id)
and not exists(select 1 from public.service_type_situations l where l.situation_id=s.id);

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
  if e.key not in ('created_store','created_dropoff','pickup_capital','pickup_interior','collected','received','visit','pickup_cancelled','quote_draft','quote_pending','quote_approved','quote_rejected','quote_renegotiation','solved','unsolved','delivery_capital','delivery_interior','delivered','delivery_cancelled','completed','cancelled','return_started','reopened','diagnosis_recorded','part_requested','part_approved','delivery_departed','return_classified','unrepaired_started','unrepaired_completed','disposal_started','disposal_completed') then raise exception 'Evento de situação inválido.' using errcode='22023';end if;
  if e.value='null'::jsonb then
   if e.key in ('created_store','created_dropoff','pickup_capital','pickup_interior','visit','return_started','reopened','unrepaired_started','unrepaired_completed','disposal_started','disposal_completed') then raise exception 'As situações iniciais não podem ficar vazias.' using errcode='22023';end if;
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
create or replace function private.order_flow_managed(p public.service_orders) returns boolean
language sql stable security definer set search_path='' as $f$
 select p.closure_outcome is null and (p.return_root_id is null or coalesce(p.return_classification,'analysis')<>'analysis') and private.active_order_exit_kind(p.organization_id,p.id) is null
   and private.order_type_flow_enabled(p.organization_id,p.service_type_id)
   and not exists(select 1 from public.service_types st where st.id=p.service_type_id and st.organization_id=p.organization_id and st.is_disposal)
$f$;
create or replace function private.order_flow_lifecycle_target(p_old public.service_orders,p_new public.service_orders) returns uuid
language plpgsql stable security definer set search_path='' as $f$
declare k text; fallback text; region text;
begin
 -- Never override a protected exit; its own RPC maps the event after validation.
 if p_new.closure_outcome is not null or private.active_order_exit_kind(p_new.organization_id,p_new.id) is not null or not private.order_type_flow_enabled(p_new.organization_id,p_new.service_type_id) or exists(select 1 from public.service_types st where st.id=p_new.service_type_id and st.organization_id=p_new.organization_id and st.is_disposal) then return null;end if;
 if p_old.id is not null and p_old.completed_at is null and p_old.cancelled_at is null then
  if p_new.cancelled_at is not null then return private.order_type_flow_target(p_new.organization_id,p_new.service_type_id,'cancelled','cancelled');end if;
  if p_new.completed_at is not null then return private.order_type_flow_target(p_new.organization_id,p_new.service_type_id,'completed','completed');end if;
 end if;
 if p_new.cancelled_at is not null or p_new.completed_at is not null then return null;end if;
 if p_old.id is null then
  if p_new.order_intake_mode is null or p_new.return_root_id is not null then return null;end if;
  if p_new.order_intake_mode='pickup' then
   region:=private.order_flow_region(p_new.organization_id,p_new.service_city,p_new.service_state);
   if region is null then raise exception 'Defina a cidade e região de coleta antes de abrir a OS.' using errcode='22023';end if;
   k:='pickup_'||region;fallback:=k;
  elsif p_new.order_intake_mode='dropoff' or (p_new.order_intake_mode='store' and cardinality(p_new.equipment_provisional_fields)>0) then k:='created_dropoff';fallback:='receipt';
  elsif p_new.order_intake_mode='onsite' then k:='visit';fallback:='visit';
  else k:='created_store';fallback:='assessment';end if;
 elsif p_old.completed_at is null and p_old.cancelled_at is null then
  if p_new.return_root_id is not null and coalesce(p_new.return_classification,'analysis')='analysis' then return null;end if;
  if p_new.return_root_id is not null and p_old.return_classification is distinct from p_new.return_classification then k:='return_classified';fallback:=null;
  elsif p_new.is_solved is true and p_old.is_solved is distinct from true then k:='solved';fallback:='solved';
  elsif p_new.is_solved is distinct from true and p_old.is_solved is true then
   k:='unsolved';fallback:=case when exists(select 1 from public.service_order_quote_proposals q where q.organization_id=p_new.organization_id and q.service_order_id=p_new.id and q.status='approved') then 'quote_approved' else 'assessment' end;
  elsif p_old.equipment_received_at is null and p_new.equipment_received_at is not null then k:='received';fallback:='assessment';
  elsif nullif(btrim(coalesce(p_old.diagnosis,'')),'') is null and nullif(btrim(coalesce(p_new.diagnosis,'')),'') is not null then k:='diagnosis_recorded';fallback:=null;end if;
 end if;
 return private.order_type_flow_target(p_new.organization_id,p_new.service_type_id,k,fallback);
end
$f$;
create or replace function private.set_order_flow_event(p_org uuid,p_order uuid,p_key text,p_received timestamptz default null) returns void
language plpgsql security definer set search_path='' as $f$
declare o public.service_orders; target uuid; received timestamptz; previous text:=coalesce(current_setting('app.order_flow_event',true),'');
begin
 select * into o from public.service_orders where id=p_order and organization_id=p_org for update;
 if not found or (o.return_root_id is not null and coalesce(o.return_classification,'analysis')='analysis') or o.closure_outcome is not null or o.completed_at is not null or o.cancelled_at is not null then return;end if;
 if exists(select 1 from public.service_types st where st.id=o.service_type_id and st.organization_id=o.organization_id and st.is_disposal) then return;end if;
 if private.order_flow_managed(o) then target:=private.order_type_flow_target(p_org,o.service_type_id,p_key,case p_key when 'collected' then 'receipt' when 'received' then 'assessment' when 'pickup_cancelled' then 'receipt' when 'delivery_cancelled' then 'solved' when 'quote_draft' then 'assessment' when 'quote_renegotiation' then 'assessment' when 'part_requested' then null when 'part_approved' then null when 'delivery_departed' then null else p_key end);end if;
 target:=coalesce(target,o.situation_id);
 received:=coalesce(o.order_intake_received_at,p_received);
 if target is not distinct from o.situation_id and received is not distinct from o.order_intake_received_at then return;end if;
 perform set_config('app.order_flow_event',o.id::text||':'||coalesce(target::text,'')||':'||coalesce(received::text,''),true);
 update public.service_orders set situation_id=target,order_intake_received_at=received where id=o.id and organization_id=p_org;
 perform set_config('app.order_flow_event',previous,true);
end
$f$;
create or replace function private.order_flow_from_logistics() returns trigger
language plpgsql security definer set search_path='' as $f$
declare o public.service_orders; k text; region text;
begin
 if new.order_id is null then return new;end if;
 if tg_op='UPDATE' and new.status is not distinct from old.status and new.order_id is not distinct from old.order_id then return new;end if;
 select * into o from public.service_orders where id=new.order_id and organization_id=new.organization_id;
 if not found or o.completed_at is not null or o.cancelled_at is not null or (o.return_root_id is not null and coalesce(o.return_classification,'analysis')='analysis') or o.closure_outcome is not null or private.active_order_exit_kind(o.organization_id,o.id) is not null then return new;end if;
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
drop trigger if exists aad_order_flow_lifecycle on public.service_orders;
create trigger aad_order_flow_lifecycle before insert or update of order_intake_mode,order_intake_received_at,order_type,situation_id,equipment_received_at,is_solved,completed_at,cancelled_at,diagnosis,return_classification on public.service_orders for each row execute function private.apply_order_flow_lifecycle();
drop trigger if exists trg_validate_service_order_type_situation on public.service_orders;
create trigger trg_validate_service_order_type_situation before insert or update of service_type_id,situation_id,completed_at,cancelled_at,diagnosis,return_classification on public.service_orders for each row execute function public.validate_service_order_type_situation();
drop trigger if exists trg_service_order_situation_started_at on public.service_orders;
create trigger trg_service_order_situation_started_at before insert or update of situation_id,equipment_received_at,is_solved,completed_at,cancelled_at,diagnosis,return_classification on public.service_orders for each row execute function private.set_service_order_situation_started_at();
drop trigger if exists trg_track_service_order_situation_visit on public.service_orders;
create trigger trg_track_service_order_situation_visit after insert or update of situation_id,equipment_received_at,is_solved,completed_at,cancelled_at,diagnosis,return_classification on public.service_orders for each row execute function private.track_service_order_situation_visit();

-- Part requests and confirmed departure are explicit system events. Defaults
-- for these additional events do not change a pre-existing operational flow.
create or replace function private.order_flow_from_part_request() returns trigger
language plpgsql security definer set search_path='' as $f$
declare k text; o public.service_orders;
begin
 if new.purpose is distinct from 'RESOLUTION' then return new;end if;
 if tg_op='UPDATE' and new.status is not distinct from old.status then return new;end if;
 k:=case new.status when 'PENDING' then 'part_requested' when 'APPROVED' then 'part_approved' else null end;
 if k is null then return new;end if;
 select * into o from public.service_orders where id=new.service_order_id and organization_id=new.organization_id;
 if found and o.completed_at is null and o.cancelled_at is null and o.is_solved is distinct from true then perform private.set_order_flow_event(o.organization_id,o.id,k);end if;
 return new;
end
$f$;
create trigger zz_order_flow_from_part_request after insert or update of status on public.service_order_part_requests for each row execute function private.order_flow_from_part_request();
create or replace function private.order_flow_from_displacement() returns trigger
language plpgsql security definer set search_path='' as $f$
declare j public.logistics_jobs;
begin
 select * into j from public.logistics_jobs where id=new.job_id and organization_id=new.organization_id and shift_id=new.shift_id;
 if found and j.kind='delivery' and j.status in ('assigned','loaded') and j.order_id is not null then
  perform private.set_order_flow_event(j.organization_id,j.order_id,'delivery_departed');
 end if;
 return new;
end
$f$;
create trigger zz_order_flow_from_displacement after insert on public.logistics_displacements for each row execute function private.order_flow_from_displacement();

-- Special destinations are selected only by the existing authorized start /
-- confirmation RPCs, after all evidence, finance and stock checks. Their
-- active attempt and closure_outcome remain authoritative.
create or replace function private.special_order_flow_target(p_org uuid,p_type uuid,p_event text,p_fallback uuid) returns uuid
language sql stable security definer set search_path='' as $f$
 select coalesce((select s.id from public.service_types t join public.os_situations s on s.organization_id=t.organization_id and s.id=(t.situation_flow->'events'->>p_event)::uuid and s.is_active
 where t.organization_id=p_org and t.id=p_type and (t.is_disposal or private.order_type_flow_enabled(p_org,p_type))),p_fallback)
$f$;
revoke all on function private.special_order_flow_target(uuid,uuid,text,uuid),private.order_flow_from_part_request(),private.order_flow_from_displacement() from public,anon,authenticated;

do $patch$
declare d text; a text; b text;
begin
 -- Nested updates still require the exact trigger-owned event and unchanged
 -- business data, regardless of legacy order intake or return type.
 d:=pg_get_functiondef('private.is_order_flow_nested_event(public.service_orders,public.service_orders)'::regprocedure);
 a:='and p_old.organization_id=p_new.organization_id and p_old.order_intake_mode is not null';
 if position(a in d)=0 then raise exception 'Contrato de evento interno mudou';end if;
 execute replace(d,a,'and p_old.organization_id=p_new.organization_id');

 d:=pg_get_functiondef('public.start_order_unrepaired_return_v1(uuid,uuid,text,text)'::regprocedure);
 a:='sid:=private.ensure_unrepaired_waiting_situation(p_organization_id);';
 if position(a in d)=0 then raise exception 'Contrato de início de devolução mudou';end if;
 execute replace(d,a,a||chr(10)||' sid:=private.special_order_flow_target(p_organization_id,o.service_type_id,''unrepaired_started'',sid);');
 d:=pg_get_functiondef('public.start_order_disposal_v1(uuid,uuid,text)'::regprocedure);
 a:='sid:=private.ensure_disposal_waiting_situation(p_organization_id);';
 if position(a in d)=0 then raise exception 'Contrato de início de descarte mudou';end if;
 execute replace(d,a,a||chr(10)||' sid:=private.special_order_flow_target(p_organization_id,o.service_type_id,''disposal_started'',sid);');
 d:=pg_get_functiondef('public.complete_order_terminal_exit_v1(uuid,uuid,text,uuid,uuid,text,jsonb,uuid)'::regprocedure);
 a:=' if v_situation_id is null then';
 if position(a in d)=0 then raise exception 'Contrato de confirmação especial mudou';end if;
 d:=replace(d,a,' v_situation_id:=private.special_order_flow_target(p_organization_id,v_order.service_type_id,case v_outcome when ''disposal_confirmed'' then ''disposal_completed'' else ''unrepaired_completed'' end,v_situation_id);'||chr(10)||a);
 a:='''completed_at'',v_now,''signature_request_id'',v_signature.id,';
 if position(a in d)=0 then raise exception 'Contrato de resultado especial mudou';end if;
 execute replace(d,a,a||chr(10)||' ''situation_id'',v_situation_id,');
 d:=pg_get_functiondef('public.validate_service_order_type_situation()'::regprocedure);
 a:='if private.is_order_flow_nested_event(old,new) or new.situation_id=private.order_flow_lifecycle_target(old,new) then return new;end if;';
 if position(a in d)=0 then raise exception 'Contrato de validação mudou';end if;
 execute replace(d,a,'if private.is_authorized_unrepaired_return_transition(old,new) then return new;end if;'||chr(10)||'    '||a);
 d:=pg_get_functiondef('public.get_service_order_workspace_v1(uuid,uuid)'::regprocedure);
 a:='''situation_id'', so.situation_id,';
 if position(a in d)=0 then raise exception 'Contrato de detalhes mudou';end if;
 execute replace(d,a,a||chr(10)||'    ''terminal_pending_kind'', private.active_order_exit_kind(so.organization_id,so.id),');
 d:=pg_get_functiondef('public.search_service_order_page_v3(uuid,integer,integer,text,text,text,text,text,uuid[],uuid[],uuid[],text,uuid[],text[],text[],jsonb,date,date,text,boolean,jsonb)'::regprocedure);
 a:='''situation'',';
 if position(a in d)=0 then raise exception 'Contrato de listagem mudou';end if;
 execute replace(d,a,'''terminal_pending_kind'', private.active_order_exit_kind(service_order.organization_id,service_order.id),'||chr(10)||'        '||a);
end
$patch$;
notify pgrst,'reload schema';
commit;
