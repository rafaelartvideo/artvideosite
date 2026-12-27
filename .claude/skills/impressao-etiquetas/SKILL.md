---
name: impressao-etiquetas
description: Use ao alterar impressão e etiquetas do Union World: Central de impressão, modelos de etiqueta, calibração, impressão rápida, Union Print Agent (Windows) e etiquetas Elgin L-42.
---

# Impressão e Etiquetas

**Antes de agir:** ler `$UNION_WORLD_VAULT/04 Módulos/Impressão e Etiquetas.md` e `docs/print-center.md`.

**Código**
- Domínio: `src/features/print-center/domain/` (`label-design.ts`, `adaptive-label.ts`, `printer-preference.ts`).
- Aplicação: `src/features/print-center/application/` (`print-order-label-direct.ts`, `shared-label-dispatch.ts`).
- Telas: `src/features/print-center/presentation/` (`PrintCenterPage.tsx`, `LabelCanvas.tsx`, `PrintServersPanel.tsx`).
- Agente Windows: `tools/print-agent/` (.NET 8, escuta somente em 127.0.0.1).
- Configurador: `tools/printer-configurator/`.
- Edge Function: `union-print-pairing`.

**Testes**
- `npm run test:print-center` (cobre o domínio; hoje há um único arquivo, `label-design.test.mjs`).

**Armadilhas**
- Permissões separadas: `documents.print_center.manage`, `documents.quick_print.use` e `documents.print`.
- Depois de falha de impressão direta, não repetir automaticamente: o spooler pode ter aceitado parte do lote. Confirmar antes.
- O histórico registra a solicitação, não a saída física da etiqueta.
