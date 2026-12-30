-- Desliga a voz na Artvideo sem mexer no restante do Uni. Chamadas abertas são marcadas para parar; a
-- vigia agendada as desliga no provedor em até 20 segundos, por isso NÃO desagende a vigia agora.
begin;
do $$
declare org uuid;
begin
 select id into strict org from public.organizations where slug='artvideo';
 update public.uni_agent_entitlements set
  features=features||'{"realtime_voice":false,"read_aloud":false,"voice_transcript":false}'::jsonb,
  voice_monthly_minutes=0,updated_at=now() where organization_id=org;
 update public.uni_voice_sessions set stop_reason='rollback' where organization_id=org and status<>'ended' and stop_reason is null;
end $$;
commit;
