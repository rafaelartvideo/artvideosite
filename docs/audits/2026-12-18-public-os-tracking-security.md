# Rastreio público de OS: revisão de segurança e compatibilidade (18/12/2026)

Status: **Implementado na branch `feat/public-os-tracking-token`, não publicado.**

Este documento revisa a troca da consulta pública de OS. Antes, bastava o número sequencial da OS para consultar (`track_service_order`). Agora a consulta exige um token privado ou o número da OS com os 4 últimos dígitos do telefone.

## O que muda

| Caminho | Antes | Depois |
|---|---|---|
| Link novo (`/#acompanhar-servico&os=<token>`) | não existia | `track_service_order_by_token_v1(uuid)`, chamada por `anon` |
| Comprovante antigo (só o número da OS) | `track_service_order(numero)` sem outra prova | Edge Function `service-order-tracking`: número + 4 últimos dígitos → token → mesma consulta por token |
| Função antiga `track_service_order(numero, token opcional)` | `anon` executa; com o token nulo, basta o número | continua executável na fase 1; revogação em `docs/audits/2026-12-18-track-service-order-revoke.candidate.sql` (fase 2) |

## Token

- **Entropia.** `service_orders.tracking_token` é `uuid` com default `gen_random_uuid()` (UUID v4, 122 bits aleatórios). Conferido em produção, somente leitura: nenhuma OS sem token, todos v4, nenhum duplicado, índice único `service_orders_tracking_token_key`. A migration não cria um segundo índice.
- **Armazenamento.** O token fica na própria linha da OS, protegido pela RLS de `service_orders`. A tabela não tem política para `anon`. O CRM só o lê pela consulta completa da OS, dentro da empresa.
- **Transporte.** O link usa fragmento (`#`). O token não vai para o servidor do site, para logs de hospedagem nem para o `Referer`. A Edge Function responde com `Cache-Control: no-store` e `Referrer-Policy: no-referrer`.
- **Enumeração.** Adivinhar um UUID v4 é inviável. A consulta por token devolve `null` tanto para token inexistente quanto para OS de outra empresa: só OS da Artvideo (`public.artvideo_organization_id()`) são visíveis.
- **Rotação.** Não há rotação automática. Para invalidar um link vazado, gere um novo valor para `tracking_token` daquela OS. O link anterior deixa de funcionar e os documentos novos usam o novo valor.

## Consulta legada (comprovantes antigos)

- **Prova exigida.** Número da OS + 4 últimos dígitos de `phone` ou `whatsapp` do cliente.
- **Limite por origem.** 5 falhas → bloqueio de 15 minutos. A chave é o SHA-256 do IP com o segredo do servidor; o IP nunca é gravado.
- **Limite por OS.** 10 falhas em 24 h → a consulta legada daquela OS fica bloqueada por 24 h, inclusive para quem acerta os dígitos. Isso barra tentativas distribuídas em muitos IPs: ficam no máximo 10 palpites por dia contra 10.000 combinações, ou 0,1% de acerto por dia e por OS.
- **Sem confirmação de existência.** OS inexistente, telefone errado e bloqueio geram a mesma resposta (404 com a mesma mensagem). OS inexistente não cria contador por OS, então não dá para usar a tabela de falhas para descobrir números.
- **Concorrência.** A linha da origem é travada (`for update`) durante a checagem. O contador por OS é um `upsert` atômico.
- **IP da origem.** É usado `cf-connecting-ip`, que a plataforma do Supabase define em toda requisição, e depois `x-real-ip`. O `x-forwarded-for` não é usado, porque o primeiro item vem do cliente e poderia ser trocado a cada tentativa.
- **Limpeza.** O cron `service-order-tracking-attempts-cleanup` roda diariamente e apaga contadores com mais de 2 ou 3 dias.
- **Efeito colateral aceito.** Quem errar de propósito 10 vezes bloqueia por 24 h a consulta legada daquela OS. O cliente continua podendo usar o link com token e o atendimento pelo WhatsApp.

## Dados expostos (minimização)

`private.service_order_public_tracking_v1` devolve:
- número e datas da OS
- situação atual: nome da situação da OS (ou do status, para fechada ou cancelada; "Em andamento" quando não há)
- `id` interno da OS: o site só o usa como reserva de exibição. Nenhuma função executável por `anon` aceita o id de OS, exceto `reopen_service_order_as_new_v1`, que hoje só lança erro
- títulos dos serviços e produtos (até 12 itens)
- tipo, marca e modelo do equipamento
- previsão e data de conclusão
- histórico de status, só as notas marcadas `visible_to_customer = true`, como na função antiga

**Não** devolve:
- nome, telefone, documento ou endereço do cliente
- valores
- número de série
- fotos
- observações internas
- dados de outras empresas

## Compatibilidade

| Origem do acesso | Como funciona depois da mudança |
|---|---|
| **Documentos antigos** (impressos, PDF, e-mail) | Contêm só o número da OS (conferido: nenhum dos 22 modelos de impressão nem as configurações de situação ou site geram link). O cliente digita o número e os 4 dígitos no site. |
| **Links de WhatsApp antigos** | O CRM nunca gerou link de OS. Mensagens com o número continuam valendo pelo caminho legado. |
| **QR codes antigos** | Nenhum modelo gerava QR de OS. Os QR do CRM (`/solicitacao#t=`, captura de fotos, checklist) são de outros fluxos e não mudam. |
| **Comprovantes** | Mesmo caso dos documentos antigos. |
| **Pedidos da loja** (`/acompanhar-pedido#c=`, `&pin=`) | Fluxo separado, sem mudança. O site não confunde código de pedido (64 hex) com token de OS (UUID). |
| **Site da ArtVideo** | Aceita o link com token, o UUID colado e o formulário número + 4 dígitos. |
| **Novos documentos do CRM** | Campos novos nos modelos: "Link de acompanhamento (site Artvideo)" e "QR Code de acompanhamento (site Artvideo)". Funcionam na impressão A4, no envio por e-mail, na assinatura (PDF congelado) e na pré-visualização. O QR é gerado no navegador, sem serviço externo, e só SVG validado entra no documento. Os campos só são preenchidos em OS da Artvideo; nas outras empresas ficam vazios. |
| **Novos links do CRM** | O menu Imprimir da OS tem "Copiar link de acompanhamento", visível só para OS da Artvideo aberta na própria empresa e para quem pode imprimir documentos. |

Os modelos existentes **não** passam a mostrar o link sozinhos: alguém precisa marcar o campo no editor de modelos.

## Ordem de publicação

1. Migration `20261218191000`: cria as funções novas e mantém a antiga.
2. Edge Function `service-order-tracking` com `--no-verify-jwt`.
3. Site e CRM (merge na `main`, deploy automático).
4. Depois do deploy e da expiração do cache do site, executar a revogação candidata (fase 2), com autorização.

Rollback de cada passo: no plano de publicação (`docs/audits/2026-12-18-publication-plan.md`).
