# Proposta: perfil do motorista no aplicativo (não aplicada)

Situação em 28/12/2026. **Nada disto está no banco.** O arquivo fica fora de `supabase/migrations` de propósito, para
que nenhuma publicação de banco o aplique. Só vira migration com autorização do responsável.

## Por que é necessária

As regras atuais (RLS) só deixam o motorista ler as paradas da jornada **aberta**. Somar as últimas jornadas no
aparelho daria um número errado. Sem estas mudanças o aplicativo 1.9.2 funciona, com estas limitações:

| No perfil | Sem a mudança | Com a parte |
|---|---|---|
| Entregas e coletas concluídas | "—" | 1 |
| Cargo, e veículo quando não há jornada aberta | vazio | 1 |
| Tempo de atividade | data da jornada mais antiga já carregada | 1 |
| Foto do motorista | avatar padrão | 1 e 2 |
| Foto do veículo | não aparece | 1 e 3 |
| Número de série do equipamento | não aparece | 4 |

As partes 2, 3 e 4 são independentes entre si e podem ficar de fora.

## O que muda em acesso

- Nenhuma tabela, coluna ou dado é apagado ou alterado. Entra um índice.
- Todas as funções partem de `auth.uid()` e exigem vínculo de motorista ativo na empresa informada.
- O motorista passa a ver **só** os próprios totais, a própria foto e a foto do veículo que usa.
- Valores financeiros não entram.

## Parte 1: resumo do perfil

```sql
create index if not exists logistics_shifts_driver_recent
  on public.logistics_shifts (organization_id, driver_id, started_at desc);

-- Vínculo de motorista de quem chamou. Uma única regra para todas as partes.
create or replace function private.current_logistics_driver(p_org uuid)
returns table(driver_id uuid, employee_id uuid, function_name text, created_at timestamptz)
language sql stable security definer set search_path to '' as $$
  select d.id, e.id, e.function_name, d.created_at
  from public.logistics_drivers d
  join public.employees e on e.id = d.employee_id and e.organization_id = d.organization_id
  where d.organization_id = p_org and d.is_active and e.is_active
    and e.profile_id = (select auth.uid())
    and private.can_access_field_tracking(p_org, 'field_tracking.share')
  limit 1
$$;

-- Veículo da jornada aberta; sem ela, o da última; sem jornada, o veículo próprio.
create or replace function private.current_driver_vehicle(p_org uuid)
returns uuid language sql stable security definer set search_path to '' as $$
  select coalesce(
    (select s.vehicle_id from public.logistics_shifts s
      where s.organization_id = p_org and s.driver_id = d.driver_id and s.cancel_reason is null
      order by (s.ended_at is null) desc, s.started_at desc limit 1),
    (select v.id from public.logistics_vehicles v
      where v.organization_id = p_org and v.owner_driver_id = d.driver_id and v.is_active
      order by v.created_at desc limit 1))
  from private.current_logistics_driver(p_org) d
$$;

create or replace function private.driver_profile_summary(p_org uuid)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'deliveries', t.deliveries,
    'pickups', t.pickups,
    'active_since', d.created_at,
    'function_name', d.function_name,
    'photo_path', (
      select p.storage_path from public.entities n
      join public.registration_photos p on p.entity_id = n.id and p.organization_id = n.organization_id
      where n.organization_id = p_org and n.legacy_employee_id = d.employee_id
      order by p.updated_at desc limit 1),
    'vehicle', (
      select jsonb_build_object('name', v.name, 'plate', v.plate, 'photo_path', (
        select f from unnest(v.registration_photos) f where split_part(f, '/', 4) like 'vehicle-%' limit 1))
      from public.logistics_vehicles v
      where v.organization_id = p_org and v.id = private.current_driver_vehicle(p_org)))
  from private.current_logistics_driver(p_org) d
  cross join lateral (
    select count(*) filter (where j.kind = 'delivery' and j.status = 'delivered') as deliveries,
           count(*) filter (where j.kind = 'pickup' and j.status in ('collected', 'received')) as pickups
    from public.logistics_shifts s
    join public.logistics_jobs j on j.organization_id = s.organization_id and j.shift_id = s.id
    where s.organization_id = p_org and s.driver_id = d.driver_id
  ) t
$$;

create or replace function public.driver_profile_summary_v1(p_org uuid)
returns jsonb language sql stable set search_path to '' as
$$ select private.driver_profile_summary(p_org) $$;

revoke all on function private.current_logistics_driver(uuid), private.current_driver_vehicle(uuid),
  private.driver_profile_summary(uuid), public.driver_profile_summary_v1(uuid) from public, anon;
grant execute on function private.driver_profile_summary(uuid), public.driver_profile_summary_v1(uuid) to authenticated;
```

