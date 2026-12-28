-- O Histórico da OS contém registros escritos pela equipe, não eventos operacionais.
-- As notas automáticas legadas ficam preservadas, com a origem identificada,
-- e as novas justificativas operacionais ficam na auditoria privada da OS.
begin;

alter table public.service_order_history_notes
  add column entry_source text not null default 'manual'
  check (entry_source in ('manual', 'legacy_automatic', 'daily_note'));
alter table public.service_order_history_notes alter column entry_source drop default;

-- Classificar apenas os formatos produzidos pelo código antigo. Não excluir
-- linhas nem modificar o texto, autor, data ou vínculos das notas existentes.
alter table public.service_order_history_notes disable trigger universal_audit_row_changes;
update public.service_order_history_notes
set entry_source = 'legacy_automatic'
where btrim(content) ~ $pattern$^Nota fiscal vinculada à OS \(NF(C)?-e(?:[ ,][^)]*)?\)\. Chave de acesso: [0-9A-Z]{44}\. Origem: $pattern$
   or btrim(content) ~ $pattern$^Recebimento físico confirmado\.( Equipamento preenchido: .+\.)?$$pattern$
   or btrim(content) ~ $pattern$^Orçamento versão [0-9]+ aprovado\. Conciliação: .+\. Total anterior: R\$ $pattern$
   or btrim(content) ~ $pattern$^Orçamento versão [0-9]+ reaberto para renegociação\. Justificativa: $pattern$
   or btrim(content) ~ $pattern$^Equipamento devolvido após reprovação do orçamento v[0-9]+\. Motivo: .+\. Recebido por: $pattern$;
alter table public.service_order_history_notes enable trigger universal_audit_row_changes;

create table private.service_order_automatic_audit (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  service_order_id uuid not null,
  author_id uuid,
  content text not null,
  created_at timestamptz not null default now()
);
alter table private.service_order_automatic_audit enable row level security;
revoke all on private.service_order_automatic_audit from public, anon, authenticated;
create index service_order_automatic_audit_org_order_idx
  on private.service_order_automatic_audit(organization_id, service_order_id, created_at desc);

insert into private.service_order_automatic_audit
  (id, organization_id, service_order_id, author_id, content, created_at)
select id, organization_id, service_order_id, author_id, content, created_at
from public.service_order_history_notes where entry_source = 'legacy_automatic';

-- Novos eventos também chegam ao log universal (módulo orders).
create trigger universal_audit_row_changes
after insert on private.service_order_automatic_audit
for each row execute function private.audit_log_row_change();

-- Preservar os critérios originais de acesso por empresa e permissão. A
-- Nota do dia depende do FK para ler seu texto, mas não entra no Histórico.
-- As consultas da OS e do técnico selecionam exclusivamente 'manual'.
alter policy service_order_history_notes_tenant_select
on public.service_order_history_notes using (
  entry_source in ('manual', 'daily_note') and organization_id is not null
  and private.can_access_service_order_child(service_order_id, 'orders.section.history', 'read')
);
alter policy service_order_history_notes_tenant_insert
on public.service_order_history_notes with check (
  entry_source in ('manual', 'daily_note') and organization_id is not null
  and author_id = (select auth.uid())
  and private.can_access_service_order_child(service_order_id, 'orders.history.create', 'manage')
);

create function private.enforce_manual_order_history_note()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.entry_source is null or new.entry_source not in ('manual', 'daily_note') then
    raise exception 'O histórico da OS aceita somente registros manuais.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_manual_order_history_note() from public, anon, authenticated;
create trigger enforce_manual_order_history_note
before insert on public.service_order_history_notes
for each row execute function private.enforce_manual_order_history_note();

-- Atualizar as funções vigentes, preservando suas validações e privilégios.
-- Falhar atomicamente caso alguma definição tenha mudado de forma inesperada.
do $$
declare
  v_signature regprocedure;
  v_old text;
  v_new text;
begin
  foreach v_signature in array array[
    'private.record_approved_quote_reopening_v1(uuid,uuid,integer,text)'::regprocedure,
    'public.close_rejected_quote_return_v1(uuid,uuid,text,text)'::regprocedure
  ] loop
    v_old := pg_get_functiondef(v_signature);
    v_new := regexp_replace(v_old, 'insert into public\.service_order_history_notes', 'insert into private.service_order_automatic_audit', 'i');
    if v_new = v_old then raise exception 'Produtor de auditoria mudou: %', v_signature; end if;
    execute v_new;
  end loop;

  v_old := pg_get_functiondef('public.create_my_technician_order_record_v1(uuid,text)'::regprocedure);
  v_new := replace(v_old, '(service_order_id,author_id,content)', '(service_order_id,author_id,content,entry_source)');
  v_new := replace(v_new, 'btrim(p_content)) returning id', 'btrim(p_content),''manual'') returning id');
  if v_new = v_old or strpos(v_new, 'content,entry_source') = 0 or strpos(v_new, '''manual'') returning id') = 0 then
    raise exception 'Produtor manual do técnico mudou';
  end if;
  execute v_new;

  -- Nota do dia vinculada explicitamente pelo funcionário conserva seu
  -- fluxo no módulo de notas, sem criar um item no Histórico da OS.
  v_old := pg_get_functiondef('public.create_crm_daily_note_v1(uuid,date,text,text,boolean,uuid,uuid)'::regprocedure);
  v_new := replace(v_old, '(organization_id,service_order_id,author_id,content)', '(organization_id,service_order_id,author_id,content,entry_source)');
  v_new := replace(v_new, 'btrim(p_content)) returning id into v_order_note', 'btrim(p_content),''daily_note'') returning id into v_order_note');
  if v_new = v_old or strpos(v_new, 'content,entry_source') = 0 or strpos(v_new, '''daily_note'') returning id into v_order_note') = 0 then
    raise exception 'Produtor manual de nota do dia mudou';
  end if;
  execute v_new;

  v_old := pg_get_functiondef('public.get_service_order_workspace_v1(uuid,uuid)'::regprocedure);
  v_new := replace(v_old, 'where note.service_order_id = p_service_order_id', 'where note.service_order_id = p_service_order_id and note.entry_source = ''manual''');
  if v_new = v_old then raise exception 'Consulta do workspace mudou'; end if;
  execute v_new;
end;
$$;

-- O painel técnico usa a mesma regra, inclusive no servidor.
create or replace function public.list_my_technician_order_records_v1(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_result jsonb;
begin
  if not private.can_access_technician_order_v1(p_order_id,'technician_panel.data.history') then
    raise exception 'Sem permissão para consultar registros da OS.' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', 'note-' || note.id::text, 'type', 'note', 'authorId', note.author_id,
    'author', coalesce(profile.full_name, 'Usuário'), 'title', 'Registro da equipe',
    'content', note.content, 'createdAt', note.created_at
  ) order by note.created_at desc, note.id), '[]'::jsonb)
  into v_result
  from public.service_order_history_notes note
  join public.service_orders ord on ord.id = note.service_order_id and ord.organization_id = note.organization_id
  left join public.profiles profile on profile.id = note.author_id
  where note.service_order_id = p_order_id and note.entry_source = 'manual';
  return v_result;
end;
$$;
revoke all on function public.list_my_technician_order_records_v1(uuid) from public, anon, authenticated;
grant execute on function public.list_my_technician_order_records_v1(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
