# Baseline das migrations a partir do schema real (opção B) — 18/12/2026

Status: **Preparado e validado em ambiente isolado. Não aplicado em produção.** A adoção (escrita no histórico de migrations) e o `db push` dependem de autorização específica do responsável.

Plano de origem e diagnóstico: `docs/audits/2026-12-18-migration-reconciliation.md` e o manifesto `docs/audits/2026-12-18-migration-reconciliation-manifest.csv`. Complementa o PR #145 (homologação isolada e backup), sem sobreposição de arquivos.

## 1. O que muda no repositório

| Antes | Depois |
|---|---|
| `supabase/migrations/` com 1.197 arquivos para 1.079 registros no banco: 566 aplicados com outra versão, 54 com a mesma versão e conteúdo diferente, 165 sem registro, além de 49 registros sem arquivo (manifesto) | `supabase/migrations/20261218150000_production_baseline.sql` (schema real) + migrations novas |
| — | `supabase/migrations-archive/`: os 1.197 arquivos originais, sem alteração de conteúdo (só renomeação de pasta) |
| Testes e scripts liam `supabase/migrations/<arquivo>` | Leem `supabase/migrations-archive/<arquivo>`; os leitores dinâmicos procuram nas duas pastas e ignoram o baseline |
| — | `scripts/supabase-baseline/`: extrator, montagem, adoção, rollback e verificação |

O baseline foi extraído depois da última migration da `main` (`20261218124403`), que já está registrada em produção.

## 2. Representação do schema

Extração **somente leitura** do catálogo de produção (PostgreSQL 17.6), com `search_path` vazio: todo DDL sai qualificado pelo schema. A ordem do arquivo respeita as dependências:

1. schemas, extensões e sequências;
2. funções sem tipo de tabela na assinatura (`check_function_bodies = off`);
3. tabelas e opções de tabela;
4. funções que usam tipo de tabela;
5. views em ordem topológica;
6. defaults e sequências vinculadas;
7. constraints;
8. **índices antes das FKs**, porque algumas FKs dependem de índice único;
9. FKs, gatilhos, RLS e políticas;
10. permissões de schema, tabela, coluna e função, e privilégios padrão;
11. comentários e publicação Realtime;
12. objetos nossos na plataforma.

| Categoria | Produção | Baseline recarregado |
|---|---:|---:|
| Schemas próprios criados (`public` já existe) | 4 | 4 |
| Extensões | 6 | 6 (no PGlite 4 viram stub) |
| Sequências | 5 | 5 |
| Tabelas / RLS ativa / opções | 481 / 464 / 3 | iguais |
| Defaults / constraints / FKs | 1.882 / 2.013 / 1.180 | iguais (10 CHECK diferem só em parênteses) |
| Índices / gatilhos / políticas | 895 / 683 / 760 | iguais |
| Funções / views | 1.516 / 10 | iguais |
| Permissões de tabela / coluna / função / schema / padrão | 515 / 316 / 1.516 / 4 / 3 | iguais |
| Comentários / publicação Realtime | 256 / 103 tabelas | iguais |
| Gatilho em `auth.users` / buckets / jobs do cron | 1 / 26 / 12 | iguais |

Particularidades reproduzidas:
- privilégios padrão de `postgres` em `public` sem `anon` e `authenticated` (diferente de um projeto novo do Supabase);
- colunas geradas;
- colunas identity;
- views com `security_invoker`;
- opções de autovacuum;
- grants por coluna, sempre na forma `grant <privilégio> (coluna)` para cada privilégio.

### Objetos gerenciados pelo Supabase (não recriados)

Ficam fora:
- schemas `auth`, `storage`, `realtime`, `vault`, `cron`, `net`, `graphql`, `graphql_public`, `extensions`, `pgbouncer` e `supabase_migrations`;
- objetos que pertencem a extensões;
- event triggers;
- papéis da plataforma;
- políticas `cron_job_policy` e `cron_job_run_details_policy`, criadas pelo próprio `pg_cron`.

Entram, por serem nossos:
- o gatilho `on_auth_user_created`;
- 92 políticas em `storage.objects` e 1 em `storage.buckets`;
- 4 políticas em `realtime.messages`;
- 26 buckets;
- 12 jobs do cron, que só chamam funções `private.*`;
- a lista de tabelas da publicação `supabase_realtime`.

### O que não está no baseline

- **Dados.** Nenhum dado de cliente nem valor atual de sequência. Tabelas de catálogo também ficam de fora; um banco novo precisa de seed (pendência abaixo).
- **Segredos.** Varredura sem JWT, chaves `sbp_`/`sk_`, `Bearer` ou senhas. A URL do projeto aparece 6 vezes, como já acontece em 7 migrations do repositório.

## 3. Validação em ambiente isolado (PGlite 0.6.3, Postgres em WebAssembly)

A plataforma é simulada por `scripts/supabase-baseline/verify/scaffold.mjs`: papéis, stubs de `auth`, `storage`, `realtime`, `cron`, `net` e `vault`, e privilégios padrão de projeto novo. `pg_cron`, `pg_net`, `pg_stat_statements` e `supabase_vault` não existem no PGlite e viram stub.

