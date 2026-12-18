---
name: whatsapp-atendimento
description: Use ao alterar o WhatsApp do Union World: caixa de entrada, contatos, fotos de perfil, envio pela OS, filas, ponte WuzAPI e o módulo Atendimentos.
---

# WhatsApp e Atendimentos

**Antes de agir:** ler `$UNION_WORLD_VAULT/04 Módulos/WhatsApp e Atendimentos.md`.

**Código**
- Domínio: `src/features/whatsapp-channels/domain/` (`attendance-display-preferences.ts`, `contact-file-import.ts`, `quick-reply-variables.mjs`, `visible-avatar-cache.mjs`, `os-whatsapp-queue-access.test.mjs`).
- Aplicação: `src/features/whatsapp-channels/application/` (`private-media-access.ts`, `shared-whatsapp-avatar-cache.ts`).
- Componentes compartilhados: `src/shared/ui/whatsapp/`.
- Serviços: `services/union-wuzapi-bridge/` (ponte, roda na VPS) e `services/union-whatsapp-webhook-queue/`.
- Edge Functions: `union-whatsapp-webhook`, `union-whatsapp-engine`, `union-whatsapp-inbox`, `union-whatsapp-avatar-worker`.
- Documentação das etapas: `docs/union-whatsapp-inbox-stage*.md`.

**Testes**
- `node --test src/features/whatsapp-channels/domain/*.test.mjs`.

**Armadilhas**
- Tabelas `union_whatsapp_*` são o WhatsApp ativo. Tabelas `sac_digital_*` são do SAC desativado: não misturar.
- Não mesclar contatos LID sem número verificável.
- Contadores e backoff são por conta: não compartilhar estado entre contas.
- O SAC Digital foi desativado em 11/11/2026. Não apagar os dados sem backup e teste de restauração.
