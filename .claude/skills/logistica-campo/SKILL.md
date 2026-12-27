---
name: logistica-campo
description: Use ao alterar Logística e Mapa de Campo do Union World: mapa, veículos, motoristas, rotas, jornadas, evidências, portal do motorista e rastreamento Traccar.
---

# Logística e Mapa de Campo

**Antes de agir:** ler `$UNION_WORLD_VAULT/04 Módulos/Logística e Mapa de Campo.md`.

**Código** (o módulo está dentro de `src/features/field-tracking/`; não existe pasta `logistics` própria)
- Domínio: `domain/` (`field-trip.mjs`, `route-planner.mjs`, `journey-road.mjs`, `navigation-links.mjs`).
- Dados: `infrastructure/` (`driver-portal.repository.ts`, `logistics-routes.repository.ts`, `logistics-evidence.repository.ts`).
- Telas: `presentation/` (`DriverPortal.tsx`, `FieldTrackingReporter.tsx`, `RoutesWorkspace.tsx`, `LogisticsJobsWorkspace.tsx`, `JourneyMap.tsx`).
- Edge Functions: `logistics-heigit`, `field-tracking-device`, `field-tracking-traccar`.
- Documentação: `docs/logistics/driver-subdomain.md`.

**Testes**
- `node --test src/features/field-tracking/domain/field-trip.test.mjs src/features/field-tracking/domain/driver-live-access.test.mjs src/features/field-tracking/domain/logistics-complete.test.mjs`
- Regressões de contrato em `src/features/field-tracking/domain/*.test.mjs`.

**Armadilhas**
- O portal do motorista tem sessão e PWA próprios. Não transferir tokens entre domínios.
- GPS é obrigatório. Coleta e entrega são duas etapas.
- Não alterar a configuração do Traccar do motorista sem autorização.