| Teste | Resultado |
|---|---|
| Carga item a item | 0 falhas |
| Ida e volta (`verify/roundtrip.mjs`): executar o arquivo inteiro (cerca de 6 s) e reextrair | Catálogo igual ao de produção, exceto as 4 extensões em stub e 10 CHECK com formatação diferente (o Postgres 19 do PGlite achata cadeias de `AND`; conferido normalizando parênteses e espaços) |
| Adoção num banco existente simulado (`verify/upgrade-test.mjs`): baseline + 1.079 registros de histórico | Schema idêntico antes e depois (impressão digital `d35f227efed152e0`); histórico ativo só com o baseline; cópia integral preservada; nenhuma versão remota sem arquivo local |
| Migrations posteriores sobre o banco adotado | `20261218190000`, `191000` e `192000` aplicadas; os 3 contratos SQL passam |
| Rollback do histórico | Restaurado byte a byte (md5 igual ao original) |
| Banco novo do zero | Mesma impressão digital do banco existente; as 3 migrations e os contratos passam |
| Contratos do repositório (`supabase/tests/*.sql`) sobre o baseline | 11 de 24 passam. As falhas dependem de dados ou fixtures (10), de fixtures que conflitam com o scaffold (2) ou da GUC `audit.organization_id` (1). Nenhuma acusa objeto de schema ausente |

Como repetir:

```bash
npm i --prefix <pasta fora do projeto> @electric-sql/pglite@0.6.3
export PGLITE_MODULE=<pasta>/node_modules/@electric-sql/pglite/dist/index.js
SUPABASE_DB_URL=<conexão somente leitura> node scripts/supabase-baseline/extract.mjs <extração>
node scripts/supabase-baseline/verify/roundtrip.mjs <extração>
EXTRA_MIGRATION_ROOTS="<worktree1>;<worktree2>" node scripts/supabase-baseline/verify/upgrade-test.mjs <extração>
```

## 4. Adoção em produção (só com autorização específica)

Pré-condições:
- branch mesclada;
- nenhuma migration nova aplicada desde a extração;
- backup lógico externo recente (runbook `docs/audits/2026-10-30-backup-runbook.md`).

1. **Congelar mudanças de schema** até o fim do procedimento. Não aplicar nada pelo painel nem pelo `apply_migration` do MCP.
2. **Checar deriva.** Rodar `extract.mjs` contra produção numa pasta nova e `assemble.mjs` num arquivo temporário. Comparar com o baseline do repositório, ignorando a linha da data. Se houver diferença, gerar um baseline novo num PR antes de seguir.
3. **Conferir o estado atual.** `supabase migration list` (somente leitura): o remoto mostra o histórico antigo; o local mostra o baseline e as migrations novas.
4. **Adotar.** `psql -v ON_ERROR_STOP=1 -f scripts/supabase-baseline/adopt.sql`, numa transação. O script copia o histórico para `supabase_migrations.schema_migrations_pre_baseline`, confere a contagem, apaga os registros antigos e registra `20261218150000`. **Não altera o schema.**
5. **Verificar.** `supabase migration list` mostra o baseline nos dois lados e só as migrations novas pendentes. `supabase db push --dry-run` lista apenas elas.
6. **Aplicar as migrations novas** com `supabase db push`, em outra autorização. A ordem está no plano de publicação.

Sem o passo 4, o `db push` continua recusando rodar, porque há versões remotas sem arquivo local. Por isso mesclar esta branch antes da adoção não muda nada em produção.

## 5. Rollback

- **Histórico.** `scripts/supabase-baseline/rollback.sql` devolve `schema_migrations` exatamente como estava, a partir da cópia (testado com md5). Manter a tabela `schema_migrations_pre_baseline` por pelo menos 30 dias. Ela fica no schema `supabase_migrations`, que não é exposto pela API.
- **Repositório.** Reverter o merge traz a pasta `supabase/migrations` antiga. Se o histórico já tiver sido adotado, rodar o rollback do histórico antes.
- **Schema.** A adoção não toca o schema, então não há rollback de schema. As migrations posteriores têm rollback próprio, descrito no plano de publicação.

## 6. Riscos e pendências

- **Seed de banco novo.** O baseline cria só a estrutura. Catálogos como `permissions` (47 linhas), `system_modules` e possivelmente `print_template_fields` precisam de um `seed.sql` para homologação. Pendente.
- **16 migrations antigas não aplicadas ou divergentes** (seção 3 do plano) foram para o arquivo como estão. Se alguma mudança ainda for desejada, ela vira migration nova depois do baseline.
- **Branches abertas com migrations de versão anterior a `20261218150000`** precisam ser renomeadas para depois do baseline antes do merge. Senão, o CLI as trata como fora de ordem.
- **Testes de contrato que dependem de dados** continuam precisando de fixtures. Não indicam falha do baseline.
- **Diferença de versão.** O PGlite roda Postgres 19 e a produção roda 17.6. A carga completa foi validada no PGlite. Antes da adoção, recomenda-se carregar o baseline num projeto de homologação real (PR #145).
- **Mudança feita fora do CLI depois da extração** invalida a comparação. O passo 2 da adoção existe para isso.
