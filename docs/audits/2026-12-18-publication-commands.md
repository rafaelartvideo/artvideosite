# Comandos de publicação por etapa segura (18/12/2026)

Complementa `2026-12-18-publication-plan.md`. Estado verificado em produção (consulta somente leitura) em 18/12/2026:

- `supabase_migrations.schema_migrations` tem 1079 versões, a última é `20261218124403` (a mesma da última migration arquivada). Não houve migration nova desde a extração do baseline. **O baseline ainda não foi adotado.**
- `device-capture` e `union-whatsapp-webhook` rodam com `verify_jwt = false`. Por isso o deploy do webhook usa `--no-verify-jwt` (o `config.toml` agora também fixa isso).
- `service-order-tracking` e `public-quote-intake` ainda não existem em produção.
- Estado dos PRs na `main`: #338, #339, #340, #341, #345 e #347 já entraram. Pendentes: #342 (migration 190000), #343 (191000 + função de rastreio + site), #344 (192000 + função de orçamentos + site) e #346 (migration 200000 + funções `device-capture` e `union-whatsapp-webhook` + site).

Regra: **banco → função → site**. Não há mais hook nem comando de autorização: o controle é o das permissões nativas do Claude Code (`.claude/settings.json`).

**Andamento em 18/12/2026:** backup gerenciado do Supabase conferido (físico diário, último às 09:02 UTC, sem PITR); baseline adotado (histórico 1079 → 1, cópia em `supabase_migrations.schema_migrations_pre_baseline`); migrations 190000, 191000, 192000 e 200000 aplicadas por `supabase db push` a partir da pasta de publicação; `union-whatsapp-inbox` publicada (#348).

## Etapa 0 — preparação 🔐 (responsável)

1. Refazer o login do MCP do Supabase (`/mcp`) e conferir `supabase link` no projeto correto.
2. Backup lógico externo recente: `docs/audits/2026-10-30-backup-runbook.md`.
3. Congelar mudanças de schema fora do CLI (painel e `apply_migration`) até a etapa 5.

## Etapa 1 — PR sem efeito no banco 🔐

```bash
```
Depois o agente roda `gh pr merge 342 --squash` (a migration 190000 passa a existir na `main`, sem ser aplicada).

## Etapa 2 — adoção do baseline 🔐

Seguir `docs/audits/2026-12-18-migration-baseline.md`, seção 4 (checagem de deriva, `supabase migration list`, `psql -v ON_ERROR_STOP=1 -f scripts/supabase-baseline/adopt.sql`, `supabase db push --dry-run`). Rollback: `scripts/supabase-baseline/rollback.sql`.

## Etapa 3 — migrations e funções, a partir de uma pasta de publicação 🔐

As migrations 191000, 192000 e 200000 e as funções novas ainda estão em branches de PR. Para o banco e as funções entrarem **antes** do site, usar uma pasta de publicação temporária (não altera a `main`):

```bash
git fetch origin
git worktree add ../artvideosite-publish -b publish/fase1 origin/main
cd ../artvideosite-publish
git restore --source=origin/feat/public-os-tracking-token -- supabase/migrations/20261218191000_secure_public_service_order_tracking.sql supabase/functions/service-order-tracking
git restore --source=origin/feat/public-quote-abuse-protection -- supabase/migrations/20261218192000_public_quote_intake_rate_limits.sql supabase/functions/public-quote-intake
git restore --source=origin/feat/pacote-melhorias-20261218 -- supabase/migrations/20261218200000_service_images_video_limit.sql supabase/functions/_shared supabase/functions/device-capture supabase/functions/union-whatsapp-webhook supabase/config.toml
supabase db push --dry-run     # deve listar só 190000, 191000, 192000 e 200000
```

Autorizações:

```bash
supabase db push                # aplica 190000, 191000, 192000 e 200000, em ordem
```

`200000` só muda o limite de tamanho do bucket `service-images` para 50 MB (vídeos). Rollback: voltar `file_size_limit` para 10485760.

Funções (autorizar e rodar da mesma pasta):

```bash
supabase functions deploy service-order-tracking --no-verify-jwt
supabase functions deploy public-quote-intake --no-verify-jwt
supabase functions deploy device-capture --no-verify-jwt
supabase functions deploy union-whatsapp-webhook --no-verify-jwt
```

Testes depois do deploy: `OPTIONS` responde 200 com CORS; `POST` inválido responde 400 nas duas funções novas; consulta legada com dados errados responde 404 genérico; enviar um vídeo de teste numa OS pelo "Usar celular"; receber um cartão de contato de teste no WhatsApp (mensagem fica com `message_type = contact`).

Rollback das funções: republicar a versão anterior de `device-capture` e do webhook a partir da `main` antiga; `supabase functions delete <nome>` só para as duas funções novas, e só depois de reverter o site.

## Etapa 4 — merges do site 🔐

Só depois das etapas 2 e 3:

```bash
```
Ordem: #343 (rastreio), #344 (orçamentos; o segundo a entrar precisa de `git merge origin/main` por causa da linha de testes do `package.json`), #346 (pacote de melhorias; tirar do rascunho com `gh pr ready 346` depois da revisão final). Cada merge dispara o deploy no HostGator (`deploy-hostgator.yml`).

## Etapa 5 — observação (24 a 72 h) e fase 2 🔐

Logs das funções, taxa de 429, orçamentos por dia e 404 do rastreio legado. Só depois: migrations de revogação das RPCs antigas e exclusão das 4 funções de diagnóstico (plano, etapas 8 e 9). Nada disso é feito antes do fim da observação.

## Proteções que continuam

Push forçado, `reset --hard`, `clean`, `db reset`, exclusão de função/branch remota e `--no-verify` seguem negados em `permissions.deny`. A fase 2 (revogar RPCs antigas e excluir as quatro funções de diagnóstico) só depois da observação de 24 a 72 h.
