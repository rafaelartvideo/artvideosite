begin;
-- Justificativas internas: o código continua opcional, a dispensa explícita exige motivo.
create table private.customer_whatsapp_justifications (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 actor_id uuid not null,
 customer_id uuid references public.customers(id) on delete cascade,
 order_id uuid references public.service_orders(id) on delete cascade,
 phone_e164 text not null check (phone_e164 ~ '^55[1-9][0-9]{9,10}$'),
 scope text not null check (scope in ('customer','order')),
 reason text not null check (char_length(reason) between 50 and 2000 and reason = btrim(regexp_replace(reason,'[[:space:]]+',' ','g'))),
 created_at timestamptz not null default now(),
 associated_at timestamptz,
 revoked_at timestamptz
);
alter table private.customer_whatsapp_justifications enable row level security;
revoke all on private.customer_whatsapp_justifications from public,anon,authenticated;
create index customer_wa_justification_pending_idx on private.customer_whatsapp_justifications(organization_id,actor_id,scope,phone_e164,created_at) where associated_at is null;
create index customer_wa_justification_customer_idx on private.customer_whatsapp_justifications(organization_id,customer_id,phone_e164,associated_at desc) where associated_at is not null and revoked_at is null;
create index customer_wa_justification_order_idx on private.customer_whatsapp_justifications(order_id) where order_id is not null;

