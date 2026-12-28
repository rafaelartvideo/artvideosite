-- Reconcile only provider-verified LIDs, without rekeying, merging or creating records.
-- Cache results are evidence of the exact queried number, not canonical PN JIDs.
create or replace function private.wa_reconcile_verified_lid(p_org uuid,p_channel uuid,p_account text,p_lid text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_phone text;
  v_pairing timestamptz;
begin
  if p_lid is null or p_lid !~ '^[0-9]{5,20}@lid$' then return; end if;
  select last_connected_at into v_pairing from public.whatsapp_channel_connections
    where id=p_channel and organization_id=p_org and phone=p_account
      and provider='wuzapi' and state='connected' and webhook_ready;
  if not found then return; end if;
  if not exists(select 1 from public.union_whatsapp_contacts where organization_id=p_org and channel_id=p_channel and account_phone=p_account and chat_jid=p_lid and contact_phone is null)
     and not exists(select 1 from public.union_whatsapp_conversations where organization_id=p_org and channel_id=p_channel and account_phone=p_account and chat_jid=p_lid and contact_phone is null) then return; end if;
  -- Serializes reconciliation for competing proof for this identity.
  perform pg_advisory_xact_lock(hashtextextended(p_channel::text || ':' || p_account || ':' || p_lid,0));
  select split_part(phone_jid,'@',1) into v_phone
    from public.union_whatsapp_verified_jid_aliases
    where organization_id=p_org and channel_id=p_channel and account_phone=p_account and lid_jid=p_lid;
  if v_phone is null then
    -- Multiple independently queried numbers are ambiguous. Never infer the
    -- ninth digit, or choose an alternate match in the absence of exact evidence.
    select case when count(distinct n.requested_phone)=1 then min(n.requested_phone) end into v_phone
      from public.union_whatsapp_number_check_cache n
      cross join lateral jsonb_array_elements(case when jsonb_typeof(n.provider_result->'matches')='array'
        then n.provider_result->'matches' else '[]'::jsonb end) m
      where n.organization_id=p_org and n.channel_id=p_channel and n.account_phone=p_account
        and n.checked_at>=v_pairing
        and n.requested_phone ~ '^55[1-9][0-9][0-9]{8,9}$'
        and n.provider_result->>'status'='verified'
        and n.provider_result->>'requested'=n.requested_phone
        and m->>'jid'=p_lid and m->>'query'=n.requested_phone and m->>'phone'=n.requested_phone;
  end if;
  if v_phone is null or v_phone !~ '^[0-9]{10,15}$' then return; end if;
  -- Preserve existing values, and leave collisions for explicit review.
  if exists(select 1 from public.union_whatsapp_contacts where organization_id=p_org and channel_id=p_channel and account_phone=p_account
      and ((chat_jid=p_lid and contact_phone is not null and contact_phone<>v_phone)
        or (chat_jid<>p_lid and (contact_phone=v_phone or chat_jid=v_phone||'@s.whatsapp.net'))))
    or exists(select 1 from public.union_whatsapp_conversations where organization_id=p_org and channel_id=p_channel and account_phone=p_account
      and ((chat_jid=p_lid and contact_phone is not null and contact_phone<>v_phone)
        or (chat_jid<>p_lid and (contact_phone=v_phone or chat_jid=v_phone||'@s.whatsapp.net')))) then return; end if;
  update public.union_whatsapp_contacts set contact_phone=v_phone
    where organization_id=p_org and channel_id=p_channel and account_phone=p_account and chat_jid=p_lid and contact_phone is null;
  update public.union_whatsapp_conversations set contact_phone=v_phone
    where organization_id=p_org and channel_id=p_channel and account_phone=p_account and chat_jid=p_lid and contact_phone is null;
end;
$$;
revoke all on function private.wa_reconcile_verified_lid(uuid,uuid,text,text) from public,anon,authenticated;

create or replace function private.wa_reconcile_lid_on_evidence()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_lid text;
begin
  if tg_table_name='union_whatsapp_verified_jid_aliases' then
    perform private.wa_reconcile_verified_lid(new.organization_id,new.channel_id,new.account_phone,new.lid_jid);
  elsif tg_table_name='union_whatsapp_number_check_cache' then
    if new.provider_result->>'status'='verified' and jsonb_typeof(new.provider_result->'matches')='array' then
      for v_lid in select distinct m->>'jid' from jsonb_array_elements(new.provider_result->'matches') m
        where m->>'query'=new.requested_phone and m->>'phone'=new.requested_phone and m->>'jid' ~ '^[0-9]{5,20}@lid$'
      loop
        perform private.wa_reconcile_verified_lid(new.organization_id,new.channel_id,new.account_phone,v_lid);
      end loop;
    end if;
  else
    if new.contact_phone is null and new.chat_jid ~ '^[0-9]{5,20}@lid$' then
      perform private.wa_reconcile_verified_lid(new.organization_id,new.channel_id,new.account_phone,new.chat_jid);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.wa_reconcile_lid_on_evidence() from public,anon,authenticated;
create trigger wa_reconcile_lid_alias after insert or update on public.union_whatsapp_verified_jid_aliases
for each row execute function private.wa_reconcile_lid_on_evidence();
create trigger wa_reconcile_lid_check after insert or update on public.union_whatsapp_number_check_cache
for each row execute function private.wa_reconcile_lid_on_evidence();
create trigger wa_reconcile_lid_new_contact after insert on public.union_whatsapp_contacts
for each row when (new.contact_phone is null and new.chat_jid ~ '^[0-9]{5,20}@lid$')
execute function private.wa_reconcile_lid_on_evidence();
create trigger wa_reconcile_lid_new_conversation after insert on public.union_whatsapp_conversations
for each row when (new.contact_phone is null and new.chat_jid ~ '^[0-9]{5,20}@lid$')
execute function private.wa_reconcile_lid_on_evidence();

-- Backfill only the exact same provider proof, with the same collision guards.
do $$
declare r record;
begin
  for r in
    select organization_id,channel_id,account_phone,chat_jid from public.union_whatsapp_contacts where contact_phone is null and chat_jid ~ '^[0-9]{5,20}@lid$'
    union
    select organization_id,channel_id,account_phone,chat_jid from public.union_whatsapp_conversations where contact_phone is null and chat_jid ~ '^[0-9]{5,20}@lid$'
  loop
    perform private.wa_reconcile_verified_lid(r.organization_id,r.channel_id,r.account_phone,r.chat_jid);
  end loop;
end;
$$;
