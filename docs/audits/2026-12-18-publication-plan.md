# Plano de publicação: segurança, rastreio, orçamentos, baseline e limpeza de Edge Functions (18/12/2026)

Status: **Planejado. Nenhuma etapa executada.** Cada etapa marcada com 🔐 exige autorização específica do responsável. Merge na `main` publica site e CRM automaticamente (workflow `deploy-hostgator.yml`). Migrations e Edge Functions **não** são publicadas pelo deploy da `main`: são aplicadas à parte, pelo CLI.

## Pull requests envolvidos

| PR (branch) | Conteúdo | Efeito em produção no merge |
|---|---|---|
| `chore/claude-development-environment` | Configuração compartilhada do Claude Code e documentação do ambiente | Nenhum (não muda o build) |
| `fix/supabase-anon-unneeded-grants` | Migration `20261218190000`: revoga EXECUTE de `anon` em 6 funções sem uso público | Nenhum até a migration ser aplicada |
| `feat/public-os-tracking-token` | Migration `20261218191000`, Edge Function `service-order-tracking`, site (rastreio por token) e CRM (link e QR nos documentos) | **Site e CRM publicados.** Dependem da migration e da função já publicadas |
| `feat/public-quote-abuse-protection` | Migration `20261218192000`, Edge Function `public-quote-intake`, site (formulários pela função) | **Site publicado.** Depende da migration e da função já publicadas |
| `chore/supabase-migration-baseline` | Baseline do schema real, arquivamento das migrations antigas, ferramentas de adoção | Nenhum (o banco só muda na adoção) |
| `chore/remove-diagnostic-edge-functions` | Remove código morto e a pasta local `server`; laudo da exclusão | CRM republicado sem mudança visível; nenhuma função excluída |

## Dependências

```
baseline (merge) ──► 🔐 adoção do histórico ──► 🔐 db push (190000, 191000, 192000)
                                                       │
                                                       ├─► 🔐 deploy service-order-tracking ──► 🔐 merge rastreio (site + CRM)
                                                       └─► 🔐 deploy public-quote-intake ─────► 🔐 merge orçamentos (site)
                                                                                                       │
                                            (24–72 h de observação; cache do site antigo expirado)    ▼
                                                                               🔐 fase 2: revogar RPCs antigas
merge remoção de funções ──► 🔐 nova checagem de logs ──► 🔐 excluir 4 funções de diagnóstico
```

A regra é **banco → função → site**. O site novo chama RPCs e funções que precisam existir antes. O site antigo continua funcionando com o banco novo, porque as fases 1 são aditivas.

## Ordem de publicação

### 0. Preparação

1. Refazer o login do MCP do Supabase (`/mcp`): ele expirou durante a preparação.
2. Backup lógico externo recente (`docs/audits/2026-10-30-backup-runbook.md`).
3. Congelar mudanças de schema fora do CLI (painel e `apply_migration` do MCP) até o fim da etapa 3.

### 1. PRs sem efeito em produção

Merge de `chore/claude-development-environment` e de `chore/supabase-migration-baseline` 🔐. O deploy roda os testes e os builds. Como o build não muda, nada é publicado.

### 2. Adoção do baseline 🔐

Procedimento completo em `docs/audits/2026-12-18-migration-baseline.md`, seção 4:
1. checagem de deriva;
2. `supabase migration list`;
3. `adopt.sql`;
4. `supabase db push --dry-run`, que deve listar só `190000`, `191000` e `192000`.

**Rollback:** `scripts/supabase-baseline/rollback.sql` restaura o histórico exatamente como estava. O schema não muda.

### 3. Migrations pelo CLI 🔐

`supabase db push` aplica, em ordem:

| Versão | Natureza | Risco | Rollback |
|---|---|---|---|
| `20261218190000` | Revoga EXECUTE de `anon` e `authenticated` em `artvideo_store_available_units_v1` e em 5 funções de gatilho | Baixo: sem chamador direto; as funções que a usam são SECURITY DEFINER; gatilhos não checam EXECUTE ao disparar | `grant execute ... to anon, authenticated` (e `to public` nas de gatilho), conforme o cabeçalho da migration |
| `20261218191000` | Aditiva: funções de rastreio por token e consulta legada, tabelas de tentativas, cron de limpeza. Mantém `track_service_order` | Baixo | Primeiro reverter o site (etapa 5); depois remover as funções novas, as tabelas `private.service_order_tracking_*` e o job `service-order-tracking-attempts-cleanup` |
| `20261218192000` | Aditiva: limites e reserva de envio dos orçamentos, cron de limpeza. Mantém as RPCs antigas | Baixo | Primeiro reverter o site (etapa 6); depois remover as funções `public_quote_intake_*`, a tabela `private.public_quote_rate_limits` e o job `public-quote-rate-limits-cleanup` |