create function public.reserve_customer_whatsapp_justification_v1(p_organization_id uuid,p_customer_ref uuid,p_phone text,p_scope text,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare customer uuid; phone text:=public.customer_whatsapp_canonical_v1(p_phone); why text:=btrim(regexp_replace(coalesce(p_reason,''),'[[:space:]]+',' ','g')); result uuid; uid uuid:=auth.uid();
begin
 if uid is null or p_scope not in ('customer','order') or p_scope is null
 or not exists(select 1 from public.my_organization_permissions(p_organization_id) p where
  (p_scope='customer' and p.permission_key in ('customers.create','customers.edit','customers.update','registrations.records.create','registrations.records.edit','sales.quick_customer','sales.create','pdv.sales.create','orders.create'))
  or (p_scope='order' and p.permission_key in ('orders.create','orders.edit','orders.update','orders.return','orders.return.create','orders.reopen','orders.reopen.create')))
 then raise exception 'Sem permissão para registrar justificativa.' using errcode='42501'; end if;
 if phone is null or char_length(why) not between 50 and 2000 then raise exception 'Informe uma justificativa de 50 a 2000 caracteres.' using errcode='22023'; end if;
 customer:=private.wa_validation_customer_v1(p_organization_id,p_customer_ref);
 if (p_customer_ref is not null and customer is null) or (p_scope='order' and customer is null) then raise exception 'Cliente indisponível nesta empresa.' using errcode='42501';end if;
 -- Pending entries are never shown; a failed/abandoned creation does not create a visible justification.
 delete from private.customer_whatsapp_justifications j where j.organization_id=p_organization_id and j.actor_id=uid and j.associated_at is null and j.created_at<now()-interval '30 minutes';
 insert into private.customer_whatsapp_justifications(organization_id,actor_id,customer_id,phone_e164,scope,reason)
 values(p_organization_id,uid,customer,phone,p_scope,why) returning id into result;
 return result;
end; $$;
revoke all on function public.reserve_customer_whatsapp_justification_v1(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.reserve_customer_whatsapp_justification_v1(uuid,uuid,text,text,text) to authenticated;

-- Association happens inside the actual customer/order transaction, not after a
-- successful create. A reservation is tied to actor, organization, phone and scope.
create function private.associate_customer_whatsapp_justification_v1() returns trigger language plpgsql security definer set search_path='' as $$
declare customer uuid; phone text; operation text; order_ref uuid; pending uuid;
begin
 if auth.uid() is null then return new;end if;
 if tg_table_name='customers' then
  customer:=new.id;phone:=public.customer_whatsapp_canonical_v1(new.whatsapp);operation:='customer';
  if tg_op='UPDATE' and public.customer_whatsapp_canonical_v1(old.whatsapp) is distinct from phone then
   update private.customer_whatsapp_justifications j set revoked_at=now()
    where j.organization_id=new.organization_id and j.customer_id=customer and j.associated_at is not null and j.revoked_at is null;
  end if;
 else
  customer:=new.customer_id;order_ref:=new.id;operation:='order';
  select public.customer_whatsapp_canonical_v1(c.whatsapp) into phone from public.customers c where c.id=customer and c.organization_id=new.organization_id;
 end if;
 if phone is null then return new;end if;
 select j.id into pending from private.customer_whatsapp_justifications j
 where j.organization_id=new.organization_id and j.actor_id=auth.uid() and j.scope=operation and j.phone_e164=phone
 and (j.customer_id=customer or (operation='customer' and tg_op='INSERT' and j.customer_id is null))
 and j.associated_at is null and j.created_at>now()-interval '30 minutes'
 order by j.created_at desc,j.id limit 1 for update skip locked;
 if pending is not null then
  update private.customer_whatsapp_justifications set customer_id=customer,order_id=order_ref,associated_at=now() where id=pending;
  -- A retry of an unsuccessful save must not feed a subsequent creation.
  delete from private.customer_whatsapp_justifications j where j.organization_id=new.organization_id and j.actor_id=auth.uid()
    and j.scope=operation and j.phone_e164=phone and (j.customer_id=customer or (operation='customer' and tg_op='INSERT' and j.customer_id is null)) and j.associated_at is null;
 end if;
 return new;
end; $$;
revoke all on function private.associate_customer_whatsapp_justification_v1() from public,anon,authenticated;
create trigger customer_wa_justification_associate after insert or update of whatsapp on public.customers for each row execute function private.associate_customer_whatsapp_justification_v1();
create trigger order_wa_justification_associate after insert on public.service_orders for each row execute function private.associate_customer_whatsapp_justification_v1();

-- Batch read: never expose an unassociated reason, another phone, or another organization.
create function public.customer_whatsapp_justification_marks_v1(p_organization_id uuid,p_customer_refs uuid[],p_phones text[],p_order_ids uuid[])
returns table(customer_ref uuid,phone text,order_id uuid,reason text,recorded_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.my_organization_permissions(p_organization_id) p
 where p.permission_key in ('customers.view','customers.details.view','customers.create','customers.edit','customers.update','orders.view','orders.details.view','orders.create','orders.edit','registrations.records.view','registrations.records.create','registrations.records.edit'))
 then raise exception 'Sem permissão para consultar justificativas.' using errcode='42501'; end if;
 if cardinality(p_customer_refs) is distinct from cardinality(p_phones) or cardinality(p_customer_refs) is distinct from cardinality(p_order_ids) or cardinality(p_customer_refs)>200 then raise exception 'Consulta inválida.' using errcode='22023';end if;
 return query select asked.ref,asked.number,asked.os,found.reason,found.associated_at
 from unnest(p_customer_refs,p_phones,p_order_ids) asked(ref,number,os)
 join public.customers c on c.id=private.wa_validation_customer_v1(p_organization_id,asked.ref) and c.organization_id=p_organization_id
 and public.customer_whatsapp_canonical_v1(c.whatsapp)=public.customer_whatsapp_canonical_v1(asked.number)
 cross join lateral (
  select j.reason,j.associated_at from private.customer_whatsapp_justifications j
  where j.organization_id=p_organization_id and j.customer_id=c.id and j.phone_e164=public.customer_whatsapp_canonical_v1(asked.number)
   and j.associated_at is not null and j.revoked_at is null
   and (asked.os is null or j.order_id=asked.os or j.scope='customer')
  order by case when asked.os is not null and j.order_id=asked.os then 0 else 1 end,j.associated_at desc,j.id limit 1
 ) found
 where (asked.os is null or exists(select 1 from public.service_orders so where so.id=asked.os and so.organization_id=p_organization_id and so.customer_id=c.id))
 and not exists(select 1 from public.customer_whatsapp_validations v where v.organization_id=p_organization_id and v.customer_id=c.id and v.phone_e164=public.customer_whatsapp_canonical_v1(asked.number) and v.revoked_at is null);
end; $$;
revoke all on function public.customer_whatsapp_justification_marks_v1(uuid,uuid[],text[],uuid[]) from public,anon,authenticated;
grant execute on function public.customer_whatsapp_justification_marks_v1(uuid,uuid[],text[],uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;
