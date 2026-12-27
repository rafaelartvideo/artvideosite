begin;
-- Catalogue is deliberately private. RPCs only expose the selected company's
-- equipment vocabulary or platform catalogue after checking existing permissions.
create table private.equipment_technical_catalog (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid references public.organizations(id) on delete cascade,
 equipment_type_id uuid references public.equipment_types(id) on delete cascade,
 catalog_equipment_type_id uuid references public.catalog_equipment_types(id) on delete cascade,
 kind text not null check(kind in ('diagnosis','component','solution')),
 label text not null check(length(btrim(label)) between 2 and 120 and label !~ E'[\n\r]' and position(' — ' in label)=0 and lower(label) not like 'observação:%'),
 requires_component boolean not null default false check(not requires_component or kind='solution'),
 is_active boolean not null default true,
 created_at timestamptz not null default now(),
 created_by uuid,
 updated_at timestamptz not null default now(),
 updated_by uuid,
 check ((organization_id is null and equipment_type_id is null) or
        (organization_id is not null and equipment_type_id is not null and catalog_equipment_type_id is null))
);
alter table private.equipment_technical_catalog enable row level security;
revoke all on private.equipment_technical_catalog from public,anon,authenticated,service_role;
create unique index equipment_technical_catalog_scope_label
 on private.equipment_technical_catalog(organization_id,equipment_type_id,catalog_equipment_type_id,kind,lower(btrim(label))) nulls not distinct;

create function private.technical_catalog_rows(p_org uuid,p_type uuid,p_official uuid)
returns setof private.equipment_technical_catalog language sql stable security definer set search_path='' as $$
 select c.* from private.equipment_technical_catalog c
 where (c.organization_id is null and c.catalog_equipment_type_id is null)
 or (c.organization_id is null and c.catalog_equipment_type_id is not null and
  (c.catalog_equipment_type_id=p_official or exists(
   select 1 from public.organization_catalog_equipment_links l
   where l.organization_id=p_org and l.equipment_type_id=p_type and l.catalog_equipment_type_id=c.catalog_equipment_type_id)))
 or (c.organization_id=p_org and c.equipment_type_id=p_type);
$$;
revoke all on function private.technical_catalog_rows(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function private.list_equipment_technical_catalog(p_org uuid,p_type uuid,p_official uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Não autenticado.' using errcode='42501'; end if;
 if p_official is not null then
  if p_org is not null or p_type is not null or not private.has_platform_permission('platform.catalog.view')
  then raise exception 'Sem acesso ao catálogo oficial.' using errcode='42501';end if;
  if not exists(select 1 from public.catalog_equipment_types where id=p_official) then raise exception 'Equipamento oficial inválido.';end if;
 else
  if p_org is null or not (private.can_read_order_operational_config(p_org) or
    private.can_manage_own_operation_config(p_org,'equipment','equipment.view') or
    private.can_manage_own_operation_config(p_org,'equipment','equipment.technical_fields.manage'))
  then raise exception 'Sem acesso ao catálogo desta empresa.' using errcode='42501';end if;
  if p_type is not null and not exists(select 1 from public.equipment_types where id=p_type and organization_id=p_org)
  then raise exception 'Equipamento inválido para esta empresa.' using errcode='42501';end if;
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
  'id',c.id,'kind',c.kind,'label',c.label,'requires_component',c.requires_component,'is_active',c.is_active,
  'source',case when c.organization_id is not null then 'company' when c.catalog_equipment_type_id is not null then 'official' else 'generic' end
 ) order by c.kind,c.label) from private.technical_catalog_rows(p_org,p_type,p_official)c),'[]'::jsonb);
