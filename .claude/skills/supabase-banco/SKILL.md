---
name: supabase-banco
description: Use ao criar ou revisar migrations, RLS, funções SQL, RPCs, buckets de Storage, cron e Edge Functions do Supabase do Union World.
---

# Supabase, banco e RLS

**Antes de agir:** ler `$UNION_WORLD_VAULT/02 Supabase/Supabase, banco e Storage.md`, `Migrations e publicação de banco.md` e `Edge Functions.md`.

**Procedimento**
1. Criar a migration em `supabase/migrations/AAAAMMDDHHMMSS_descricao.sql`, com reversão documentada.
2. Acionar o subagente `auditor-rls-tenant` antes de aprovar.
3. Validar em banco de teste com usuários de duas empresas.
4. Aplicar em produção somente com autorização do responsável.
5. Commitar a migration junto do código que depende dela.

**Ferramentas**
- Supabase MCP (remoto, OAuth, restrito ao projeto): leitura, SQL, migrations e Edge Functions. Ações que alteram o banco pedem aprovação a cada chamada. O hook bloqueia DROP de tabela/schema/banco e TRUNCATE.

Commit na `main` não prova que a migration foi aplicada. Verificar no Supabase.
