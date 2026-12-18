---
name: crm-interface
description: Use ao criar ou alterar telas do CRM do Union World, para reutilizar componentes compartilhados, preservar a identidade visual e cobrir tema claro/escuro, responsividade e permissões.
---

# Interface do CRM

**Antes de agir:** ler `$UNION_WORLD_VAULT/05 Interface/Padrões de interface e componentes compartilhados.md`.

**Componentes existentes (reutilizar antes de criar)**
- Kit do CRM: `src/shared/ui/admin/` (`AdminDialogManager.tsx`, `AdminFeedback.tsx`, `AdminFormControls.tsx`, `AdminListSection.tsx`, `AdminProgressiveTable.tsx`, `AdminPagination.tsx`, `AdminInlineSearch.tsx`).
- Primitivos: `src/shared/ui/primitives/`.

**Checklist:** reuso do kit; responsividade; tema claro e escuro; permissão correta; dados filtrados pela empresa ativa; regressão de UI atualizada no mesmo conjunto de alterações (ex.: `src/shared/ui/admin/admin-progressive-tables-regression.test.mjs`).

Para revisão, acionar o subagente `revisor-ui`.
