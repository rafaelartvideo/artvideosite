---
name: crm-interface
description: Use ao criar ou alterar telas do CRM do Union World, para reutilizar componentes compartilhados, preservar a identidade visual e cobrir tema claro/escuro, responsividade e permissões.
---

# Interface do CRM

**Antes de agir:** ler `$UNION_WORLD_VAULT/05 Interface/Padrões de interface e componentes compartilhados.md` e, para tokens, movimento e estados de componente, `05 Interface/Design System do Union World.md`.

**Componentes existentes (reutilizar antes de criar)**
- Kit do CRM: `src/shared/ui/admin/` (`AdminDialogManager.tsx`, `AdminFeedback.tsx`, `AdminFormControls.tsx`, `AdminListSection.tsx`, `AdminProgressiveTable.tsx`, `AdminPagination.tsx`, `AdminInlineSearch.tsx`).
- Primitivos: `src/shared/ui/primitives/`.

**Design System (obrigatório em tela nova):** tokens e `motion-*` de `src/styles/design-tokens.css` (sem `transition-all` nem duração fixa); `AdminButton` com Promise para ação assíncrona (`feedback` só se o handler rejeita em caso de falha); `Switch`/`FToggle` para ligar/desligar; `AdminSubsectionTabs`/`AdminSubnav` para abas (indicador deslizante); `AdminDialog` para modais. Catálogo dev em `/design-system`. Contrato: `scripts/quality/design-system-contract.test.mjs`.

**Direção visual:** sóbria e profissional; sem neon, brilho, sombra colorida, gradiente decorativo nem elevação no hover (ver `Design System do Union World` > Direção visual).

**Checklist:** reuso do kit; responsividade; tema claro e escuro; permissão correta; dados filtrados pela empresa ativa; regressão de UI atualizada no mesmo conjunto de alterações (ex.: `src/shared/ui/admin/admin-progressive-tables-regression.test.mjs`).

Para revisão, acionar o subagente `revisor-ui`.
