---
name: fiscal
description: Use ao alterar o módulo Fiscal do Union World: NFS-e, NF-e, produtos, cancelamento, grupos tributários, manifestação do destinatário, captura e sincronização.
---

# Fiscal

**Antes de agir:** ler `$UNION_WORLD_VAULT/04 Módulos/Fiscal.md`. Antes de qualquer mudança que emita ou cancele documento, acionar o subagente `auditor-fiscal`.

**Fonte de verdade:** código e migrations. Os documentos `docs/fiscal*`, `docs/nfse-stage1.md` e `docs/fiscal/` estão desatualizados e têm aviso no topo.

**Código**
- Interface: `src/features/fiscal/presentation/` (`FiscalPage.tsx`, `FiscalEmissionWizard.tsx`, `FiscalManifestationDialog.tsx`).
- Dados do cliente: `src/features/fiscal/infrastructure/fiscal-workspace.repository.ts`.
- Regras no navegador: `src/features/fiscal/domain/` (`order-fiscal-preview.mjs`).
- Servidor: `supabase/functions/fiscal-admin`, `fiscal-read`, `fiscal-capture-worker` e a lógica compartilhada em `supabase/functions/_shared/fiscal/`.
- Migrations: `supabase/migrations/*_fiscal_*.sql` (32 arquivos).

**Testes**
- `npm run test:fiscal` (roda `supabase/functions/_shared/fiscal/*.test.mjs`, com fetch simulado).
- Preview da OS: `node --test src/features/fiscal/domain/order-fiscal-preview.test.mjs` (não está no `test:fiscal`).

**Regras que não podem regredir**
- Confirmação explícita para emitir, cancelar e processar pendências.
- Chave de idempotência persistida antes da chamada ao provedor.
- Erro de comunicação é "incerto": reconciliar antes de repetir.
- Produção só com `production_enabled` e as flags `FISCAL_*_ENABLED`.

Nunca disparar chamadas reais ao provedor a partir do assistente.