end $$;
revoke all on function private.list_equipment_technical_catalog(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.list_equipment_technical_catalog(uuid,uuid,uuid) to authenticated;
create function public.list_equipment_technical_catalog_v1(p_organization_id uuid,p_equipment_type_id uuid,p_catalog_equipment_type_id uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.list_equipment_technical_catalog(p_organization_id,p_equipment_type_id,p_catalog_equipment_type_id);
$$;
revoke all on function public.list_equipment_technical_catalog_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.list_equipment_technical_catalog_v1(uuid,uuid,uuid) to authenticated;

create function private.save_equipment_technical_catalog(p_org uuid,p_type uuid,p_official uuid,p_id uuid,p_kind text,p_label text,p_active boolean,p_requires_component boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_label text:=btrim(coalesce(p_label,''));
begin
 if auth.uid() is null then raise exception 'Não autenticado.' using errcode='42501';end if;
 if p_official is not null then
  if p_org is not null or p_type is not null or not private.has_platform_permission('platform.catalog.manage')
  then raise exception 'Sem permissão para editar o catálogo oficial.' using errcode='42501';end if;
  if not exists(select 1 from public.catalog_equipment_types where id=p_official) then raise exception 'Equipamento oficial inválido.';end if;
 else
  if p_org is null or p_type is null or not private.can_manage_own_operation_config(p_org,'equipment','equipment.technical_fields.manage')
  or not private.can_manage_own_operation_config(p_org,'equipment','equipment.edit')
  then raise exception 'Sem permissão para editar o catálogo técnico.' using errcode='42501';end if;
  if not exists(select 1 from public.equipment_types where id=p_type and organization_id=p_org) then raise exception 'Equipamento inválido para esta empresa.' using errcode='42501';end if;
 end if;
 if p_kind not in ('diagnosis','component','solution') or length(v_label) not between 2 and 120 or v_label ~ E'[\n\r]' or position(' — ' in v_label)>0 or lower(v_label) like 'observação:%'
 then raise exception 'Nome ou tipo de item inválido.' using errcode='22023';end if;
 if p_id is null then
  -- Avoid a company/official duplicate of an inherited active label.
  if exists(select 1 from private.technical_catalog_rows(p_org,p_type,p_official)c
   where c.kind=p_kind and lower(btrim(c.label))=lower(v_label) and c.is_active)
  then raise exception 'Já existe uma opção com esse nome.' using errcode='23505';end if;
  insert into private.equipment_technical_catalog(organization_id,equipment_type_id,catalog_equipment_type_id,kind,label,is_active,requires_component,created_by,updated_by)
  values(p_org,p_type,p_official,p_kind,v_label,coalesce(p_active,true),p_kind='solution' and coalesce(p_requires_component,false),auth.uid(),auth.uid()) returning id into v_id;
 else
  update private.equipment_technical_catalog set label=v_label,is_active=coalesce(p_active,true),
    requires_component=p_kind='solution' and coalesce(p_requires_component,false),updated_at=now(),updated_by=auth.uid()
  where id=p_id and kind=p_kind and organization_id is not distinct from p_org
    and equipment_type_id is not distinct from p_type and catalog_equipment_type_id is not distinct from p_official
  returning id into v_id;
  if v_id is null then raise exception 'Opção não encontrada neste catálogo.' using errcode='42501';end if;
 end if;
 return v_id;
end $$;
revoke all on function private.save_equipment_technical_catalog(uuid,uuid,uuid,uuid,text,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function private.save_equipment_technical_catalog(uuid,uuid,uuid,uuid,text,text,boolean,boolean) to authenticated;
create function public.save_equipment_technical_catalog_v1(p_organization_id uuid,p_equipment_type_id uuid,p_catalog_equipment_type_id uuid,p_id uuid,p_kind text,p_label text,p_is_active boolean,p_requires_component boolean)
returns uuid language sql security invoker set search_path='' as $$
 select private.save_equipment_technical_catalog(p_organization_id,p_equipment_type_id,p_catalog_equipment_type_id,p_id,p_kind,p_label,p_is_active,p_requires_component);
$$;
revoke all on function public.save_equipment_technical_catalog_v1(uuid,uuid,uuid,uuid,text,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.save_equipment_technical_catalog_v1(uuid,uuid,uuid,uuid,text,text,boolean,boolean) to authenticated;

-- Existing human-readable diagnosis/solution fields remain the authoritative
-- snapshots used by printing, quote versions and old clients. Recognized entries
-- are indexed transactionally for reporting; legacy free text is not rewritten.
alter table public.service_orders add column technical_catalog_snapshot jsonb not null default '{}'::jsonb;
alter table public.service_order_quote_proposals add column technical_catalog_snapshot jsonb not null default '{}'::jsonb;
alter table public.service_order_solution_attempts add column technical_catalog_snapshot jsonb not null default '{}'::jsonb;
create function private.match_equipment_technical_snapshot(p_org uuid,p_type uuid,p_diagnosis text,p_solution text)
returns jsonb language sql stable security definer set search_path='' as $$
 with available as (
  select distinct on (c.kind,lower(btrim(c.label))) c.*
  from private.technical_catalog_rows(p_org,p_type,null)c
  order by c.kind,lower(btrim(c.label)),c.is_active desc,(c.organization_id is not null) desc,(c.catalog_equipment_type_id is not null) desc,c.id
 ), lines as (
  select 'diagnosis'::text kind,btrim(line) line,ord from regexp_split_to_table(coalesce(p_diagnosis,''),E'\n') with ordinality x(line,ord)
  union all
  select 'solution',btrim(line),ord from regexp_split_to_table(coalesce(p_solution,''),E'\n') with ordinality x(line,ord)
 ), marked as (
  select *,min(ord) filter(where line like 'Observação:%') over(partition by kind) note_ord from lines
 ), recognized as (
  select l.kind,l.ord,c.id,c.label,component.id component_id,component.label component_label
  from marked l join available c on c.kind=l.kind and lower(c.label)=lower(case when l.kind='solution' then split_part(l.line,' — ',1) else l.line end)
  left join available component on l.kind='solution' and component.kind='component' and lower(component.label)=lower(split_part(l.line,' — ',2))
  where (l.note_ord is null or l.ord<l.note_ord) and (l.kind='diagnosis' or (position(' — ' in l.line)=0 and not c.requires_component) or component.id is not null)
 )
 select jsonb_build_object('diagnoses',coalesce((select jsonb_agg(jsonb_build_object('id',id,'label',label) order by ord) from recognized where kind='diagnosis'),'[]'::jsonb),
 'solutions',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',id,'label',label,'component_id',component_id,'component_label',component_label)) order by ord) from recognized where kind='solution'),'[]'::jsonb));
$$;
revoke all on function private.match_equipment_technical_snapshot(uuid,uuid,text,text) from public,anon,authenticated,service_role;
create function private.capture_equipment_technical_snapshot()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_type uuid;v_solution text;
begin
 if tg_table_name='service_orders' then
  v_type:=new.equipment_type_id;v_solution:=new.solution;
  if tg_op='UPDATE' and new.diagnosis is not distinct from old.diagnosis and new.solution is not distinct from old.solution and new.equipment_type_id is not distinct from old.equipment_type_id then
   new.technical_catalog_snapshot:=old.technical_catalog_snapshot;return new;
  end if;
 else
  select o.equipment_type_id into v_type from public.service_orders o where o.id=new.service_order_id and o.organization_id=new.organization_id;
  if tg_table_name='service_order_quote_proposals' then
   v_solution:=new.proposed_solution;
   if tg_op='UPDATE' and new.diagnosis is not distinct from old.diagnosis and new.proposed_solution is not distinct from old.proposed_solution then
    new.technical_catalog_snapshot:=old.technical_catalog_snapshot;return new;
   end if;
  else
   v_solution:=new.solution;
   if tg_op='UPDATE' and new.diagnosis is not distinct from old.diagnosis and new.solution is not distinct from old.solution then
    new.technical_catalog_snapshot:=old.technical_catalog_snapshot;return new;
   end if;
  end if;
 end if;
 new.technical_catalog_snapshot:=private.match_equipment_technical_snapshot(new.organization_id,v_type,new.diagnosis,v_solution);
 return new;
end $$;
revoke all on function private.capture_equipment_technical_snapshot() from public,anon,authenticated,service_role;
create trigger zz_capture_order_catalog before insert or update of diagnosis,solution,equipment_type_id,technical_catalog_snapshot on public.service_orders for each row execute function private.capture_equipment_technical_snapshot();
create trigger zz_capture_quote_catalog before insert or update of diagnosis,proposed_solution,technical_catalog_snapshot on public.service_order_quote_proposals for each row execute function private.capture_equipment_technical_snapshot();
create trigger zz_capture_solution_catalog before insert or update of diagnosis,solution,technical_catalog_snapshot on public.service_order_solution_attempts for each row execute function private.capture_equipment_technical_snapshot();
-- Generic base, also available to independent equipment / Personalizado.
insert into private.equipment_technical_catalog(kind,label,requires_component)
values
('diagnosis','Falha de alimentação',false),
('diagnosis','Falha intermitente',false),
('diagnosis','Dano físico',false),
('diagnosis','Oxidação',false),
('diagnosis','Falha de funcionamento',false),
('diagnosis','Nenhum defeito constatado',false),
('diagnosis','Diagnóstico inconclusivo',false),
('diagnosis','Outro diagnóstico',false),
('component','Cabo de alimentação',false),
('component','Conector',false),
('component','Chicote',false),
('component','Placa eletrônica',false),
('component','Sensor',false),
('component','Fusível',false),
('component','Outro componente',false),
('solution','Substituição de peça',true),
('solution','Reparo de peça',true),
('solution','Ressoldagem',true),
('solution','Limpeza técnica',false),
('solution','Atualização de software',false),
('solution','Reconfiguração',false),
('solution','Recondicionamento',true),
('solution','Ajuste ou calibração',false),
('solution','Reaperto',false),
('solution','Desobstrução',false),
('solution','Teste funcional',false),
('solution','Manutenção preventiva',false),
('solution','Nenhum reparo necessário',false),
('solution','Outra solução',false)
on conflict do nothing;
insert into private.equipment_technical_catalog(catalog_equipment_type_id,kind,label)
select t.id,v.kind,v.label from (values
('televisor','diagnosis','Falha no backlight'),
('televisor','diagnosis','Defeito na fonte'),
('televisor','diagnosis','Falha na placa principal'),
('televisor','diagnosis','Falha na imagem'),
('televisor','diagnosis','Falha na placa T-Con'),
('televisor','diagnosis','Defeito na tela'),
('televisor','diagnosis','Falha de áudio'),
('televisor','diagnosis','Falha de software'),
('televisor','component','Barramento de LED'),
('televisor','component','Placa da fonte'),
('televisor','component','Placa principal'),
('televisor','component','Placa T-Con'),
('televisor','component','Display'),
('televisor','component','Alto-falante'),
('televisor','component','Conector HDMI'),
('televisor','component','Cabo flat'),
('televisor','component','Sensor IR'),
('monitor','diagnosis','Falha na imagem'),
('monitor','diagnosis','Falha no backlight'),
('monitor','diagnosis','Defeito na fonte'),
('monitor','diagnosis','Falha na entrada de vídeo'),
('monitor','diagnosis','Pixels defeituosos'),
('monitor','diagnosis','Defeito no painel'),
('monitor','component','Painel LCD'),
('monitor','component','Placa principal'),
('monitor','component','Placa da fonte'),
('monitor','component','Barramento de LED'),
('monitor','component','Conector HDMI'),
('monitor','component','Conector DisplayPort'),
('monitor','component','Cabo flat'),
('celular','diagnosis','Display danificado'),
('celular','diagnosis','Falha no touch'),
('celular','diagnosis','Bateria degradada'),
('celular','diagnosis','Falha no carregamento'),
('celular','diagnosis','Falha na placa principal'),
('celular','diagnosis','Falha de câmera'),
('celular','diagnosis','Falha de áudio'),
('celular','diagnosis','Oxidação'),
('celular','diagnosis','Falha no sistema'),
('celular','component','Display'),
('celular','component','Touchscreen'),
('celular','component','Bateria'),
('celular','component','Conector de carga'),
('celular','component','Placa principal'),
('celular','component','Câmera frontal'),
('celular','component','Câmera traseira'),
('celular','component','Alto-falante'),
('celular','component','Microfone'),
('celular','component','Antena'),
('celular','component','Cabo flex'),
('tablet','diagnosis','Display danificado'),
('tablet','diagnosis','Falha no touch'),
('tablet','diagnosis','Bateria degradada'),
('tablet','diagnosis','Falha no carregamento'),
('tablet','diagnosis','Falha de conectividade'),
('tablet','diagnosis','Falha no sistema'),
('tablet','component','Display'),
('tablet','component','Touchscreen'),
('tablet','component','Bateria'),
('tablet','component','Conector de carga'),
('tablet','component','Placa principal'),
('tablet','component','Câmera'),
('tablet','component','Alto-falante'),
('tablet','component','Antena'),
('tablet','component','Cabo flex'),
('smartwatch','diagnosis','Falha no display'),
('smartwatch','diagnosis','Falha no carregamento'),
('smartwatch','diagnosis','Bateria degradada'),
('smartwatch','diagnosis','Falha nos sensores'),
('smartwatch','diagnosis','Falha de sincronização'),
('smartwatch','diagnosis','Entrada de líquido'),
('smartwatch','component','Display'),
('smartwatch','component','Bateria'),
('smartwatch','component','Sensor cardíaco'),
('smartwatch','component','Placa principal'),
('smartwatch','component','Base de carga'),
('smartwatch','component','Botão'),
('smartwatch','component','Vedação'),
('smartwatch','component','Pulseira'),
('fone-de-ouvido','diagnosis','Falha de áudio'),
('fone-de-ouvido','diagnosis','Falha em um lado'),
('fone-de-ouvido','diagnosis','Falha no carregamento'),
('fone-de-ouvido','diagnosis','Bateria degradada'),
('fone-de-ouvido','diagnosis','Falha de conexão'),
('fone-de-ouvido','diagnosis','Falha no microfone'),
('fone-de-ouvido','component','Driver de áudio'),
('fone-de-ouvido','component','Alto-falante'),
('fone-de-ouvido','component','Microfone'),
('fone-de-ouvido','component','Bateria'),
('fone-de-ouvido','component','Estojo de carga'),
('fone-de-ouvido','component','Conector de carga'),
('fone-de-ouvido','component','Placa Bluetooth'),
('fone-de-ouvido','component','Cabo'),
('notebook','diagnosis','Falha de inicialização'),
('notebook','diagnosis','Defeito na placa-mãe'),
('notebook','diagnosis','Falha de armazenamento'),
('notebook','diagnosis','Falha de memória'),
('notebook','diagnosis','Superaquecimento'),
('notebook','diagnosis','Falha no teclado'),
('notebook','diagnosis','Falha no display'),
('notebook','diagnosis','Falha no carregamento'),
('notebook','component','Placa-mãe'),
('notebook','component','Processador'),
('notebook','component','Memória RAM'),
('notebook','component','SSD'),
('notebook','component','HD'),
('notebook','component','Bateria'),
('notebook','component','Carregador'),
('notebook','component','Teclado'),
('notebook','component','Display'),
('notebook','component','Ventoinha'),
('notebook','component','Dissipador'),
('notebook','component','Conector DC'),
('desktop','diagnosis','Falha de inicialização'),
('desktop','diagnosis','Defeito na placa-mãe'),
('desktop','diagnosis','Falha na fonte'),
('desktop','diagnosis','Falha de armazenamento'),
('desktop','diagnosis','Falha de memória'),
('desktop','diagnosis','Superaquecimento'),
('desktop','diagnosis','Falha gráfica'),
('desktop','component','Placa-mãe'),
('desktop','component','Processador'),
('desktop','component','Memória RAM'),
('desktop','component','SSD'),
('desktop','component','HD'),
('desktop','component','Fonte ATX'),
('desktop','component','Placa de vídeo'),
('desktop','component','Ventoinha'),
('desktop','component','Dissipador'),
('desktop','component','Gabinete'),
('all-in-one','diagnosis','Falha de inicialização'),
('all-in-one','diagnosis','Falha no display'),
('all-in-one','diagnosis','Falha de armazenamento'),
('all-in-one','diagnosis','Falha de memória'),
('all-in-one','diagnosis','Superaquecimento'),
('all-in-one','diagnosis','Falha na fonte'),
('all-in-one','component','Placa-mãe'),
('all-in-one','component','Display'),
('all-in-one','component','Memória RAM'),
('all-in-one','component','SSD'),
('all-in-one','component','HD'),
('all-in-one','component','Fonte'),
('all-in-one','component','Ventoinha'),
('all-in-one','component','Cabo flat'),
('all-in-one','component','Câmera'),
('impressora','diagnosis','Falha na alimentação de papel'),
('impressora','diagnosis','Atolamento de papel'),
('impressora','diagnosis','Impressão com falhas'),
('impressora','diagnosis','Falha no cabeçote'),
('impressora','diagnosis','Falha no scanner'),
('impressora','diagnosis','Falha de comunicação'),
('impressora','diagnosis','Erro de manutenção'),
('impressora','component','Cabeçote'),
('impressora','component','Cartucho'),
('impressora','component','Toner'),
('impressora','component','Rolete'),
('impressora','component','Sensor de papel'),
('impressora','component','Bomba de limpeza'),
('impressora','component','Almofada de tinta'),
('impressora','component','Placa principal'),
('impressora','component','Unidade fusora'),
('impressora','component','Scanner'),
('roteador','diagnosis','Falha de Wi-Fi'),
('roteador','diagnosis','Falha nas portas de rede'),
('roteador','diagnosis','Falha de inicialização'),
('roteador','diagnosis','Falha de firmware'),
('roteador','diagnosis','Conexão intermitente'),
('roteador','component','Placa principal'),
('roteador','component','Fonte'),
('roteador','component','Antena'),
('roteador','component','Conector RJ45'),
('roteador','component','Botão reset'),
('roteador','component','Módulo Wi-Fi'),
('nobreak','diagnosis','Bateria degradada'),
('nobreak','diagnosis','Falha no inversor'),
('nobreak','diagnosis','Falha no carregamento'),
('nobreak','diagnosis','Falha na comutação'),
('nobreak','diagnosis','Sobrecarga'),
('nobreak','diagnosis','Falha de saída'),
('nobreak','component','Bateria'),
('nobreak','component','Inversor'),
('nobreak','component','Transformador'),
('nobreak','component','Relé'),
('nobreak','component','Placa de controle'),
('nobreak','component','Fusível'),
('nobreak','component','Tomada'),
('nobreak','component','Ventoinha'),
('refrigerador','diagnosis','Refrigeração insuficiente'),
('refrigerador','diagnosis','Falha no compressor'),
('refrigerador','diagnosis','Vazamento de refrigerante'),
('refrigerador','diagnosis','Falha no degelo'),
('refrigerador','diagnosis','Falha no sensor'),
('refrigerador','diagnosis','Falha de ventilação'),
('refrigerador','diagnosis','Falha na vedação'),
('refrigerador','component','Compressor'),
('refrigerador','component','Evaporador'),
('refrigerador','component','Condensador'),
('refrigerador','component','Placa eletrônica'),
('refrigerador','component','Sensor de temperatura'),
('refrigerador','component','Resistência de degelo'),
('refrigerador','component','Ventilador'),
('refrigerador','component','Relé de partida'),
('refrigerador','component','Filtro secador'),
('refrigerador','component','Borracha de vedação'),
('freezer','diagnosis','Congelamento insuficiente'),
('freezer','diagnosis','Falha no compressor'),
('freezer','diagnosis','Vazamento de refrigerante'),
('freezer','diagnosis','Falha no controle de temperatura'),
('freezer','diagnosis','Falha na vedação'),
('freezer','component','Compressor'),
('freezer','component','Evaporador'),
('freezer','component','Condensador'),
('freezer','component','Termostato'),
('freezer','component','Sensor de temperatura'),
('freezer','component','Placa eletrônica'),
('freezer','component','Relé de partida'),
('freezer','component','Borracha de vedação'),
('adega','diagnosis','Temperatura incorreta'),
('adega','diagnosis','Falha de ventilação'),
('adega','diagnosis','Falha no controle'),
('adega','diagnosis','Falha no sistema de refrigeração'),
('adega','diagnosis','Falha no display'),
('adega','component','Compressor'),
('adega','component','Módulo termoelétrico'),
('adega','component','Ventilador'),
('adega','component','Sensor de temperatura'),
('adega','component','Placa eletrônica'),
('adega','component','Display'),
('adega','component','Vedação'),
('lavadora-de-roupas','diagnosis','Não centrifuga'),
('lavadora-de-roupas','diagnosis','Falha no enchimento'),
('lavadora-de-roupas','diagnosis','Falha na drenagem'),
('lavadora-de-roupas','diagnosis','Falha de agitação'),
('lavadora-de-roupas','diagnosis','Vazamento de água'),
('lavadora-de-roupas','diagnosis','Ruído excessivo'),
('lavadora-de-roupas','diagnosis','Falha no motor'),
('lavadora-de-roupas','component','Motor'),
('lavadora-de-roupas','component','Bomba de drenagem'),
('lavadora-de-roupas','component','Válvula de entrada'),
('lavadora-de-roupas','component','Pressostato'),
('lavadora-de-roupas','component','Placa eletrônica'),
('lavadora-de-roupas','component','Correia'),
('lavadora-de-roupas','component','Rolamento'),
('lavadora-de-roupas','component','Retentor'),
('lavadora-de-roupas','component','Trava da tampa'),
('lavadora-de-roupas','component','Mangueira'),
('lava-e-seca','diagnosis','Falha na lavagem'),
('lava-e-seca','diagnosis','Falha na centrifugação'),
('lava-e-seca','diagnosis','Falha na secagem'),
('lava-e-seca','diagnosis','Falha na drenagem'),
('lava-e-seca','diagnosis','Vazamento'),
('lava-e-seca','diagnosis','Falha na trava'),
('lava-e-seca','component','Motor'),
('lava-e-seca','component','Bomba de drenagem'),
('lava-e-seca','component','Resistência de secagem'),
('lava-e-seca','component','Ventilador'),
('lava-e-seca','component','Sensor de temperatura'),
('lava-e-seca','component','Placa eletrônica'),
('lava-e-seca','component','Trava da porta'),
('lava-e-seca','component','Rolamento'),
('lava-e-seca','component','Válvula de entrada'),
('micro-ondas','diagnosis','Não aquece'),
('micro-ondas','diagnosis','Falha no painel'),
('micro-ondas','diagnosis','Falha na rotação do prato'),
('micro-ondas','diagnosis','Falha na porta'),
('micro-ondas','diagnosis','Ruído anormal'),
('micro-ondas','diagnosis','Falha de alimentação'),
('micro-ondas','component','Magnetron'),
('micro-ondas','component','Placa eletrônica'),
('micro-ondas','component','Motor do prato'),
('micro-ondas','component','Microchave da porta'),
('micro-ondas','component','Transformador'),
('micro-ondas','component','Capacitor'),
('micro-ondas','component','Diodo'),
('micro-ondas','component','Fusível'),
('micro-ondas','component','Painel'),
('forno-eletrico','diagnosis','Não aquece'),
('forno-eletrico','diagnosis','Aquecimento irregular'),
('forno-eletrico','diagnosis','Falha no seletor'),
('forno-eletrico','diagnosis','Falha no controle de temperatura'),
('forno-eletrico','diagnosis','Falha de ventilação'),
('forno-eletrico','component','Resistência'),
('forno-eletrico','component','Termostato'),
('forno-eletrico','component','Sensor de temperatura'),
('forno-eletrico','component','Seletor'),
('forno-eletrico','component','Temporizador'),
('forno-eletrico','component','Ventilador'),
('forno-eletrico','component','Placa eletrônica'),
('forno-eletrico','component','Cabo de alimentação'),
('fogao','diagnosis','Falha de ignição'),
('fogao','diagnosis','Chama irregular'),
('fogao','diagnosis','Falha no controle'),
('fogao','diagnosis','Vazamento identificado'),
('fogao','diagnosis','Falha no forno'),
('fogao','component','Queimador'),
('fogao','component','Acendedor'),
('fogao','component','Válvula'),
('fogao','component','Injetor'),
('fogao','component','Termopar'),
('fogao','component','Botão'),
('fogao','component','Registro'),
('fogao','component','Chicote'),
('fogao','component','Vedação'),
('air-fryer','diagnosis','Não aquece'),
('air-fryer','diagnosis','Falha na circulação de ar'),
('air-fryer','diagnosis','Falha no temporizador'),
('air-fryer','diagnosis','Falha no painel'),
('air-fryer','diagnosis','Falha no sensor'),
('air-fryer','diagnosis','Desligamento indevido'),
('air-fryer','component','Resistência'),
('air-fryer','component','Motor'),
('air-fryer','component','Ventilador'),
('air-fryer','component','Termostato'),
('air-fryer','component','Sensor de temperatura'),
('air-fryer','component','Placa eletrônica'),
('air-fryer','component','Microchave'),
('air-fryer','component','Cesto'),
('cafeteira','diagnosis','Não aquece'),
('cafeteira','diagnosis','Falha no fluxo de água'),
('cafeteira','diagnosis','Vazamento'),
('cafeteira','diagnosis','Falha na bomba'),
('cafeteira','diagnosis','Falha no controle'),
('cafeteira','diagnosis','Obstrução'),
('cafeteira','component','Bomba'),
('cafeteira','component','Resistência'),
('cafeteira','component','Termostato'),
('cafeteira','component','Válvula'),
('cafeteira','component','Mangueira'),
('cafeteira','component','Filtro'),
('cafeteira','component','Placa eletrônica'),
('cafeteira','component','Reservatório'),
('ferro-de-passar','diagnosis','Não aquece'),
('ferro-de-passar','diagnosis','Temperatura irregular'),
('ferro-de-passar','diagnosis','Falha de vapor'),
('ferro-de-passar','diagnosis','Vazamento de água'),
('ferro-de-passar','diagnosis','Falha no seletor'),
('ferro-de-passar','component','Resistência'),
('ferro-de-passar','component','Termostato'),
('ferro-de-passar','component','Fusível térmico'),
('ferro-de-passar','component','Reservatório'),
('ferro-de-passar','component','Base'),
('ferro-de-passar','component','Seletor'),
('ferro-de-passar','component','Cabo de alimentação'),
('aspirador-de-po','diagnosis','Sucção insuficiente'),
('aspirador-de-po','diagnosis','Falha no motor'),
('aspirador-de-po','diagnosis','Ruído excessivo'),
('aspirador-de-po','diagnosis','Obstrução'),
('aspirador-de-po','diagnosis','Desligamento indevido'),
('aspirador-de-po','component','Motor'),
('aspirador-de-po','component','Filtro'),
('aspirador-de-po','component','Mangueira'),
('aspirador-de-po','component','Turbina'),
('aspirador-de-po','component','Escova'),
('aspirador-de-po','component','Interruptor'),
('aspirador-de-po','component','Cabo de alimentação'),
('aspirador-de-po','component','Placa eletrônica'),
('liquidificador-multiprocessador','diagnosis','Falha no motor'),
('liquidificador-multiprocessador','diagnosis','Falha na rotação'),
('liquidificador-multiprocessador','diagnosis','Ruído excessivo'),
('liquidificador-multiprocessador','diagnosis','Falha no seletor'),
('liquidificador-multiprocessador','diagnosis','Vazamento no copo'),
('liquidificador-multiprocessador','component','Motor'),
('liquidificador-multiprocessador','component','Acoplamento'),
('liquidificador-multiprocessador','component','Lâmina'),
('liquidificador-multiprocessador','component','Copo'),
('liquidificador-multiprocessador','component','Retentor'),
('liquidificador-multiprocessador','component','Rolamento'),
('liquidificador-multiprocessador','component','Seletor'),
('liquidificador-multiprocessador','component','Cabo de alimentação'),
('som','diagnosis','Sem áudio'),
('som','diagnosis','Distorção de áudio'),
('som','diagnosis','Falha de entrada'),
('som','diagnosis','Falha na fonte'),
('som','diagnosis','Falha de conexão'),
('som','diagnosis','Falha no controle'),
('som','component','Placa amplificadora'),
('som','component','Placa principal'),
('som','component','Fonte'),
('som','component','Alto-falante'),
('som','component','Conector de áudio'),
('som','component','Potenciômetro'),
('som','component','Módulo Bluetooth'),
('caixa-de-som','diagnosis','Sem áudio'),
('caixa-de-som','diagnosis','Distorção de áudio'),
('caixa-de-som','diagnosis','Falha de conexão'),
('caixa-de-som','diagnosis','Falha de carregamento'),
('caixa-de-som','diagnosis','Bateria degradada'),
('caixa-de-som','component','Alto-falante'),
('caixa-de-som','component','Tweeter'),
('caixa-de-som','component','Placa amplificadora'),
('caixa-de-som','component','Bateria'),
('caixa-de-som','component','Fonte'),
('caixa-de-som','component','Módulo Bluetooth'),
('caixa-de-som','component','Conector de carga'),
('som-caixa-de-som','diagnosis','Sem áudio'),
('som-caixa-de-som','diagnosis','Distorção de áudio'),
('som-caixa-de-som','diagnosis','Falha de entrada'),
('som-caixa-de-som','diagnosis','Falha na fonte'),
('som-caixa-de-som','diagnosis','Falha de conexão'),
('som-caixa-de-som','diagnosis','Bateria degradada'),
('som-caixa-de-som','component','Alto-falante'),
('som-caixa-de-som','component','Tweeter'),
('som-caixa-de-som','component','Placa amplificadora'),
('som-caixa-de-som','component','Placa principal'),
('som-caixa-de-som','component','Fonte'),
('som-caixa-de-som','component','Bateria'),
('som-caixa-de-som','component','Módulo Bluetooth'),
('som-caixa-de-som','component','Conector de áudio'),
('ar-condicionado-split','diagnosis','Refrigeração insuficiente'),
('ar-condicionado-split','diagnosis','Vazamento de refrigerante'),
('ar-condicionado-split','diagnosis','Falha no compressor'),
('ar-condicionado-split','diagnosis','Falha de comunicação'),
('ar-condicionado-split','diagnosis','Falha de ventilação'),
('ar-condicionado-split','diagnosis','Falha no sensor'),
('ar-condicionado-split','diagnosis','Obstrução de drenagem'),
('ar-condicionado-split','component','Compressor'),
('ar-condicionado-split','component','Evaporador'),
('ar-condicionado-split','component','Condensador'),
('ar-condicionado-split','component','Placa interna'),
('ar-condicionado-split','component','Placa externa'),
('ar-condicionado-split','component','Ventilador'),
('ar-condicionado-split','component','Sensor de temperatura'),
('ar-condicionado-split','component','Válvula de expansão'),
('ar-condicionado-split','component','Dreno'),
('ar-condicionado-split','component','Filtro'),
('ar-condicionado-de-janela','diagnosis','Refrigeração insuficiente'),
('ar-condicionado-de-janela','diagnosis','Falha no compressor'),
('ar-condicionado-de-janela','diagnosis','Falha de ventilação'),
('ar-condicionado-de-janela','diagnosis','Vazamento de refrigerante'),
('ar-condicionado-de-janela','diagnosis','Falha no termostato'),
('ar-condicionado-de-janela','diagnosis','Ruído excessivo'),
('ar-condicionado-de-janela','component','Compressor'),
('ar-condicionado-de-janela','component','Evaporador'),
('ar-condicionado-de-janela','component','Condensador'),
('ar-condicionado-de-janela','component','Motor ventilador'),
('ar-condicionado-de-janela','component','Capacitor'),
('ar-condicionado-de-janela','component','Termostato'),
('ar-condicionado-de-janela','component','Placa eletrônica'),
('ar-condicionado-de-janela','component','Filtro'),
('ar-condicionado-portatil','diagnosis','Refrigeração insuficiente'),
('ar-condicionado-portatil','diagnosis','Falha no compressor'),
('ar-condicionado-portatil','diagnosis','Falha no ventilador'),
('ar-condicionado-portatil','diagnosis','Falha de drenagem'),
('ar-condicionado-portatil','diagnosis','Vazamento de refrigerante'),
('ar-condicionado-portatil','diagnosis','Falha no sensor'),
('ar-condicionado-portatil','component','Compressor'),
('ar-condicionado-portatil','component','Evaporador'),
('ar-condicionado-portatil','component','Condensador'),
('ar-condicionado-portatil','component','Ventilador'),
('ar-condicionado-portatil','component','Mangueira de exaustão'),
('ar-condicionado-portatil','component','Sensor de temperatura'),
('ar-condicionado-portatil','component','Placa eletrônica'),
('ar-condicionado-portatil','component','Reservatório'),
('camara-fria','diagnosis','Temperatura fora do padrão'),
('camara-fria','diagnosis','Falha no compressor'),
('camara-fria','diagnosis','Vazamento de refrigerante'),
('camara-fria','diagnosis','Falha no degelo'),
('camara-fria','diagnosis','Falha de ventilação'),
('camara-fria','diagnosis','Falha na vedação'),
('camara-fria','diagnosis','Falha de controle'),
('camara-fria','component','Compressor'),
('camara-fria','component','Unidade condensadora'),
('camara-fria','component','Evaporador'),
('camara-fria','component','Controlador de temperatura'),
('camara-fria','component','Sensor'),
('camara-fria','component','Ventilador'),
('camara-fria','component','Resistência de degelo'),
('camara-fria','component','Válvula de expansão'),
('camara-fria','component','Vedação da porta'),
('climatizador','diagnosis','Ventilação insuficiente'),
('climatizador','diagnosis','Falha na bomba de água'),
('climatizador','diagnosis','Falha na oscilação'),
('climatizador','diagnosis','Vazamento'),
('climatizador','diagnosis','Falha no painel'),
('climatizador','component','Motor'),
('climatizador','component','Ventilador'),
('climatizador','component','Bomba de água'),
('climatizador','component','Filtro evaporativo'),
('climatizador','component','Reservatório'),
('climatizador','component','Placa eletrônica'),
('climatizador','component','Motor de oscilação'),
('cortina-de-ar','diagnosis','Vazão de ar insuficiente'),
('cortina-de-ar','diagnosis','Falha no motor'),
('cortina-de-ar','diagnosis','Ruído excessivo'),
('cortina-de-ar','diagnosis','Falha no controle'),
('cortina-de-ar','component','Motor'),
('cortina-de-ar','component','Turbina'),
('cortina-de-ar','component','Capacitor'),
('cortina-de-ar','component','Placa eletrônica'),
('cortina-de-ar','component','Controle remoto'),
('cortina-de-ar','component','Sensor'),
('inversor-solar','diagnosis','Falha de conversão'),
('inversor-solar','diagnosis','Falha de comunicação'),
('inversor-solar','diagnosis','Falha de conexão à rede'),
('inversor-solar','diagnosis','Falha de isolação'),
('inversor-solar','diagnosis','Superaquecimento'),
('inversor-solar','diagnosis','Falha no MPPT'),
('inversor-solar','component','Placa de potência'),
('inversor-solar','component','Placa de controle'),
('inversor-solar','component','Módulo MPPT'),
('inversor-solar','component','Ventilador'),
('inversor-solar','component','Conectores DC'),
('inversor-solar','component','Relé'),
('inversor-solar','component','Display'),
('inversor-solar','component','Módulo de comunicação'),
('painel-solar','diagnosis','Geração reduzida'),
('painel-solar','diagnosis','Sombreamento identificado'),
('painel-solar','diagnosis','Dano no vidro'),
('painel-solar','diagnosis','Falha de conexão'),
('painel-solar','diagnosis','Falha de isolação'),
('painel-solar','diagnosis','Ponto quente identificado'),
('painel-solar','component','Módulo fotovoltaico'),
('painel-solar','component','Caixa de junção'),
('painel-solar','component','Diodo bypass'),
('painel-solar','component','Conector MC4'),
('painel-solar','component','Cabo DC'),
('painel-solar','component','Moldura'),
('painel-solar','component','Vidro'),
('bateria-solar','diagnosis','Capacidade reduzida'),
('bateria-solar','diagnosis','Falha no carregamento'),
('bateria-solar','diagnosis','Falha de comunicação'),
('bateria-solar','diagnosis','Desequilíbrio entre células'),
('bateria-solar','diagnosis','Falha no BMS'),
('bateria-solar','component','Módulo de bateria'),
('bateria-solar','component','BMS'),
('bateria-solar','component','Células'),
('bateria-solar','component','Sensor de temperatura'),
('bateria-solar','component','Conector de potência'),
('bateria-solar','component','Módulo de comunicação'),
('controlador-de-carga','diagnosis','Falha no carregamento'),
('controlador-de-carga','diagnosis','Falha no MPPT'),
('controlador-de-carga','diagnosis','Falha no display'),
('controlador-de-carga','diagnosis','Falha de comunicação'),
('controlador-de-carga','diagnosis','Falha de saída'),
('controlador-de-carga','component','Placa de potência'),
('controlador-de-carga','component','Placa de controle'),
('controlador-de-carga','component','Módulo MPPT'),
('controlador-de-carga','component','Display'),
('controlador-de-carga','component','Terminal DC'),
('controlador-de-carga','component','Sensor'),
('automovel','diagnosis','Falha de partida'),
('automovel','diagnosis','Falha de carga'),
('automovel','diagnosis','Falha de arrefecimento'),
('automovel','diagnosis','Falha de ignição'),
('automovel','diagnosis','Falha de frenagem'),
('automovel','diagnosis','Ruído na suspensão'),
('automovel','diagnosis','Falha de transmissão'),
('automovel','diagnosis','Vazamento identificado'),
('automovel','component','Bateria'),
('automovel','component','Alternador'),
('automovel','component','Motor de partida'),
('automovel','component','Radiador'),
('automovel','component','Bomba de água'),
('automovel','component','Velas'),
('automovel','component','Bobina'),
('automovel','component','Pastilhas de freio'),
('automovel','component','Discos de freio'),
('automovel','component','Amortecedor'),
('automovel','component','Embreagem'),
('automovel','component','Filtro'),
('automovel','component','Pneu'),
('automovel','component','Sensor'),
('automovel','component','Módulo eletrônico'),
('utilitario-leve','diagnosis','Falha de partida'),
('utilitario-leve','diagnosis','Falha de carga'),
('utilitario-leve','diagnosis','Falha de arrefecimento'),
('utilitario-leve','diagnosis','Falha de alimentação'),
('utilitario-leve','diagnosis','Falha de frenagem'),
('utilitario-leve','diagnosis','Ruído na suspensão'),
('utilitario-leve','diagnosis','Falha de transmissão'),
('utilitario-leve','diagnosis','Vazamento identificado'),
('utilitario-leve','component','Bateria'),
('utilitario-leve','component','Alternador'),
('utilitario-leve','component','Motor de partida'),
('utilitario-leve','component','Radiador'),
('utilitario-leve','component','Bomba de água'),
('utilitario-leve','component','Injetor'),
('utilitario-leve','component','Filtro'),
('utilitario-leve','component','Pastilhas de freio'),
('utilitario-leve','component','Discos de freio'),
('utilitario-leve','component','Amortecedor'),
('utilitario-leve','component','Embreagem'),
('utilitario-leve','component','Pneu'),
('utilitario-leve','component','Sensor'),
('utilitario-leve','component','Módulo eletrônico'),
('motocicleta','diagnosis','Falha de partida'),
('motocicleta','diagnosis','Falha de alimentação'),
('motocicleta','diagnosis','Falha de ignição'),
('motocicleta','diagnosis','Falha de carga'),
('motocicleta','diagnosis','Falha de frenagem'),
('motocicleta','diagnosis','Ruído na transmissão'),
('motocicleta','diagnosis','Falha de suspensão'),
('motocicleta','component','Bateria'),
('motocicleta','component','Motor de partida'),
('motocicleta','component','Estator'),
('motocicleta','component','Regulador de tensão'),
('motocicleta','component','Vela'),
('motocicleta','component','Injetor'),
('motocicleta','component','Carburador'),
('motocicleta','component','Corrente'),
('motocicleta','component','Coroa'),
('motocicleta','component','Pinhão'),
('motocicleta','component','Pastilhas de freio'),
('motocicleta','component','Amortecedor'),
('motocicleta','component','Pneu'),
('motocicleta','component','Embreagem')
) v(code,kind,label)
join public.catalog_equipment_types t on t.code=v.code
on conflict do nothing;
insert into private.equipment_technical_catalog(catalog_equipment_type_id,kind,label,requires_component)
select t.id,'solution',v.label,v.required from (values
 ('televisor','Substituição do kit de LEDs',false),('celular','Recuperação de trilhas',true),('tablet','Recuperação de trilhas',true),
 ('refrigerador','Correção de vazamento de refrigerante',false),('freezer','Correção de vazamento de refrigerante',false),
 ('ar-condicionado-split','Correção de vazamento de refrigerante',false),('ar-condicionado-de-janela','Correção de vazamento de refrigerante',false),
 ('ar-condicionado-portatil','Correção de vazamento de refrigerante',false),('camara-fria','Correção de vazamento de refrigerante',false),
 ('impressora','Alinhamento do cabeçote',false),('notebook','Reinstalação do sistema operacional',false),('desktop','Reinstalação do sistema operacional',false),('all-in-one','Reinstalação do sistema operacional',false),
 ('automovel','Alinhamento e balanceamento',false),('utilitario-leve','Alinhamento e balanceamento',false),('motocicleta','Ajuste da transmissão',false),
 ('painel-solar','Limpeza do módulo fotovoltaico',false),('inversor-solar','Reconfiguração de parâmetros',false),('controlador-de-carga','Reconfiguração de parâmetros',false)
) v(code,label,required) join public.catalog_equipment_types t on t.code=v.code on conflict do nothing;
commit;
