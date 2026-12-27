set local lock_timeout='3s';
-- Keep every existing session in the customer service purpose.
alter table public.whatsapp_channel_connections
 add column purpose text not null default 'service',
 add constraint whatsapp_channel_purpose_check check(purpose in ('service','operational')),
 add constraint whatsapp_operational_activation_guard check(purpose='service' or (state in ('not_connected','disconnected','error') and not webhook_ready));
-- Never reclassify an existing account and accidentally move its history.
create function private.guard_whatsapp_channel_purpose() returns trigger language plpgsql set search_path='' as $$
begin
 if new.purpose is distinct from old.purpose then
  raise exception 'A finalidade da sessão não pode ser alterada. Cadastre uma nova conexão.' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function private.guard_whatsapp_channel_purpose() from public,anon,authenticated;
create trigger guard_whatsapp_channel_purpose before update of purpose on public.whatsapp_channel_connections for each row execute function private.guard_whatsapp_channel_purpose();
-- Existing single-active index stays intact until the operational receiver,
-- sender, permissions and every legacy service selector are deployed and tested.
