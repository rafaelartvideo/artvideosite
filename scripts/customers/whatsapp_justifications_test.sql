-- Run after the existing disposable WhatsApp validation fixture.
do $$
declare
 org uuid:='00000000-0000-4000-8000-00000000000a';
 other_org uuid:='00000000-0000-4000-8000-00000000000b';
 actor uuid:='00000000-0000-4000-8000-000000000001';
 other_actor uuid:='00000000-0000-4000-8000-000000000002';
 c uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); other_c uuid:=gen_random_uuid();
 phone text:='11988887777';
 why text:='Cliente não recebeu o código no aparelho e confirmou o número presencialmente.';
 why_order text:='Cliente não conseguiu receber código no aparelho durante a abertura desta ordem.';
 mark text;
begin
 perform set_config('test.uid',actor::text,false);
 insert into public.test_permissions values(org,actor,'orders.create');
 begin
  perform public.reserve_customer_whatsapp_justification_v1(org,null,phone,'customer','curta');
  raise exception 'short reason accepted';
 exception when sqlstate '22023' then null;end;
 begin
  perform public.reserve_customer_whatsapp_justification_v1(org,null,phone,'customer',repeat(' ',100));
  raise exception 'whitespace accepted';
 exception when sqlstate '22023' then null;end;
 perform public.reserve_customer_whatsapp_justification_v1(org,null,phone,'customer',why);
 -- Pending reason cannot be attached to another employee or company.
 perform set_config('test.uid',other_actor::text,false);
 insert into public.customers(id,organization_id,whatsapp) values(other_c,other_org,phone);
 perform set_config('test.uid',actor::text,false);
 insert into public.customers(id,organization_id,whatsapp) values(c,org,phone);
 select m.reason into mark from public.customer_whatsapp_justification_marks_v1(org,array[c],array[phone],array[null::uuid]) m;
 perform public.t_check(mark=why,'justificativa de cadastro associada');
 perform public.t_check(not exists(select 1 from private.customer_whatsapp_justifications j where j.customer_id=other_c),'não vaza para outro cliente/empresa');
 perform public.reserve_customer_whatsapp_justification_v1(org,c,phone,'order',why_order);
 insert into public.service_orders values(o,org,c);
 select m.reason into mark from public.customer_whatsapp_justification_marks_v1(org,array[c],array[phone],array[o]) m;
 perform public.t_check(mark=why_order,'motivo específico da OS');
 perform public.t_check(not exists(select 1 from public.customer_whatsapp_justification_marks_v1(other_org,array[c],array[phone],array[null::uuid])),'organização não cruza');
 perform public.t_check(not exists(select 1 from public.customer_whatsapp_justification_marks_v1(org,array[c],array[phone],array[gen_random_uuid()])),'OS estranha não retorna motivo');
 insert into public.customer_whatsapp_validations(organization_id,customer_id,phone_e164,validated_by) values(org,c,public.customer_whatsapp_canonical_v1(phone),actor);
 perform public.t_check(not exists(select 1 from public.customer_whatsapp_justification_marks_v1(org,array[c],array[phone],array[o])),'validação oculta alerta');
 update public.customers set whatsapp='11988886666' where id=c;
 update public.customers set whatsapp=phone where id=c;
 perform public.t_check(not exists(select 1 from public.customer_whatsapp_justification_marks_v1(org,array[c],array[phone],array[o])),'número trocado não revive motivo antigo');
 perform public.t_check(not has_function_privilege('anon','public.reserve_customer_whatsapp_justification_v1(uuid,uuid,text,text,text)','execute'),'anon sem reserva');
 perform public.t_check(not has_table_privilege('authenticated','private.customer_whatsapp_justifications','select'),'sem leitura direta');
end $$;
