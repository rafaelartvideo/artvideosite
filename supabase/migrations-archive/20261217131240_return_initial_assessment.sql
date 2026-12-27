begin;
-- Returns must start in assessment, not the first configured situation.
CREATE OR REPLACE FUNCTION public.create_service_order_return_v1(p_order_id uuid, p_reason text, p_classification text DEFAULT 'analysis'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_selected public.service_orders%rowtype;
 v_root public.service_orders%rowtype;
 v_id uuid; v_situation uuid;
begin
 if (select auth.uid()) is null then raise exception 'Sessao nao autenticada.' using errcode='42501'; end if;
 if nullif(btrim(coalesce(p_reason,'')),'') is null
    or length(btrim(p_reason)) < 5 or length(p_reason)>2000 then
   raise exception 'Descreva o motivo do retorno (5 a 2000 caracteres).' using errcode='23514';
 end if;
 if coalesce(p_classification,'analysis') <> 'analysis' then
   raise exception 'O retorno inicia sempre pelo diagnostico.' using errcode='23514';
 end if;
 select * into v_selected from public.service_orders where id=p_order_id;
 if not found then raise exception 'OS nao encontrada ou acesso negado.' using errcode='42501'; end if;
 select * into v_root from public.service_orders where id=coalesce(v_selected.return_root_id,v_selected.id);
 if not found or v_root.organization_id<>v_selected.organization_id then
   raise exception 'OS original indisponivel.' using errcode='42501';
 end if;
 if not private.has_effective_organization_permission(v_root.organization_id,'orders.create')
    or not private.is_organization_member(v_root.organization_id) then
   raise exception 'Sem permissao para iniciar retornos.' using errcode='42501';
 end if;
 if not exists (
   select 1 from public.service_types st
   where st.id=v_root.service_type_id and st.organization_id=v_root.organization_id
     and st.quote_workflow_enabled and st.generates_warranty
 ) then
   raise exception 'Retorno R1 disponivel somente para tipos com orcamento e garantia habilitada. Use Reabrir OS.'
     using errcode='23514';
 end if;
 if v_root.completed_at is null or v_root.cancelled_at is not null then
   raise exception 'Somente OS originais concluidas podem receber retornos.' using errcode='23514';
 end if;
 if v_selected.completed_at is null or v_selected.cancelled_at is not null then
   raise exception 'Conclua o atendimento atual antes de iniciar outro retorno.' using errcode='23514';
 end if;
 if not exists (
   select 1 from public.service_order_warranty_certificates c
    where c.service_order_id=v_selected.id and c.organization_id=v_selected.organization_id
      and c.starts_at <= (now() at time zone 'America/Sao_Paulo')::date
      and c.expires_at >= (now() at time zone 'America/Sao_Paulo')::date
 ) then
   raise exception 'Garantia vencida ou sem certificado. Abra uma nova OS.' using errcode='23514';
 end if;
 select s.id into v_situation
 from public.os_situations s
 where s.organization_id=v_root.organization_id and s.is_active
   and (s.automation_key='assessment' or (s.automation_key is null and lower(btrim(s.name)) in ('aguardando avaliação','aguardando avaliacao')))
   and (
     v_root.service_type_id is null
     or not exists(select 1 from public.service_type_situations sts
        where sts.service_type_id=v_root.service_type_id and sts.organization_id=v_root.organization_id)
     or exists(select 1 from public.service_type_situations sts
        where sts.service_type_id=v_root.service_type_id and sts.organization_id=v_root.organization_id and sts.situation_id=s.id)
   )
 order by case when s.automation_key='assessment' then 0 else 1 end, coalesce((select sts.sort_order from public.service_type_situations sts
   where sts.service_type_id=v_root.service_type_id and sts.organization_id=v_root.organization_id and sts.situation_id=s.id),s.sort_order),s.sort_order,s.id limit 1;
 if v_situation is null then raise exception 'Configure a situacao Aguardando Avaliacao ativa e permitida para este tipo de atendimento.' using errcode='23514'; end if;

 insert into public.service_orders
 (organization_id,customer_id,service_id,status_id,situation_id,
  brand_id,product_id,model,serial_number,accessories,equipment_condition,loose_parts,
  priority,equipment_type_id,equipment_brand_id,equipment_model_id,customer_equipment_id,
  seller_id,technician_id,service_type_id,order_type,
  service_state,service_city,service_street,service_zip_code,service_neighborhood,
  service_number,service_complement,service_address_source,service_customer_address_id,
  order_rules_snapshot,custom_field_values,return_root_id,return_reason,return_classification,customer_notes)
 values
 (v_root.organization_id,v_root.customer_id,v_root.service_id,v_root.status_id,v_situation,
  v_root.brand_id,v_root.product_id,v_root.model,v_root.serial_number,v_root.accessories,
  v_root.equipment_condition,v_root.loose_parts,
  v_root.priority,v_root.equipment_type_id,v_root.equipment_brand_id,v_root.equipment_model_id,
  v_root.customer_equipment_id,
  v_root.seller_id,v_root.technician_id,v_root.service_type_id,v_root.order_type,
  v_root.service_state,v_root.service_city,v_root.service_street,v_root.service_zip_code,
  v_root.service_neighborhood,v_root.service_number,v_root.service_complement,
  v_root.service_address_source,v_root.service_customer_address_id,
  v_root.order_rules_snapshot,coalesce(v_root.custom_field_values,'{}'::jsonb),
  v_root.id,btrim(p_reason),p_classification,btrim(p_reason))
 returning id into v_id;
 return v_id;
exception when unique_violation then
 raise exception 'Ja existe um retorno ativo para esta OS. Atualize e abra o retorno existente.' using errcode='23505';
end;
$function$;

-- Atomic, locked repair: suspend only the pre-diagnosis transition guard, then restore it.
-- All other tenant, type, audit and SLA guards remain enabled.
lock table public.service_orders in access exclusive mode;
alter table public.service_orders disable trigger prevent_return_situation_before_diagnosis;
with candidates as (
 select o.id, target.id as assessment_id
 from public.service_orders o
 join public.os_situations current_s on current_s.id=o.situation_id and current_s.organization_id=o.organization_id
 cross join lateral (
  select s.id from public.os_situations s
  where s.organization_id=o.organization_id and s.is_active
   and (s.automation_key='assessment' or (s.automation_key is null and lower(btrim(s.name)) in ('aguardando avaliação','aguardando avaliacao')))
   and (o.service_type_id is null
    or not exists(select 1 from public.service_type_situations st where st.organization_id=o.organization_id and st.service_type_id=o.service_type_id)
    or exists(select 1 from public.service_type_situations st where st.organization_id=o.organization_id and st.service_type_id=o.service_type_id and st.situation_id=s.id))
  order by case when s.automation_key='assessment' then 0 else 1 end,
   coalesce((select st.sort_order from public.service_type_situations st where st.organization_id=o.organization_id and st.service_type_id=o.service_type_id and st.situation_id=s.id),s.sort_order),s.sort_order,s.id limit 1
 ) target
 where o.return_root_id is not null and o.return_classification='analysis'
 and o.completed_at is null and o.cancelled_at is null and o.is_solved is not true
 and o.order_intake_mode is null and o.updated_at=o.created_at and o.situation_started_at=o.created_at
 and nullif(btrim(o.diagnosis),'') is null and nullif(btrim(o.solution),'') is null
 and (current_s.automation_key in ('quote_pending','pickup_capital','pickup_interior','visit','receipt')
  or (current_s.automation_key is null and lower(btrim(current_s.name)) in ('aguardando aprovação do orçamento','aguardando aprovacao do orcamento','aguardando coleta capital','aguardando coleta interior','aguardando atendimento em domicilio','aguardando atendimento em domicílio','aguardando recebimento')))
 and not exists(select 1 from public.service_order_quote_proposals q where q.service_order_id=o.id and q.organization_id=o.organization_id)
 and not exists(select 1 from public.logistics_jobs j where j.order_id=o.id and j.organization_id=o.organization_id)
 and not exists(select 1 from public.service_order_status_history h where h.service_order_id=o.id and h.organization_id=o.organization_id)
 and (select count(*) from public.service_order_situation_visits v where v.service_order_id=o.id)=1
)
update public.service_orders o set situation_id=c.assessment_id
from candidates c where o.id=c.id and o.situation_id is distinct from c.assessment_id
 and o.updated_at=o.created_at and o.completed_at is null and o.cancelled_at is null
 and o.return_classification='analysis' and o.is_solved is not true;
alter table public.service_orders enable trigger prevent_return_situation_before_diagnosis;
commit;
