# Validação do WhatsApp do cliente por código

Etapa opcional depois da verificação de existência do número. **Verificado** = o número tem WhatsApp.
**Validado** = o cliente informou o código recebido. A validação pertence ao cliente e ao número, nunca à OS.

## Configuração
Ordens de serviço → Configurações → "Validação do WhatsApp do cliente"
(`organization_company_settings.customer_whatsapp_validation_enabled`, desativada por padrão).
Exige o módulo WhatsApp habilitado; o envio exige o canal de serviço conectado.

## Fluxo
1. `customer-whatsapp-validation` (Edge Function, JWT obrigatório) gera o código, grava só o HMAC e envia
   pela mesma infraestrutura das notificações da fila (`_shared/system-notification.ts`).
2. A conferência é atômica no banco (`wa_validation_verify_v1`).
3. Cliente ainda não salvo: a conferência devolve uma comprovação de uso único (30 min), consumida por
   `consume_customer_whatsapp_validation_v1` logo após o salvamento.
4. Trocar o número do cliente invalida a validação anterior (gatilho em `customers.whatsapp`).

O envio não cria atendimento, conversa, mensagem nem protocolo. O identificador da mensagem é reservado
antes do envio, então o webhook ignora o eco `fromMe`.

## Confirmação "Número não validado"
Nunca obrigatória. Aparece quando a empresa tem a validação ativa e o número atual não está validado:

- ao **criar cliente**: Clientes, cadastro rápido (OS, Pedidos Avulsos, Pré-OS, Fiscal e itens de trabalho),
  Cadastros (vínculo Cliente) e cadastro rápido de Vendas;
- ao **criar OS**: abertura, retorno e reabertura (inclusive pelo aviso de garantia).

Não aparece com a validação desativada, empresa sem WhatsApp, número validado ou sabidamente sem WhatsApp.
Desconectado, o modal avisa que o envio está indisponível e permite continuar. "Não, validar" volta ao campo
sem enviar código. Na edição e nas telas de
leitura, "Enviar código" já aparece sem precisar clicar em "Verificar". Quem confirma o cadastro sem validar durante a abertura da OS não é perguntado de novo
naquela OS; a dispensa fica só na memória do formulário, presa ao cliente e ao número.

Peças: `useUnvalidatedWhatsAppGate` e `UnvalidatedWhatsAppPrompt` (`src/features/customers`).

## Onde a situação aparece
O campo de WhatsApp (cadastro, edição e leitura) mostra "Validado". As telas que só exibem o número usam
`WhatsAppValidatedMark`: listas de clientes, parceiros e segmentos; Cadastros; detalhes, conclusão,
assinatura, saída e busca de cliente da OS; Pedidos de clientes; orçamentos do site; Agenda; PDV; Vendas;
itens de trabalho; painéis do PABX e do WhatsApp. A consulta é feita em lote por
`customer_whatsapp_validated_numbers_v1`, que só responde sobre os números que a tela já mostra.

Não aparece na edição de OS pelo celular (link com token, sem usuário) nem no portal do cliente.

## Limites
Código de 4 dígitos, 5 minutos, 5 tentativas por código, reenvio após 60 s; por número 5 envios/h e
10/24 h e 10 erros/h e 20/24 h; por usuário 20 envios/h e 30 erros/h; por empresa 100 envios/h.

Segredo do HMAC: `WHATSAPP_VALIDATION_SECRET`, quando configurado; senão a chave de serviço da função.

## Limitações
- Contatos adicionais de um cadastro não têm validação.
- A resposta do cliente à notificação segue o fluxo normal de mensagens recebidas.

## Testes
`npm run test:crm-customers` e, no CI, `scripts/customers/test_whatsapp_validation_pg.sh`.



### Justificativa ao continuar sem validar

O modal compartilhado exige motivo com 50 a 2000 caracteres (espaços repetidos não contam). A reserva é registrada pelo backend antes do salvamento, vinculada à empresa, usuário, telefone e finalidade; a associação ocorre na transação de criação do cliente/OS. O ícone de exclamação no WhatsApp do cadastro e da OS abre a justificativa. Validar o número oculta o alerta; trocar o número invalida a justificativa anterior, preservando a auditoria. A disposição já concedida no cadastro rápido continua valendo dentro da mesma abertura da OS.
