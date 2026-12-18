# Orçamentos públicos: proteção contra spam e abuso (18/12/2026)

Status: **Implementado na branch `feat/public-quote-abuse-protection`, não publicado.**

## Problema

Os formulários de orçamento do site ("Reparo" e "Serviço") chamavam direto do navegador, com a chave pública:
- `artvideo_next_quote_protocol_v1`
- `submit_public_quote_request`
- `submit_public_service_quote_v1`

Não havia limite de frequência, detecção de reenvio nem sinal de preenchimento humano. Um script podia criar milhares de orçamentos e clientes falsos no CRM.

## Solução (fase 1, aditiva)

O site passa a chamar a Edge Function `public-quote-intake`. Ela chama as mesmas RPCs com `service_role`, depois destas verificações:

| Camada | Regra | Resposta ao cliente |
|---|---|---|
| Campo-isca oculto | precisa vir vazio | 400, mensagem genérica |
| Tempo de preenchimento | mínimo de 4 s; formulário com mais de 24 h é recusado | 425 "envie novamente em alguns segundos" |
| Forma dos dados | só parâmetros conhecidos, textos limitados, protocolo `ORC-n` | 400 |
| Reserva de protocolo | 20 por hora por origem | 429 |
| Envio por origem | 10 por hora e 30 por dia | 429 |
| Envio por contato (WhatsApp ou telefone) | 3 por hora, de qualquer origem | 429 com orientação para aguardar o retorno |
| Reenvio idêntico concluído | até 10 min devolve o protocolo já criado, sem duplicar | 200 com o protocolo original |
| Envio idêntico simultâneo | só um segue (reserva atômica) | 409 "aguarde alguns segundos" |
| Envio recusado ou com erro | libera a reserva e devolve 1 da cota do contato | o cliente corrige e reenvia |

As chaves de origem, contato e conteúdo são SHA-256 com o segredo do servidor. Nada é guardado em texto claro. A tabela `private.public_quote_rate_limits` não tem acesso de `anon` nem de `authenticated`, e o cron `public-quote-rate-limits-cleanup` apaga diariamente os registros com mais de 2 dias.

### Reenvio e concorrência

- **Impressão digital do envio.**
  - Reparo: ação, contato, serviço, marca e mensagem normalizada.
  - Serviço: ação, contato, seleção (sem o segredo das fotos) e descrição.
  - Dois pedidos diferentes do mesmo cliente não são tratados como repetidos.
- **Reserva atômica.** `insert ... on conflict (bucket) do update ... where`: a reserva só é tomada quando não há outra pendente há menos de 2 min nem outra concluída há menos de 10 min. O índice único serializa as duas inserções simultâneas, e a segunda vê a reserva da primeira.
- **Liberação.** `public_quote_intake_release_v1` só age sobre uma reserva pendente, então a mesma falha não devolve cota duas vezes, e um envio concluído não é desfeito.
- **Função interrompida.** Se a função cair entre a reserva e o fim, a reserva expira em 2 min.

### Origem (IP)

Usa `cf-connecting-ip`, que a plataforma do Supabase define em toda requisição, e depois `x-real-ip`. O `x-forwarded-for` não é usado, porque o primeiro item vem do cliente e poderia ser trocado a cada envio para fugir do limite.

## Validação

- Testes Node (`public-intake-guard.test.mjs`, `upload-flows.test.mjs`): 18 de 18 passam. Cobrem campo-isca, tempo, contato, saneamento, IP, impressão digital e contratos da função.
- PGlite com a migration real:
  - 44 cenários passam (limites, janelas, duplicado, envio simultâneo intercalado, liberação, permissões, limpeza);
  - 6 cenários do `upsert` atômico isolado também passam.
- A serialização entre conexões reais é garantia do PostgreSQL (`on conflict`). Não houve teste com duas conexões, porque não havia Postgres local disponível.

## Riscos restantes

- **Fase 2 pendente.** Enquanto as RPCs antigas continuarem executáveis por `anon`, um script pode ignorar a Edge Function. A revogação está em `docs/audits/2026-12-18-public-quote-revoke.candidate.sql`. Aplicar só depois do deploy do site e da expiração do cache.
- **Sinais de navegador.** Campo-isca e tempo barram robôs simples, mas um script dedicado imita os dois. Os limites por origem e por contato são a barreira real.
- **Muitos IPs e muitos números.** Uma rede de IPs com números de telefone variados ainda passa até 10 envios por hora em cada IP. Se acontecer, o próximo passo é um desafio (captcha) no envio; está registrado como débito.
- **Rede compartilhada.** Uma empresa ou condomínio atrás do mesmo IP divide os 10 envios por hora. O limite é folgado para clientes reais.

## Ordem de publicação

1. Migration `20261218192000`.
2. Edge Function `public-quote-intake` com `--no-verify-jwt`.
3. Site (merge na `main`).
4. Fase 2: revogação, com autorização.

Rollback de cada passo: no plano de publicação.
