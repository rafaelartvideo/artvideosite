
begin;
alter table public.service_order_terminal_closures drop constraint if exists terminal_disposal_requires_signature;
create table private.order_disposal_attempts (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 service_order_id uuid not null references public.service_orders(id),
 prior_situation_id uuid not null references public.os_situations(id),
 waiting_situation_id uuid not null references public.os_situations(id),
 reason text not null check(length(btrim(reason))>=8),
 started_by uuid not null references auth.users(id),
 started_at timestamptz not null default now(),
 cancelled_by uuid references auth.users(id),
 cancelled_at timestamptz,
 completed_at timestamptz
);
alter table private.order_disposal_attempts enable row level security;
revoke all on private.order_disposal_attempts from public,anon,authenticated;
create unique index order_disposal_active_idx on private.order_disposal_attempts(service_order_id) where cancelled_at is null and completed_at is null;
create function private.ensure_disposal_waiting_situation(p_org uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
 insert into public.os_situations(organization_id,name,slug,color,hours,sort_order,is_active)
 values(p_org,'Aguardando descarte','aguardando-descarte','#d97706',168,coalesce((select max(sort_order)+1 from public.os_situations where organization_id=p_org),100),true)
 on conflict(organization_id,slug) do nothing;
 select id into sid from public.os_situations where organization_id=p_org and slug='aguardando-descarte' and is_active;
 if sid is null then raise exception 'Ative a situação Aguardando descarte.'; end if;
 insert into public.service_type_situations(organization_id,service_type_id,situation_id,use_default_hours,sla_hours,sort_order)
 select st.organization_id,st.id,sid,true,null,coalesce((select max(sort_order)+1 from public.service_type_situations ss where ss.service_type_id=st.id),100)
 from public.service_types st where st.organization_id=p_org
 and not exists(select 1 from public.service_type_situations ss where ss.service_type_id=st.id and ss.situation_id=sid)
 on conflict do nothing;
 return sid;
end; $$;
revoke all on function private.ensure_disposal_waiting_situation(uuid) from public,anon,authenticated;
do $$ declare o record; begin for o in select id from public.organizations loop perform private.ensure_disposal_waiting_situation(o.id); end loop; end; $$;

-- Reuse the existing narrowly scoped authorization for the situation-only transition.
create or replace function private.is_authorized_unrepaired_return_transition(p_old public.service_orders,p_new public.service_orders)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(current_setting('app.unrepaired_return_transition',true)='true',false)
 and auth.uid() is not null and p_old.completed_at is null and p_old.cancelled_at is null
 and p_new.completed_at is null and p_new.cancelled_at is null
 and p_old.situation_id is distinct from p_new.situation_id
 and private.is_organization_member(p_old.organization_id)
 and private.has_effective_organization_permission(p_old.organization_id,'orders.complete')
 and (to_jsonb(p_new)-'situation_id'-'situation_started_at'-'updated_at') is not distinct from (to_jsonb(p_old)-'situation_id'-'situation_started_at'-'updated_at')
 and exists(select 1 from (
   select organization_id,service_order_id,prior_situation_id,waiting_situation_id,cancelled_at,completed_at from private.order_unrepaired_return_attempts
   union all
   select organization_id,service_order_id,prior_situation_id,waiting_situation_id,cancelled_at,completed_at from private.order_disposal_attempts
 ) a where a.organization_id=p_old.organization_id and a.service_order_id=p_old.id
 and a.cancelled_at is null and a.completed_at is null
 and ((a.prior_situation_id=p_old.situation_id and a.waiting_situation_id=p_new.situation_id)
 or (a.waiting_situation_id=p_old.situation_id and a.prior_situation_id=p_new.situation_id)));
$$;

create function public.get_order_disposal_v1(p_organization_id uuid,p_order_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a jsonb;
begin
 if auth.uid() is null or not private.is_organization_member(p_organization_id) or not private.has_effective_organization_permission(p_organization_id,'orders.complete') then raise exception 'Sem permissão para descarte.' using errcode='42501'; end if;
 select to_jsonb(d) into a from private.order_disposal_attempts d where organization_id=p_organization_id and service_order_id=p_order_id and cancelled_at is null and completed_at is null;
 return a;
end; $$;
create function public.start_order_disposal_v1(p_organization_id uuid,p_order_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.service_orders%rowtype; a private.order_disposal_attempts%rowtype; sid uuid;
begin
 if auth.uid() is null or not private.is_organization_member(p_organization_id) or not private.has_effective_organization_permission(p_organization_id,'orders.complete') then raise exception 'Sem permissão para descarte.' using errcode='42501'; end if;
 select * into o from public.service_orders where id=p_order_id and organization_id=p_organization_id for update;
 if not found or o.completed_at is not null or o.cancelled_at is not null then raise exception 'OS inexistente ou encerrada.'; end if;
 if length(btrim(coalesce(p_reason,'')))<8 then raise exception 'Informe o motivo do descarte.'; end if;
 if o.return_root_id is not null and coalesce(o.return_classification,'analysis')='analysis' then raise exception 'Classifique o retorno antes do descarte.'; end if;
 if exists(select 1 from private.order_unrepaired_return_attempts where service_order_id=o.id and cancelled_at is null and completed_at is null) then raise exception 'Cancele a devolução pendente antes do descarte.'; end if;
 if exists(select 1 from public.service_order_terminal_closures where service_order_id=o.id) then raise exception 'A OS já possui encerramento.'; end if;
 if exists(select 1 from public.service_types st where st.id=o.service_type_id and st.organization_id=o.organization_id and ((o.return_root_id is null and st.quote_workflow_enabled) or (o.return_root_id is not null and o.return_classification in ('unrelated','not_covered'))))
 and not exists(select 1 from public.service_order_quote_proposals q where q.service_order_id=o.id and q.organization_id=o.organization_id and q.status in ('approved','rejected'))
 then raise exception 'Decida o orçamento antes de iniciar o descarte.'; end if;
 if exists(select 1 from public.financial_entries f where f.organization_id=o.organization_id and f.origin_type='service_order' and f.origin_reference=o.id::text and f.approval_status is distinct from 'cancelled' and f.approval_status is distinct from 'reversed') then raise exception 'Regularize os títulos financeiros antes do descarte.'; end if;
 select * into a from private.order_disposal_attempts where service_order_id=o.id and cancelled_at is null and completed_at is null;
 if found then return to_jsonb(a); end if;
 sid:=private.ensure_disposal_waiting_situation(p_organization_id);
 insert into private.order_disposal_attempts(organization_id,service_order_id,prior_situation_id,waiting_situation_id,reason,started_by)
 values(p_organization_id,o.id,o.situation_id,sid,btrim(p_reason),auth.uid()) returning * into a;
 perform set_config('app.unrepaired_return_transition','true',true);
 update public.service_orders set situation_id=sid,updated_at=now() where id=o.id and organization_id=p_organization_id;
 perform set_config('app.unrepaired_return_transition','false',true);
 return to_jsonb(a);
end; $$;
create function public.cancel_order_disposal_v1(p_organization_id uuid,p_order_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare o public.service_orders%rowtype; a private.order_disposal_attempts%rowtype;
begin
 if auth.uid() is null or not private.is_organization_member(p_organization_id) or not private.has_effective_organization_permission(p_organization_id,'orders.complete') then raise exception 'Sem permissão para descarte.' using errcode='42501'; end if;
 select * into o from public.service_orders where id=p_order_id and organization_id=p_organization_id for update;
 if not found or o.completed_at is not null or o.cancelled_at is not null then raise exception 'OS inexistente ou encerrada.'; end if;
 select * into a from private.order_disposal_attempts where service_order_id=o.id and organization_id=p_organization_id and cancelled_at is null and completed_at is null;
 if not found then raise exception 'Não existe descarte pendente.'; end if;
 if exists(select 1 from public.document_signature_requests r join public.print_templates t on t.id=r.print_template_id and t.organization_id=r.organization_id where r.organization_id=p_organization_id and r.service_order_id=o.id and t.document_type='TERMO_DESCARTE' and r.created_at>=a.started_at and r.status='signed') then raise exception 'O termo de descarte já foi assinado. Regularize a autorização antes de cancelar.'; end if;
 perform set_config('app.unrepaired_return_transition','true',true);
 update public.service_orders set situation_id=a.prior_situation_id,updated_at=now() where id=o.id and organization_id=p_organization_id;
 update private.order_disposal_attempts set cancelled_at=now(),cancelled_by=auth.uid() where id=a.id;
 perform set_config('app.unrepaired_return_transition','false',true);
end; $$;
revoke all on function public.get_order_disposal_v1(uuid,uuid),public.start_order_disposal_v1(uuid,uuid,text),public.cancel_order_disposal_v1(uuid,uuid) from public,anon;
grant execute on function public.get_order_disposal_v1(uuid,uuid),public.start_order_disposal_v1(uuid,uuid,text),public.cancel_order_disposal_v1(uuid,uuid) to authenticated;

create function private.guard_order_disposal_transition() returns trigger
language plpgsql security definer set search_path='' as $$
declare a private.order_disposal_attempts%rowtype; waiting boolean;
begin
 waiting:=exists(select 1 from public.os_situations s where s.id=new.situation_id and s.organization_id=new.organization_id and s.slug='aguardando-descarte');
 if tg_op='INSERT' then if waiting then raise exception 'Inicie o descarte pelo fluxo da OS.'; end if; return new; end if;
 select * into a from private.order_disposal_attempts where service_order_id=old.id and organization_id=old.organization_id and cancelled_at is null and completed_at is null;
 if found then
  if private.is_authorized_unrepaired_return_transition(old,new) and ((old.situation_id=a.prior_situation_id and new.situation_id=a.waiting_situation_id) or (old.situation_id=a.waiting_situation_id and new.situation_id=a.prior_situation_id)) then return new; end if;
  if old.completed_at is null and new.completed_at is not null and new.closure_outcome='disposal_confirmed' and current_setting('app.special_order_exit',true)='true' then
   if not exists(select 1 from public.service_order_terminal_closures c left join public.document_signature_requests r on r.id=c.signature_request_id
    where c.service_order_id=old.id and c.organization_id=old.organization_id and c.outcome='disposal_confirmed' and c.reason=a.reason
    and (c.signature_request_id is null or (r.created_at>=a.started_at and r.signed_at>=a.started_at))
    and exists(select 1 from public.service_order_situation_media m where m.organization_id=old.organization_id and m.service_order_id=old.id and m.media_id=c.evidence_media_id and m.created_at>=a.started_at))
   then raise exception 'Confirme a evidência do descarte atual.'; end if;
   update private.order_disposal_attempts set completed_at=new.completed_at where id=a.id;
   return new;
  end if;
  if new.situation_id is distinct from old.situation_id or new.completed_at is distinct from old.completed_at or new.cancelled_at is distinct from old.cancelled_at or new.status_id is distinct from old.status_id or new.is_solved is distinct from old.is_solved or new.closure_outcome is distinct from old.closure_outcome then raise exception 'Confirme ou cancele o descarte pendente pelo modal.'; end if;
 elsif waiting or (new.closure_outcome='disposal_confirmed' and old.completed_at is null and new.completed_at is not null) then raise exception 'Inicie o descarte antes de confirmar a destinação.'; end if;
 return new;
end; $$;
revoke all on function private.guard_order_disposal_transition() from public,anon,authenticated;
create trigger trg_guard_order_disposal_transition before insert or update of situation_id,completed_at,cancelled_at,status_id,is_solved,closure_outcome on public.service_orders for each row execute function private.guard_order_disposal_transition();

create function private.guard_quote_during_disposal() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from private.order_disposal_attempts a where a.service_order_id=old.service_order_id and a.organization_id=old.organization_id and a.cancelled_at is null and a.completed_at is null) then raise exception 'Cancele o descarte pendente antes de alterar o orçamento.'; end if;
 if tg_op='DELETE' then return old; end if; return new;
end; $$;
revoke all on function private.guard_quote_during_disposal() from public,anon,authenticated;
create trigger trg_guard_quote_during_disposal before update or delete on public.service_order_quote_proposals for each row execute function private.guard_quote_during_disposal();
create or replace function public.complete_order_terminal_exit_v1(
 p_organization_id uuid,p_order_id uuid,p_outcome text,
 p_signature_request_id uuid,p_evidence_media_id uuid,p_reason text,
 p_stock_decisions jsonb default '[]'::jsonb,p_disposal_partner_id uuid default null
) returns jsonb
language plpgsql security definer set search_path=''
as $body$
declare
 v_order public.service_orders%rowtype;
 v_signature public.document_signature_requests%rowtype;
 v_now timestamptz:=now();
 v_outcome text:=btrim(coalesce(p_outcome,''));
 v_doc_type text;
 v_attachment_type text;
 v_situation_id uuid;
 v_partner uuid;
 v_closure_id uuid;
 v_movement_id uuid;
 v_part record;
 v_stock_item jsonb;
 v_stock_state text;
 v_return_qty numeric;
 v_count integer:=0;
 v_total_return numeric:=0;
 v_stock_snapshot jsonb;
begin
 if auth.uid() is null
 or not private.has_effective_organization_permission(p_organization_id,'orders.complete')
 or not private.is_organization_member(p_organization_id)
 then raise exception 'Você não tem permissão para encerrar esta OS.' using errcode='42501'; end if;
 if v_outcome not in ('disposal_confirmed','returned_unrepaired') then
  raise exception 'Tipo de encerramento não suportado.' using errcode='22023'; end if;
 if length(btrim(coalesce(p_reason,'')))<8 then
  raise exception 'Informe um motivo de encerramento com pelo menos 8 caracteres.' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_stock_decisions,'[]'::jsonb))<>'array' then
  raise exception 'Informe a conferência de peças em formato válido.' using errcode='22023'; end if;
 select * into v_order from public.service_orders
 where id=p_order_id and organization_id=p_organization_id for update;
 if not found then raise exception 'OS não encontrada nesta empresa.' using errcode='P0002'; end if;
 if v_order.completed_at is not null or v_order.cancelled_at is not null then
  raise exception 'A OS já foi concluída ou cancelada.' using errcode='22023'; end if;
 if exists(select 1 from public.service_order_terminal_closures c where c.service_order_id=p_order_id) then
  raise exception 'Esta OS já possui um encerramento registrado.' using errcode='23505'; end if;

 -- Um orçamento rejeitado deve usar o mesmo fechamento assinado, sem aplicar
 -- itens comerciais nem contornar compromissos financeiros anteriores.
 if v_outcome='returned_unrepaired' then
  if exists(select 1 from public.service_order_quote_proposals q
      where q.organization_id=p_organization_id and q.service_order_id=p_order_id
        and q.applied_at is not null) then
   raise exception 'O orçamento já foi aplicado à execução. Revise os itens antes de devolver.' using errcode='23514';
  end if;
  if exists(select 1 from public.financial_entries f
      where f.organization_id=p_organization_id and f.origin_type='service_order'
        and f.origin_reference=p_order_id::text
        and f.approval_status is distinct from 'cancelled'
        and f.approval_status is distinct from 'reversed') then
   raise exception 'Esta OS possui títulos financeiros. Regularize antes da devolução.' using errcode='23514';
  end if;
 end if;

 v_doc_type:=case v_outcome when 'disposal_confirmed' then 'TERMO_DESCARTE'
   else 'TERMO_DEVOLUCAO_SEM_REPARO' end;
 v_attachment_type:=case v_outcome when 'disposal_confirmed' then 'evidência de descarte'
   else 'evidência de devolução' end;
 if p_signature_request_id is not null then
 select r.* into v_signature
 from public.document_signature_requests r
 join public.print_templates t on t.id=r.print_template_id and t.organization_id=r.organization_id
 where r.id=p_signature_request_id and r.organization_id=p_organization_id
 and r.service_order_id=p_order_id and r.status='signed'
 and r.signed_at is not null and r.final_pdf_storage_path is not null
 and r.final_pdf_hash is not null and t.document_type=v_doc_type
 and t.require_external_signature=true and t.require_employee_signature=true;
 if not found then raise exception
  'O termo deste encerramento precisa estar assinado pelo cliente e pela assistência, com PDF finalizado.'
  using errcode='23514'; end if;
 end if;

 if not exists(
  select 1 from public.service_order_situation_media a
  join public.attachment_types t on t.id=a.attachment_type_id and t.organization_id=p_organization_id
  join public.media m on m.id=a.media_id and m.organization_id=p_organization_id
  where a.organization_id=p_organization_id and a.service_order_id=p_order_id
    and a.situation_id is null and a.media_id=p_evidence_media_id
    and lower(btrim(t.name))=v_attachment_type
    and m.bucket_id='service-images' and nullif(m.storage_path,'') is not null
 ) then raise exception 'Anexe a evidência correspondente antes de confirmar o encerramento.' using errcode='23514'; end if;

 if v_outcome='disposal_confirmed' then
  v_partner:=p_disposal_partner_id;
  if v_partner is not null and not exists(
    select 1 from public.entities e join public.entity_roles role on role.entity_id=e.id
      where e.id=v_partner and e.organization_id=p_organization_id and e.is_active
        and role.role='partner' and role.is_active
  ) then raise exception 'Informe uma instituição destinatária cadastrada como Parceiro.' using errcode='23503'; end if;
 end if;

 -- Na UI cada saída efetiva terá uma decisão: recuperada, instalada, danificada ou não recuperada.
 -- A ação não altera o estoque se não houver confirmação explícita de TODAS as peças.
 for v_part in
  select inventory_item_id,
    round(sum(case when movement_type='OUT' then quantity else -quantity end),3) qty
  from public.inventory_movements
  where organization_id=p_organization_id and service_order_id=p_order_id
    and movement_type in ('OUT','IN') and movement_origin in ('service_order','return')
  group by inventory_item_id
  having sum(case when movement_type='OUT' then quantity else -quantity end)>0
 loop
  v_count:=v_count+1;
  select item into v_stock_item from jsonb_array_elements(p_stock_decisions) item
    where item->>'inventory_item_id'=v_part.inventory_item_id::text limit 1;
  if v_stock_item is null
    or (select count(*) from jsonb_array_elements(p_stock_decisions) item
      where item->>'inventory_item_id'=v_part.inventory_item_id::text)<>1 then
    raise exception 'Confirme o destino de cada peça retirada do estoque.' using errcode='22023'; end if;
  v_stock_state:=v_stock_item->>'decision';
  if v_stock_state is null or v_stock_state not in ('reusable','installed','damaged','not_recovered') then
    raise exception 'Destino da peça inválido.' using errcode='22023'; end if;
  if v_stock_state='reusable' then
    if v_stock_item->>'physical_confirmed' is distinct from 'true' then
     raise exception 'A devolução da peça deve ter conferência física confirmada.' using errcode='22023'; end if;
    begin
      v_return_qty:=round((v_stock_item->>'return_qty')::numeric,3);
    exception when others then
      raise exception 'Quantidade recuperada inválida.' using errcode='22023';
    end;
    if v_return_qty is null or v_return_qty<=0 or v_return_qty>v_part.qty then
      raise exception 'Quantidade recuperada maior que a saída ou inválida.' using errcode='22023'; end if;
    if not private.has_effective_organization_permission(p_organization_id,'inventory.movements.create') then
      raise exception 'Para devolver peças, o operador também precisa da permissão de movimentar estoque.' using errcode='42501'; end if;
  end if;
 end loop;
 if jsonb_array_length(coalesce(p_stock_decisions,'[]'::jsonb))<>v_count then
   raise exception 'A relação de peças foi alterada. Atualize a conferência antes de confirmar.' using errcode='22023'; end if;

 select id into v_situation_id from public.os_situations
 where organization_id=p_organization_id and
 slug=case v_outcome when 'disposal_confirmed' then 'descarte' else 'equipamento-devolvido-sem-reparo' end
 and is_active order by created_at limit 1;
 if v_situation_id is null then
  raise exception 'A situação de encerramento não foi configurada para esta empresa.' using errcode='23503'; end if;

 insert into public.service_order_terminal_closures(
  organization_id,service_order_id,outcome,reason,signature_request_id,
  evidence_media_id,disposal_partner_id,confirmed_by,confirmed_at,order_snapshot
 ) values(
  p_organization_id,p_order_id,v_outcome,btrim(p_reason),v_signature.id,
  p_evidence_media_id,v_partner,auth.uid(),v_now,
  jsonb_build_object(
    'os_number',v_order.os_number,'customer_id',v_order.customer_id,
    'equipment_serial_number',v_order.serial_number,'equipment_model_id',v_order.equipment_model_id,
    'prior_situation_id',v_order.situation_id,'prior_status_id',v_order.status_id,
    'signature_pdf_hash',v_signature.final_pdf_hash
  )
 ) returning id into v_closure_id;

 for v_part in
  select inventory_item_id,
    round(sum(case when movement_type='OUT' then quantity else -quantity end),3) qty
  from public.inventory_movements
  where organization_id=p_organization_id and service_order_id=p_order_id
    and movement_type in ('OUT','IN') and movement_origin in ('service_order','return')
  group by inventory_item_id
  having sum(case when movement_type='OUT' then quantity else -quantity end)>0
 loop
  select item into v_stock_item from jsonb_array_elements(p_stock_decisions) item
    where item->>'inventory_item_id'=v_part.inventory_item_id::text limit 1;
  v_stock_state:=v_stock_item->>'decision';
  v_return_qty:=case when v_stock_state='reusable'
    then round((v_stock_item->>'return_qty')::numeric,3) else 0 end;
  v_movement_id:=null;
  if v_return_qty>0 then
    v_movement_id:=public.record_inventory_movement(
      p_organization_id,v_part.inventory_item_id,'IN',v_return_qty,null,
      (select coalesce(average_cost,purchase_price,0) from public.inventory_items
       where id=v_part.inventory_item_id and organization_id=p_organization_id),
      'Reintegração física de peça · OS #'||v_order.os_number,
      null,p_order_id,'return','Devolução conferida no encerramento '||v_outcome,'un');
    v_total_return:=v_total_return+v_return_qty;
  end if;
  insert into public.service_order_terminal_stock_lines(
   closure_id,organization_id,inventory_item_id,quantity_outstanding,
   quantity_restored,decision,movement_id,confirmed_by
  ) values(
   v_closure_id,p_organization_id,v_part.inventory_item_id,v_part.qty,
   v_return_qty,v_stock_state,v_movement_id,auth.uid());
 end loop;

 perform set_config('app.special_order_exit','true',true);
 perform set_config('app.resolve_service_order','true',true);
 perform set_config('app.complete_service_order','true',true);
 update public.service_orders set
  situation_id=v_situation_id,is_solved=(v_outcome='disposal_confirmed'),
  completed_at=v_now,completed_by=auth.uid(),closure_outcome=v_outcome,
  service_price=0,parts_total=0,subtotal=0,final_total=0,
  discount_type='amount',discount_percentage=0,discount_amount=0,
  updated_at=v_now
 where id=p_order_id and organization_id=p_organization_id;
 perform set_config('app.complete_service_order','false',true);
 perform set_config('app.resolve_service_order','false',true);
 perform set_config('app.special_order_exit','false',true);

 if v_outcome in ('returned_unrepaired','disposal_confirmed') then
  update public.financial_losses set status='confirmed',confirmed_at=v_now
  where service_order_id=p_order_id and organization_id=p_organization_id
  and source_type='rejected_service_order_quote' and status='pending_return';
 end if;

 select coalesce(jsonb_agg(jsonb_build_object(
  'inventory_item_id',stock.inventory_item_id,'name',product.name,'sku',product.sku,
  'quantity_outstanding',stock.quantity_outstanding,
  'quantity_restored',stock.quantity_restored,'decision',stock.decision,
  'movement_id',stock.movement_id
 ) order by product.name),'[]'::jsonb)
 into v_stock_snapshot
 from public.service_order_terminal_stock_lines stock
 join public.inventory_items product on product.id=stock.inventory_item_id
   and product.organization_id=stock.organization_id
 where stock.closure_id=v_closure_id;
 update public.service_order_terminal_closures
 set stock_snapshot=v_stock_snapshot where id=v_closure_id;

 return jsonb_build_object(
 'id',v_closure_id,'order_id',p_order_id,'outcome',v_outcome,
 'completed_at',v_now,'signature_request_id',v_signature.id,
 'returned_to_stock',v_total_return);
end;
$body$;
revoke all on function public.complete_order_terminal_exit_v1(uuid,uuid,text,uuid,uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.complete_order_terminal_exit_v1(uuid,uuid,text,uuid,uuid,text,jsonb,uuid) to authenticated;


commit;