Quem não é motorista ativo da empresa recebe `null`.

## Parte 2: foto do próprio motorista

Acrescenta uma condição à regra que hoje libera a foto para quem consulta clientes ou o mapa de campo.

```sql
create or replace function private.can_read_registration_photo(p_org uuid, p_entity uuid)
returns boolean language sql stable security definer set search_path to '' as $$
 select auth.uid() is not null and exists(select 1 from public.entities e where e.id=p_entity and e.organization_id=p_org and (
 private.has_effective_organization_permission(p_org,'customers.view') or private.can_write_registration_photo(p_org,p_entity) or
 (private.can_access_field_tracking(p_org,'field_tracking.view') and exists(select 1 from public.logistics_drivers d where d.organization_id=p_org and d.employee_id=e.legacy_employee_id)) or
 exists(select 1 from private.current_logistics_driver(p_org) me where me.employee_id=e.legacy_employee_id)))
$$;
```

Antes de aplicar, conferir se a definição em produção ainda é a da baseline mais este acréscimo.

## Parte 3: foto do veículo usado pelo motorista

O bucket `logistics-vehicle-files` tem uma política restritiva, então as duas políticas de leitura precisam mudar.
Só a foto do veículo é liberada: placa, documentos e comprovantes continuam restritos à gestão.

```sql
create or replace function private.driver_vehicle_photo_access(p_name text)
returns boolean language sql stable security definer set search_path to '' as $$
  select split_part(p_name, '/', 4) like 'vehicle-%' and exists (
    select 1 from public.logistics_vehicles v
    where v.organization_id::text = split_part(p_name, '/', 1)
      and p_name = any(v.registration_photos)
      and v.id = private.current_driver_vehicle(v.organization_id))
$$;
revoke all on function private.driver_vehicle_photo_access(text) from public, anon;
grant execute on function private.driver_vehicle_photo_access(text) to authenticated;

alter policy fleet_files_read on storage.objects using (
  bucket_id = 'logistics-vehicle-files'
  and (private.vehicle_file_access(name, false) or private.driver_vehicle_photo_access(name)));
alter policy fleet_files_read_guard on storage.objects using (
  bucket_id <> 'logistics-vehicle-files'
  or private.vehicle_file_access(name, false) or private.driver_vehicle_photo_access(name));
```

## Parte 4: número de série do equipamento

Em `public.driver_app_snapshot_v1`, no objeto `equipment`, acrescentar uma linha:

```sql
    'serial_number', ce.serial_number,
```

Na hora de criar a migration, copiar a definição **mais recente** da função e acrescentar só essa linha. O aplicativo
já lê o campo quando ele existe.

## Verificação depois de aplicar

1. Motorista: a função devolve os próprios totais; com o identificador de outra empresa, `null`.
2. Usuário sem vínculo de motorista: `null`.
3. Motorista abre a própria foto e a do veículo; não abre foto da placa, documento, comprovante nem foto de outro
   veículo.
4. Gestão continua vendo fotos e arquivos como antes.
5. `get_advisors` (segurança) sem alerta novo.

## Como desfazer

Restaurar as duas políticas e `can_read_registration_photo` para as definições da baseline e remover as funções
novas. O índice pode ficar.
