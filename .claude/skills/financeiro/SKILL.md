---
name: financeiro
description: Use ao alterar o módulo Financeiro do Union World: contas a pagar e a receber, caixa, movimentações, recorrências, liquidação, cancelamento, estorno e aprovações.
---

# Financeiro

**Antes de agir:** ler `$UNION_WORLD_VAULT/04 Módulos/Financeiro.md` e `$UNION_WORLD_VAULT/10 Decisões/Regras de negócio.md`.

**Código**
- Regras puras: `src/features/finance/domain/` (`finance-entry.mjs`, `finance-approval.mjs`, `finance-due-urgency.mjs`, `finance-advanced.mjs`, `finance-integration.mjs`).
- Hooks: `src/features/finance/application/` (`useFinanceEntries.ts`, `useFinanceMovements.ts`, `useFinanceRecurring.ts`, `useFinanceCash.ts`).
- Telas: `src/features/finance/presentation/` (`FinanceCancellationDialogs.tsx`, `FinanceSettlementDialog.tsx`, `FinanceEntryEditorDialog.tsx`).

**Testes**
- `npm run test:finance` (roda `src/features/finance/domain/*.test.mjs`).
- Específicos: `finance-cancellation-password.test.mjs`, `finance-entry.test.mjs`.

**Armadilhas**
- Cancelamento e estorno exigem motivo e senha. Não remover essa etapa.
- Pagamento parcial, juros e multa têm regra própria: testar valores de borda.
- Recebível de garantia nasce da OS; alterar a OS pode afetar o financeiro.
