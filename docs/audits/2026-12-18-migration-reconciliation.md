# Reconciliação de migrations — plano (18/12/2026)

Status: **Planejado; opção B escolhida e preparada** em `docs/audits/2026-12-18-migration-baseline.md` (branch `chore/supabase-migration-baseline`). Nada foi aplicado, registrado ou reparado no banco remoto. Toda escrita remota descrita aqui (`migration repair`, export de baseline aplicado, `db push`) depende de autorização do responsável.

Anexo: [`2026-12-18-migration-reconciliation-manifest.csv`](2026-12-18-migration-reconciliation-manifest.csv): uma linha por arquivo local e por registro remoto sem par, com situação, evidência no schema e ação proposta. O separador é `;`.

## 1. Como foi levantado

| Fonte | Como | Volume |
|---|---|---|
| Arquivos locais | `supabase/migrations/*.sql` na `main` (`fca4a5232`) | 1.195 arquivos, mais 2 `.sql.tsx` fora do padrão |
| Histórico remoto | `supabase_migrations.schema_migrations` (version, name, statements), somente leitura | 1.079 registros |
| Schema real | `pg_proc` (1.510 funções em public/private, hash do corpo), `pg_class`/`pg_attribute` (2.128 relações, 5.259 colunas), `pg_policies` (756), `pg_trigger` (691), `cron.job` (12) | — |

Comparação de conteúdo: o SQL foi normalizado (comentários `--` removidos e espaços colapsados) e comparado por hash, dos dois lados. Assim, um arquivo renomeado com o mesmo conteúdo é reconhecido como a mesma migration.

## 2. Resultado

### Lado local (1.195 arquivos)

| Situação | Qtde | Significado |
|---|---:|---|
| Aplicada, mesma versão | 397 | Arquivo e registro idênticos. Nada a fazer. |
| Aplicada com outra versão | 566 | O conteúdo é idêntico a um registro remoto, mas o nome do arquivo tem outra versão. É o efeito do `apply_migration` do MCP e do painel, que gravam a versão no momento da execução. |
| Mesma versão, conteúdo diferente | 54 | O arquivo foi editado depois de aplicado. O que vale no banco é o SQL do histórico. |
| Mesmo nome no remoto, conteúdo diferente | 13 | Mesma situação, com versões diferentes. |
| Sem registro | 165 | Ver a seção 3. |

### Lado remoto (1.079 registros)

| Situação | Qtde | Significado |
|---|---:|---|
| Arquivo idêntico | 964 | Já coberto acima. |
| Arquivo de mesmo nome, conteúdo diferente | 66 | É o par remoto dos 54 + 13 acima. |
| Sem arquivo | 49 | O SQL só existe no histórico remoto. É preciso exportá-lo para o repositório. |

### Duplicidades locais

- 31 versões repetidas, somando 115 arquivos.
- 79 arquivos têm versão só com data (`AAAAMMDD_*.sql`), da fase de exportação do Figma Make. Várias migrations compartilham o mesmo dia, e o CLI exige versão única.
- 2 arquivos têm extensão `.sql.tsx`: `20260820_service_types_and_technician`, `20260821_permission_enforcement`. O CLI os ignora.

## 3. Os 165 arquivos sem registro, classificados pelo schema real

Cada arquivo teve os objetos que cria extraídos (tabelas, colunas, funções, políticas, triggers, cron) e procurados no banco.

| Classe | Qtde | Ação |
|---|---:|---|
| Todos os objetos presentes (aplicada fora do histórico) | 109 | **Não reaplicar.** Comparar as definições; depois, registrar com `migration repair --status applied` ou absorver no baseline. |
| Só dados ou grants (nada verificável pelo catálogo) | 24 | Verificar o efeito manualmente (linhas e ACL) antes de registrar. |
| Objetos ausentes porque migrations posteriores os removeram (superada) | 16 | Arquivar. Não aplicar. Exemplos: tabelas `uniq_*` removidas por `20261112023500_purge_uniq_legacy_database.sql`; políticas de `service_orders` da fase Figma, substituídas por `service_orders_tenant_*`. |
| Divergente: revisar uma a uma | 16 | Lista abaixo. |

Observação: `20261106115000` aparece como falso negativo, porque o schema `internal_api` existe.

**As 16 que precisam de revisão individual:**

