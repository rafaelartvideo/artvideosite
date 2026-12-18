# Edge Functions de diagnóstico e legado: verificação antes de remover (18/12/2026)

Status: **verificado, remoção não executada**. Nenhuma função foi excluída nem republicada. A remoção depende de autorização do responsável.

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

## Recomendação

1. Remover `invokeEmployeeCommand` (código morto) num ramo de CRM, antes ou junto da remoção.
2. Com autorização, excluir as quatro funções (`supabase functions delete <nome>`). O risco é baixo: sem tráfego, sem dependências e com respostas já desativadas.
3. Remover a pasta local `supabase/functions/server` no mesmo ramo, para que um deploy completo não recrie a função.
4. Manter `artvideo-store-payment-lab`.

Reverter é simples: as quatro são stubs de poucas linhas e podem ser republicadas a partir deste documento ou do histórico do git.
