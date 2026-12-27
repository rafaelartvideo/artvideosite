---
name: ordens-de-servico
description: Use ao alterar Ordens de Serviço (OS) do Union World: editor, orçamento, situações, conclusão, retorno, garantia, recebimento de equipamento e painel do técnico.
---

# Ordens de Serviço

**Antes de agir:** ler `$UNION_WORLD_VAULT/04 Módulos/Ordens de Serviço.md` e `$UNION_WORLD_VAULT/10 Decisões/Regras de negócio.md`.

**Código**
- Regras puras: `src/features/orders/domain/` (ex.: `order-automatic-flow.mjs`, `order-label-print.ts`).
- Fluxo e formulário: `src/features/orders/application/` (ex.: `order-form.ts`, `order-submission.ts`, `useOrderCompletion.ts`, `order-warranty.ts`).
- Telas: `src/features/orders/presentation/` (ex.: `OrderEditorPage.tsx`, `OrderCompletionModal.tsx`, `OrderReturnStartDialog.tsx`).
- Técnico: `src/features/technician-panel/` (`TechnicianPanel.tsx`, `technician-tasks.repository.ts`).
- Situações: `src/features/order-situations/`.
- Edge Functions: `order-intake`, `order-mobile-edit`, `order-mobile-checklist`.

**Testes**
- `node --test src/features/orders/domain/order-automatic-flow.test.mjs src/features/orders/domain/paid-equipment-warranty-regression.test.mjs`
- Regressões de UI do módulo: `src/features/orders/domain/*-regression.test.mjs` (listadas em `test:regressions`).

**Armadilhas**
- OS com equipamento sem recebimento físico confirmado não mostra seções comerciais.
- Ações comerciais do painel técnico passam por RPC com permissão própria, não por endpoint geral.
- Antes de mudar uma situação, conferir o fluxo automático em `order-automatic-flow.mjs`.

Depois de implementar: atualizar a nota do módulo e o `Histórico de desenvolvimento`.
