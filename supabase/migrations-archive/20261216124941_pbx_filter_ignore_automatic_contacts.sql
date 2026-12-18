begin;
create or replace function private.pbx_operator_filter_identities_v1(p_org uuid,p_numbers text[])
returns table(number text,display_name text,source text,registered boolean,own_line boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.pbx_has_permission(p_org,'pbx.view') then
   raise exception 'Acesso negado.' using errcode='42501';
 end if;
 return query
 with wanted as (select distinct n from unnest(p_numbers) n where n is not null),
 registered_numbers as (
  select public.customer_whatsapp_canonical_v1(c.phone) as phone from public.customers c where c.organization_id=p_org and public.customer_whatsapp_canonical_v1(c.phone)=any(p_numbers)
  union select public.customer_whatsapp_canonical_v1(c.whatsapp) from public.customers c where c.organization_id=p_org and public.customer_whatsapp_canonical_v1(c.whatsapp)=any(p_numbers)
  union select c.phone_key from public.pbx_contacts c where c.organization_id=p_org and c.phone_key=any(p_numbers)
    and (private.pbx_identity_name_v4(c.display_name,c.phone_key) is not null or nullif(btrim(c.notes),'') is not null)
 )
 select w.n,r.display_name,r.source,exists(select 1 from registered_numbers a where a.phone=w.n),private.pbx_is_own_number_v3(p_org,w.n)
 from wanted w left join private.pbx_saved_identities_v4(p_org,p_numbers) r on r.number=w.n;
end $$;
revoke all on function private.pbx_operator_filter_identities_v1(uuid,text[]) from public,anon,authenticated;
grant execute on function private.pbx_operator_filter_identities_v1(uuid,text[]) to authenticated;
commit;