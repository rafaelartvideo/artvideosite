-- Notificações automáticas de senha do Union Senhas enviadas pelo WhatsApp do módulo Atendimentos.
--
-- Cada envio fica SOMENTE nesta tabela. Ela não referencia conversas, mensagens, protocolos nem filas:
-- gravar a mensagem em union_whatsapp_messages exigiria protocolo (trigger union_whatsapp_assign_message_protocol)
-- e criar conversa para um contato novo geraria protocolo histórico. O webhook consulta esta tabela para
-- ignorar o eco da própria notificação (ver union-whatsapp-webhook).
--
-- Migration não destrutiva: só cria uma tabela nova, isolada por empresa e acessível apenas pelo service_role.

create table if not exists public.union_whatsapp_system_notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  channel_id uuid not null references public.whatsapp_channel_connections(id) on delete cascade,
  account_phone text not null,
  source text not null check (source = 'union-senhas'),
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9:_-]{8,120}$'),
  -- Mesmo UUID enviado à ponte como client_message_id; o WuzAPI o devolve como Id (sem hífens, maiúsculo).
  client_message_id uuid not null default gen_random_uuid(),
  provider_message_id text not null check (provider_message_id ~ '^[A-Za-z0-9_-]{4,180}$'),
  confirmed_provider_message_id text check (confirmed_provider_message_id is null or confirmed_provider_message_id ~ '^[A-Za-z0-9_-]{4,180}$'),
  recipient_phone text not null check (recipient_phone ~ '^55[1-9][0-9]9[0-9]{8}$'),
  recipient_jid text check (recipient_jid is null or recipient_jid ~ '^(?:[0-9]{5,20}@lid|55[1-9][0-9][0-9]{8,9}@s\.whatsapp\.net)$'),
  body_sha256 text not null check (body_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'unknown')),
  error_code text check (error_code is null or error_code ~ '^[a-z0-9_]{3,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);

-- Evita envio duplicado da mesma notificação (mesma empresa, origem e chave).
create unique index if not exists union_whatsapp_system_notifications_idempotency_uidx
  on public.union_whatsapp_system_notifications (organization_id, source, idempotency_key);

-- O webhook procura o eco pelo Id do provedor dentro do canal.
create unique index if not exists union_whatsapp_system_notifications_provider_uidx
  on public.union_whatsapp_system_notifications (channel_id, provider_message_id);
create index if not exists union_whatsapp_system_notifications_confirmed_idx
  on public.union_whatsapp_system_notifications (channel_id, confirmed_provider_message_id)
  where confirmed_provider_message_id is not null;
create index if not exists union_whatsapp_system_notifications_org_created_idx
  on public.union_whatsapp_system_notifications (organization_id, created_at desc);

alter table public.union_whatsapp_system_notifications enable row level security;

-- Sem política: nenhum usuário do CRM lê ou grava aqui pelo navegador. Só as Edge Functions
-- (queue-whatsapp-notify e union-whatsapp-webhook) acessam, com a chave de serviço.
revoke all on table public.union_whatsapp_system_notifications from public, anon, authenticated;
grant select, insert, update on table public.union_whatsapp_system_notifications to service_role;

comment on table public.union_whatsapp_system_notifications is
  'Notificações automáticas enviadas pelo WhatsApp do Atendimentos (ex.: senha do Union Senhas). Não cria conversa, protocolo nem fila; o webhook ignora o eco por provider_message_id.';
