# Baseline das migrations

Ferramentas da opção B da reconciliação. Procedimento completo, validação, adoção e rollback: `docs/audits/2026-12-18-migration-baseline.md`.

| Arquivo | Função | Escreve em produção? |
|---|---|---|
| `extract.mjs` + `extract/*.sql` | Lê o catálogo (sessão `default_transaction_read_only=on`) e grava JSON numa pasta local | Não |
| `assemble.mjs` | Monta o baseline em ordem de dependência a partir do JSON | Não |
| `verify/scaffold.mjs` | Réplica mínima da plataforma Supabase para PGlite | Não |
| `verify/roundtrip.mjs` | Carrega o baseline num banco novo e compara o catálogo com a extração | Não |
| `verify/upgrade-test.mjs` | Simula adoção, migrations posteriores, rollback e banco novo | Não |
| `adopt.sql` | Registra o baseline no histórico (guarda cópia do histórico antigo) | **Sim: só com autorização** |
| `rollback.sql` | Devolve o histórico a partir da cópia | **Sim: só com autorização** |

O PGlite não é dependência do projeto. Instale-o fora do repositório e aponte `PGLITE_MODULE` para `@electric-sql/pglite/dist/index.js`, a mesma convenção de `supabase/tests/permission-scope-cache.mjs`.

Nunca grave a URL do banco, senhas ou a extração (`*.out.json`) no repositório.