**Sem a adoção do baseline (etapa 2)**, o `db push` recusa rodar. Não usar `apply_migration` do MCP: ele grava outra versão e recria a divergência.

### 4. Edge Functions 🔐

```bash
supabase functions deploy service-order-tracking --no-verify-jwt
supabase functions deploy public-quote-intake --no-verify-jwt
```

As duas são públicas, como as outras funções do site (`artvideo-store-order-status`, `artvideo-site-quote-media`). Testar depois do deploy:
- `OPTIONS` responde 200 com CORS;
- `POST` com corpo inválido responde 400;
- consulta legada com dados errados responde 404 com a mensagem genérica.

**Rollback:** `supabase functions delete <nome>`, só depois de reverter o site que a usa.

### 5. Merge do rastreio (site + CRM) 🔐

Publica o site com o rastreio por token e o CRM com o campo de link/QR nos modelos e o botão "Copiar link de acompanhamento".

Compatibilidade temporária:
- **Navegador com o site antigo em cache.** Continua chamando `track_service_order`, que segue liberada até a fase 2.
- **Documentos e mensagens antigas.** Trazem só o número da OS. O cliente informa o número e os 4 últimos dígitos do telefone.
- **Modelos de impressão.** Não mudam sozinhos. O campo novo precisa ser marcado no editor.

**Rollback:** reverter o merge na `main` 🔐 (republica o site anterior). O banco e a função podem ficar.

### 6. Merge dos orçamentos (site) 🔐

Os dois PRs (rastreio e orçamentos) alteram a mesma linha do `test:regressions` no `package.json`. O segundo a entrar precisa de rebase (conflito trivial: manter os dois testes).

Compatibilidade temporária: o site antigo em cache continua chamando as RPCs antigas, liberadas até a fase 2.

**Rollback:** reverter o merge 🔐.

### 7. Observação (24 a 72 h)

Acompanhar:
- **Logs das duas funções.** Erros 5xx e proporção de 429.
- **Orçamentos criados por dia.** Comparar com a semana anterior: queda brusca indica bloqueio de cliente legítimo.
- **Consultas de rastreio.** Taxa de 404 na consulta legada.

Ajustar os limites, se preciso, numa migration nova (os valores estão nas funções `*_guard_v1` e `*_lookup_v1`).

### 8. Fase 2: revogar as RPCs antigas 🔐

Só depois da etapa 7 e da expiração do cache do site antigo:

- `docs/audits/2026-12-18-track-service-order-revoke.candidate.sql`: a consulta só por número da OS deixa de funcionar;
- `docs/audits/2026-12-18-public-quote-revoke.candidate.sql`: os formulários só passam pela Edge Function.

Os dois viram migrations novas, depois do baseline, aplicadas pelo CLI.

**Rollback:** os `grant execute` indicados no cabeçalho de cada arquivo.

### 9. Exclusão das funções de diagnóstico 🔐

Depois do merge de `chore/remove-diagnostic-edge-functions` e de nova checagem de logs (zero chamadas):

```bash
supabase functions delete probe
supabase functions delete logistics-geoapify-probe
supabase functions delete make-server-529bf66c
supabase functions delete server
```

`artvideo-store-payment-lab` **não** é excluída.

**Rollback:** republicar os stubs a partir de `docs/audits/2026-12-18-edge-diagnostic-functions.md`.

## Matriz de compatibilidade

| Site \ Banco | Sem migrations novas | Com fase 1 | Com fase 2 |
|---|---|---|---|
| Site antigo (cache) | ok | ok | rastreio por número e orçamentos falham: por isso a fase 2 espera o cache |
| Site novo | **quebra** (RPCs e funções ausentes): por isso o site entra por último | ok | ok |
| CRM antigo | ok | ok | ok |
| CRM novo | ok: o link e o QR são gerados (o token e `artvideo_organization_id` já existem), mas só abrem a OS no site depois da etapa 5 | ok | ok |

## Fora deste plano

- A branch `fix/order-receipt-modal-media` (avisos redundantes no recebimento) segue o fluxo normal de PR, sem dependência de banco.
- Seed de catálogo para banco novo: pendência do baseline.
- Tabela `kv_store_529bf66c`, que ficou sem uso: remoção exige decisão separada (operação destrutiva).
