# Edge Functions de diagnóstico e legado: verificação antes de remover (18/12/2026)

Status: **remoção preparada na branch `chore/remove-diagnostic-edge-functions`; nada foi excluído em produção.** A exclusão das funções publicadas depende de autorização específica do responsável.

`artvideo-store-payment-lab` fica **fora** desta lista e deve ser preservada (decisão do responsável).

## Código publicado (lido com `get_edge_function`, somente leitura)

| Função | Versão | verify_jwt | O que faz hoje | Dependências |
|---|---:|---|---|---|
| `probe` | 37 | sim | `Deno.serve(() => 404 {"error":"Not found"})` | nenhuma |
| `logistics-geoapify-probe` | 5 | sim | responde 410, `Cache-Control: no-store` | nenhuma |
| `make-server-529bf66c` | 47 | sim | stub aposentado: GET `{status:"ok", retired:true}`, POST 410 `legacy_endpoint_retired` | só os tipos do edge-runtime |
| `server` | 47 | sim | igual a `make-server-529bf66c` | só os tipos do edge-runtime |

Nenhuma das quatro lê segredo, acessa banco ou importa módulo compartilhado.

Diferença local × publicado: a pasta `supabase/functions/server` do repositório difere um pouco da versão publicada. No GET local há `service:"server"`, e o texto do erro é outro. As outras três não têm pasta no repositório.

## Uso (logs `function_edge_logs`, janelas de 24 h)

- De 13/12 a 18/12: **zero invocações** das quatro funções.
- No mesmo período as outras funções tiveram tráfego normal (em 16/12: 14.629 eventos de 19 funções). Portanto, a ausência não é falha de coleta.

## Referências no código (`main`, `fca4a5232`)

- `probe`, `logistics-geoapify-probe` e `make-server-529bf66c`: nenhuma referência em `src/`, `services/`, `tools/` ou `supabase/`.
- `server`: uma única referência, `src/features/employees/infrastructure/employees.repository.ts:49`. É `invokeEmployeeCommand`, que **não tem chamador**: o último uso saiu em `fc25416f9` ("remove legacy user deletion screen"). Se fosse chamada hoje, receberia 410. Planos antigos em `docs/superpowers/plans/2026-09-14-*` citam `invoke("server")`, mas são só histórico.

## Reverificação (18/12/2026, branch `chore/remove-diagnostic-edge-functions`)

- **Código** (`origin/main` em `fca4a5232`): a única referência continua sendo `invokeEmployeeCommand`, sem chamador. Nenhum teste, script, serviço, ferramenta ou workflow cita as quatro funções. Só planos antigos em `docs/superpowers/` mencionam `supabase/functions/server`, e são histórico.
- **Pasta local `server`**: além do `index.ts`, tem `kv_store.tsx`, que nada importa. Ele acessa a tabela `public.kv_store_529bf66c`, que ainda existe no banco (RLS ativa). A tabela **não** é removida aqui: apagar tabela é operação destrutiva e fica registrada como débito.
- **Uso**: a consulta de logs de hoje não pôde ser repetida, porque o login do MCP do Supabase expirou durante a sessão. Vale a verificação de 13/12 a 18/12 (zero invocações). Antes de excluir, repetir `get_logs` (serviço `edge-function`) e confirmar zero chamadas.
- **Configuração**: `supabase/config.toml` não tem bloco para nenhuma das quatro.

## O que esta branch faz

1. Remove `invokeEmployeeCommand` de `src/features/employees/infrastructure/employees.repository.ts`.
2. Remove `supabase/functions/server/` (`index.ts` e `kv_store.tsx`), para que um deploy completo não a recrie.
3. Adiciona `scripts/quality/retired-edge-functions.test.mjs` (roda no `test:quality`). Ele falha se uma das quatro voltar a ter pasta ou chamada no código, ou se `artvideo-store-payment-lab` sumir.

Nenhuma função publicada é alterada pelo merge: o deploy da `main` só publica o site e o CRM.

## Exclusão em produção (só com autorização)

Depois do merge desta branch e de nova checagem de logs:

```bash
supabase functions delete probe
supabase functions delete logistics-geoapify-probe
supabase functions delete make-server-529bf66c
supabase functions delete server
```

Não excluir `artvideo-store-payment-lab`.

## Rollback

- **Código**: reverter o commit desta branch traz de volta `invokeEmployeeCommand` e a pasta `server`.
- **Funções**: republicar o stub correspondente. O código publicado era:
  - `probe` (`index.ts`):
    ```ts
    Deno.serve(() => new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } }));
    ```
  - `logistics-geoapify-probe` (`index.ts`):
    ```ts
    Deno.serve(()=>new Response(null,{status:410,headers:{'Cache-Control':'no-store'}}));
    ```
  - `server` e `make-server-529bf66c`: o `index.ts` removido por esta branch (recuperável no histórico do git), que responde GET `{status:"ok", retired:true}` e POST 410 `legacy_endpoint_retired`. A versão publicada de `make-server-529bf66c` difere só no texto: sem `service` no GET e com a mensagem "Este endpoint legado foi desativado."
  - As quatro estavam com `verify_jwt` ativo: republicar **sem** `--no-verify-jwt`.
- **Efeito de excluir sem rollback**: quem chamasse receberia 404 da plataforma em vez de 404 ou 410 do stub. Nenhum fluxo atual chama essas funções.

## Recomendação original

1. Remover `invokeEmployeeCommand` (código morto) num ramo de CRM, antes ou junto da remoção.
2. Com autorização, excluir as quatro funções (`supabase functions delete <nome>`). O risco é baixo: sem tráfego, sem dependências e com respostas já desativadas.
3. Remover a pasta local `supabase/functions/server` no mesmo ramo, para que um deploy completo não recrie a função.
4. Manter `artvideo-store-payment-lab`.

Reverter é simples: as quatro são stubs de poucas linhas e podem ser republicadas a partir deste documento ou do histórico do git.