| Arquivo | Evidência | Leitura provável |
|---|---|---|
| `20261128094500_active_employee_operational_chat.sql` | `private.operational_employee_active` ausente | **Nunca aplicada.** Foi substituída por `20261130124331_internal_chat_require_active_employee_role`. Reaplicá-la sobrescreveria funções mais novas. Arquivar. |
| `20261016120000_work_items_module.sql` | 31/32 presentes | O item ausente é o cron `work-items-reminders-5min`, renomeado para `-1min` por `20261016185000`. É superada, não divergente. |
| `20260909_uniq_call_runtime`, `20260909_uniq_webhook_capture`, `20260910_employee_uniq_subscriber_mapping`, `20260910_uniq_call_queue_legs`, `20260911_uniq_calls_linked_subscriber_scope` | Objetos `uniq_*` ausentes | Removidos pela limpeza do legado Uniq; a remoção dinâmica não foi detectada pela heurística. Arquivar depois de confirmar. |
| `20260818_os_module`, `20260821_media_authenticated_policy`, `20260831_fix_service_orders_save_rls`, `20260831_order_table_column_permissions`, `20260831_service_prices_and_part_custody`, `20260901_order_history_toolbar_and_permissions`, `20260906_fix_service_orders_insert_returning_rls`, `20260908_multi_tenant_order_parts_scope`, `20260908_service_order_photos_loose_parts` | Objetos parcialmente ausentes | Fase Figma e início do multiempresa. Políticas e colunas foram renomeadas depois. Comparar com o schema atual; a expectativa é arquivar todas. |

## 4. O que NÃO fazer

- **Não rodar `supabase db push` com a pasta atual.** O CLI tentaria aplicar os 165 arquivos sem registro, mais os 566 com versão diferente. Isso inclui migrations superadas (que recriariam objetos removidos) e a `20261128094500`, que quebraria o chat interno.
- Não reaplicar nada da classe "aplicada fora do histórico".
- Não apagar arquivos: arquivar em `supabase/migrations-archive/`, com o histórico do git preservado.
- Não editar migrations já aplicadas. Correção é sempre uma migration nova.

## 5. Opções

### A — Alinhamento mínimo

1. `git mv` dos 566 arquivos para a versão remota correspondente (a coluna `registro_remoto` do manifesto dá o nome).
2. Exportar os 49 registros sem arquivo, cada um para `supabase/migrations/<versão>_<nome>.sql`, com o SQL do histórico.
3. Para os 54 + 13 editados depois de aplicados: substituir o conteúdo do arquivo pelo SQL executado. A edição local vira uma migration nova, se ainda fizer sentido.
4. Arquivar as 16 superadas e as 16 divergentes, depois da revisão.
5. Para as 109 aplicadas fora do histórico e as 24 de dados ou grants (depois de verificadas): `supabase migration repair --status applied <versão>`. **Isto é escrita remota e exige autorização.**
6. Resolver as versões duplicadas e as só com data: renomear com versão única de 14 dígitos, mantendo a ordem.

Prós: preserva o histórico arquivo a arquivo. Contras: cerca de 800 renomeações e 133 registros por repair, com risco operacional alto e revisão difícil.

### B — Baseline do schema real (recomendada)

1. Extrair o schema de produção (somente leitura) para `supabase/migrations/<versão>_production_baseline.sql`. Na execução foi usado um extrator próprio de catálogo (`scripts/supabase-baseline/`), e não o `db dump`, para controlar a ordem, os objetos da plataforma e as permissões.
2. Mover todas as migrations atuais para `supabase/migrations-archive/`, sem apagar nada, e manter o manifesto como índice.
3. No banco: copiar o histórico para `schema_migrations_pre_baseline`, retirar os registros antigos de `schema_migrations` e registrar só a versão do baseline. **Exige autorização.**

   > **Correção (18/12/2026):** a versão anterior deste plano dizia que o histórico antigo podia ficar intacto em `schema_migrations`. Isso está errado. O `db push` recusa rodar quando o banco tem versões sem arquivo local, e a documentação do CLI manda marcá-las como `reverted`, o que apaga os registros. Por isso a adoção guarda uma cópia integral antes de limpar o histórico, e o rollback devolve exatamente o que havia (testado: md5 igual).
4. Daqui em diante, toda migration nasce com versão de 14 dígitos, criada por `supabase migration new`, e é aplicada **pelo CLI**. O `apply_migration` do MCP não deve ser usado, porque gera outra versão.
5. Validar o baseline num banco local descartável (Docker ou PGlite) e comparar o catálogo com produção (mesmas consultas da seção 1).

Prós: uma operação remota (um repair), pasta limpa e um `db push` volta a ser seguro. Contras: o detalhe histórico passa a ficar no arquivo morto e no manifesto.

### Pré-requisitos comuns

- Backup lógico de `supabase_migrations.schema_migrations` antes de qualquer repair.
- As migrations dos ramos `fix/supabase-anon-unneeded-grants`, `feat/public-os-tracking-token` e `feat/public-quote-abuse-protection` (versões `20261218190000`, `191000` e `192000`) já seguem o padrão novo. Devem ser aplicadas pelo CLI **depois** da reconciliação, ou incorporadas antes do baseline.

## 6. Próximos passos

1. O responsável escolhe A ou B.
2. Revisar as 16 divergentes (seção 3) e as 24 de dados ou grants.
3. Abrir um ramo próprio para executar a opção escolhida na pasta (renomeações, export, arquivamento).
4. Com autorização: backup do histórico, depois o repair.
5. Atualizar a nota "Migrations e publicação de banco" no cofre.
