---
name: entrega-deploy
description: Use ao preparar commit, validação, push, PR ou verificação de deploy do Union World (GitHub Actions, HostGator FTPS).
---

# Entrega e deploy

**Antes de agir:** ler `$UNION_WORLD_VAULT/08 Desenvolvimento/GitHub, branches e deploy.md` e o `AGENTS.md` do repositório.

**Estado verificado (18/12/2026):** a `main` não tem proteção de branch nem rulesets. A entrega direta na `main` só ocorre com autorização do responsável.

**Validação antes do commit:** `npm run test:quality`, testes focados e, quando houver TSX, `npm run build:crm` e `npm run build:site`.

**GitHub:** `gh` autenticado. Consultas de runs: `gh run list --branch <branch> --json ...` (no PowerShell, formatar com `ConvertFrom-Json`). Falha: `gh run view <id> --log-failed`.

**Relatório final:** SHA e URL do commit, testes, Supabase, publicação. Se não for possível verificar a publicação, escrever "committed to main; publication not verified".

Merge, push para `main`, exclusão de branch remota e alteração de proteção exigem autorização explícita (o hook bloqueia os comandos).
