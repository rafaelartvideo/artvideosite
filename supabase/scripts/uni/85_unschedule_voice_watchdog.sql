-- Só depois do 81 e de não haver chamada aberta: remove o agendamento da vigia. Tabelas e colunas ficam
-- (são aditivas e compatíveis com a função publicada antes da voz).
do $$
begin
 if exists(select 1 from public.uni_voice_sessions where status<>'ended') then
  raise exception 'Há conversa por voz aberta: aguarde a vigia encerrar antes de desagendar';
 end if;
 perform cron.unschedule('uni-voice-watchdog');
end $$;
