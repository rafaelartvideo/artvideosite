# Uni: arquitetura de operação do Union World

Direção definida pelo responsável em 28/12/2026: o Uni é a interface inteligente de operação de todo o ecossistema (texto e voz, no CRM, no aplicativo e, depois, em outros canais), e não apenas um assistente de consulta. Melhorias do personagem 3D ficam para outra etapa.

Status em 28/12/2026: o que está marcado **Implementado** existe na branch `feat/uni-agent-catalog`. O banco e as funções `union-ai-text` e `union-ai-expense` estão publicados; a tela do Uni ainda não está no CRM publicado (PR não mesclado). O que está marcado **Planejado** é só desenho.

## Um único backend (Implementado)

Toda IA conversa com a Edge Function `union-ai-text`, sempre com a sessão do próprio usuário. Nenhum cliente (web, aplicativo) chama o provedor nem escolhe o modelo, e não existe backend de IA separado para o aplicativo.

| Responsabilidade | Onde |
|---|---|
| Entrada, sessão e vínculo com a empresa | `union-ai-text/index.ts` |
| Licença, permissões, contexto, histórico | `uni-chat.ts`, `uni-storage.ts` |
| Provedor de IA (única fronteira) | `uni-provider.ts` |
| Modelo por finalidade | `uni-models.ts` e tabela `uni_model_prices` |
| Catálogo de ferramentas | `uni-tools.ts` |
| Operações que alteram dados | `uni-expense.ts`, `uni-actions.ts` e RPC no banco |
| Consumo | `uni_agent_reserve`, `uni_agent_finalize`, `uni_agent_usage_summary` |
| Auditoria | `uni_audit` (e a auditoria universal das tabelas de negócio) |

A leitura de documentos financeiros continua na função `union-ai-expense`, com módulo, permissão e consumo próprios (`document_ai`, `union_ai_usage`). Unificar o consumo das duas é Planejado.

## Ferramentas: leitura e proposta (Implementado)

Cada ferramenta declara nome, contrato de parâmetros, permissão exigida e efeito:

- **leitura**: consulta pelo cliente do próprio usuário (RLS), filtrando a empresa de novo;
- **proposta**: valida no servidor e grava uma pendência em `uni_actions`. O modelo não tem ferramenta que execute operação.

Não há SQL gerado pela IA, ferramenta genérica de escrita nem uso de `service_role` para gravar dado de negócio.

### Fluxo de uma operação

1. O modelo repassa à ferramenta só o que o usuário informou.
2. O servidor valida (valor, datas) e resolve categoria, conta e forma de pagamento nos cadastros reais da empresa. Na dúvida, devolve as opções e nada é preparado.
3. A proposta é criada com prévia legível, validade curta e vínculo (`fingerprint`) com empresa, usuário, tipo e dados exatos. O banco não permite alterar a proposta: corrigir cria outra e cancela a anterior.
4. O usuário confirma no cartão. Um "sim" em texto ou voz não grava.
5. Uma RPC `security definer`, executada como o próprio usuário, confere licença, permissão, validade, vínculo e duplicidade, e chama as rotinas de domínio existentes na mesma transação.
6. O resultado devolve o identificador e o link do registro, e a auditoria é gravada.

### Para criar uma nova ferramenta de operação

Reutilizar a rotina de domínio que a tela já usa; criar a regra pura testável; registrar a ferramenta como proposta com a permissão da tela; criar a RPC de confirmação no mesmo padrão (trava da linha, vínculo, validade, repetição idempotente); acrescentar o tipo à restrição de `uni_actions`; escrever o fixture SQL e o teste de Node. Não criar permissão nem concedê-la automaticamente.

## Primeira operação: despesa no Financeiro (Implementado)

- Ferramenta `preparar_despesa`, visível só para quem tem `finance.payables.create`. Despesa paga exige também `finance.settlements.create`.
- Execução por `uni_confirm_expense`, que chama `save_financial_entry` e, se paga, `register_financial_settlement`. Se qualquer parte falhar, nada é gravado.
- Origem (migration `20261229000000`, não aplicada): `origin_type` continua `manual`, que é a natureza contábil; o canal fica em `financial_entries.source_details` (`created_via`, `channel`, `uni_action_id`). A tela mostra "Uni" e a busca por "pelo Uni" filtra esses lançamentos. Lançamentos anteriores não são alterados.
- Obrigatórios: descrição, valor, categoria, paga ou em aberto; se paga, forma e conta (usa a conta padrão da forma quando existe); se em aberto, vencimento.
- Duplicidade: mesma data e valor com a mesma descrição ou categoria pede uma segunda confirmação explícita. Confirmar duas vezes a mesma proposta devolve o mesmo lançamento.
- Comprovante: anexado ao lançamento pelo cartão, pelo mesmo caminho do Financeiro. Uma foto enviada na conversa pode ajudar o modelo a ler os dados, mas não é anexada sozinha.
- Limites: uma despesa por vez, uma parcela, um rateio. Parcelamento, recorrência, centro de custo e contas a receber são Planejados.

## Confirmação por voz (Planejado, não implementado)

Nesta versão o botão é obrigatório. A confirmação por voz só entra depois, como segundo caminho até a **mesma** RPC, sem dar ao modelo poder de executar.

Já existe e será reaproveitado: proposta imutável com `fingerprint` (empresa, usuário, tipo e dados exatos), validade de 10 minutos, uma pendência por vez, repetição idempotente, aviso de duplicidade e canal registrado.

Regras para quando for implementado:

- **Sessão:** só com o usuário autenticado no próprio aparelho (`auth.uid()`). Nunca por WhatsApp, PABX ou outro canal sem sessão. A sessão identifica a conta, não a voz de quem fala.
- **Operação exata:** o servidor lê a prévia e emite um desafio curto, de uso único, preso ao `action_id` e ao `fingerprint`, válido por cerca de 60 segundos. Uma prévia nova invalida o desafio.
- **Frase específica:** o usuário repete uma frase com o valor (ex.: "confirmar cento e cinquenta reais"). "Sim" ou "pode" não servem.
- **Comparação no servidor:** transcrição numa ação própria, fora da conversa, comparada por código. O modelo não interpreta a confirmação.
- **Comandos acidentais:** escuta aberta por gesto do usuário, com a leitura em voz alta parada antes. Fala ambiente, áudio longo ou frase parcial não confirmam.
- **Duplicidade:** possível duplicidade continua exigindo o botão.
- **Limites:** ativação por empresa e por usuário, teto de valor configurável, e volta ao botão após uma falha.
- **Auditoria:** registrar o método (`voice` ou `button`) e a transcrição usada. Exige migration nova e não destrutiva.

## Ferramentas por empresa (Planejado, não implementado)

Nas configurações do Uni, cada ferramenta operacional poderá ser ligada ou desligada por empresa. Isso **restringe**, nunca concede:

`ferramenta disponível = existe no catálogo E está ligada para a empresa E o usuário tem a permissão`

- A verificação fica no servidor, em três pontos: ao montar a lista de ferramentas, ao executar a chamada e na RPC de confirmação (desligar bloqueia também propostas pendentes).
- Ferramenta de operação nova nasce desligada; a empresa liga quando quiser.
- Cada mudança é auditada. Quem pode alterar a configuração ainda será definido; nenhuma permissão é criada ou concedida automaticamente.

## API para os canais

`POST /functions/v1/union-ai-text` com o token do usuário. Todas as chamadas levam `organization_id`.

| Ação | Envio | Resposta |
|---|---|---|
| `uni_chat` | `message`, `persist`, `thread_id`, `request_id`, `channel`, `images` (opcional) | `text`, `actions[]` (`id`, `kind`, `summary`, `payload.preview`, `fingerprint`, `expires_at`), `thread_id` |
| `uni_action_confirm` | `action_id`, `fingerprint`, `allow_duplicate` | `status`, `message`, `entry_id`, `link`, `duplicate` |
| `uni_action_cancel` | `action_id` | `status` |
| `uni_transcribe` | `audio` (base64), `mime`, `channel` | `text` |
| `uni_choose` | `field`, `value`, `label`, `draft`, `request_id`, `thread_id` | `text`, `actions[]`, `prompt` |
| `uni_status` | — | `company.name`, `user.first_name`, `tools[]` (`name`, `effect`), limites contratados |

`uni_chat` e `uni_choose` podem devolver `prompt` (`field`, `title`, `type`, `options[]`, `draft`): uma pergunta com respostas prontas. Os campos aceitos são `categoria`, `pago`, `forma_pagamento`, `conta` e `vencimento`. `uni_history` devolve todos os cartões da conversa com o estado real (`pending`, `expired`, `cancelled`, `executed`, `failed`).

`channel` aceita `crm_web` (padrão) e `mobile`. Os canais `whatsapp` e `pbx` existem no banco, mas só o servidor poderá usá-los.

### Aplicativo Flutter (Planejado)

Reutiliza a tabela acima: grava o áudio, chama `uni_transcribe`, mostra o texto, envia `uni_chat`, desenha `payload.preview` e confirma com `uni_action_confirm`. A leitura em voz alta usa o sintetizador do aparelho. Nenhuma chave de IA vai para o aplicativo. Para comando direto ("abrir o app e falar"), falta a tela e o atalho no aplicativo; o servidor não muda.

## Modelos por finalidade

`uni_model_prices` define o modelo e o preço por faixa (`standard`, `advanced`, `transcribe`). `uni-models.ts` liga cada finalidade (transcrição, comandos, consultas, imagens, raciocínio avançado, busca semântica, leitura de documentos, voz em tempo real) à faixa ou ao identificador. A ação `uni_platform_models`, na aba "Base global", confere os identificadores na lista de modelos da conta, sem gerar consumo. Estar listado não prova capacidade: cada finalidade precisa de uma chamada real antes de ser oferecida. **Voz em tempo real não tem modelo configurado.**

## Consumo (Implementado)

Por empresa (orçamento mensal), usuário (limites diário e por minuto), canal, ferramenta e modelo (`by_model`, na migration `20261229000000`). O custo é por pergunta, não por ferramenta: o relatório por ferramenta mostra usos e usuários.

## Canais e automações futuras (Planejado, nada implementado)

Regra comum: um canal só **opera** quando souber, com segurança, qual usuário do CRM está falando. A confirmação depende de `auth.uid()`; um canal sem sessão precisa de um fluxo de vínculo verificado antes de executar qualquer operação, e nunca de `service_role` agindo em nome de alguém.

- **WhatsApp:** funcionário vincula o número no CRM (código de uso único); o webhook identifica o vínculo e encaminha a mensagem ao mesmo agente com canal `whatsapp`; a confirmação abre o CRM ou o aplicativo. Mensagem de cliente nunca aciona ferramenta de operação.
- **PABX:** consulta por ramal autenticado, sem operação por voz na primeira fase. Áudio usa a finalidade de transcrição ou de voz em tempo real, depois de escolhida e testada.
- **Análise de gravações:** fila assíncrona sobre as gravações já existentes, com base legal e aviso de gravação definidos antes, retenção curta e consumo por empresa. A saída é resumo e marcações para revisão humana.
- **Identificação de reclamações:** classificação com evidência (trecho e horário) e confiança; abre pendência, não altera cadastro.
- **Atendimento automático:** agente separado, sem ferramentas internas, com conteúdo aprovado e passagem para uma pessoa.
- **Automações:** regras declaradas pela empresa que geram **propostas** (nunca execução direta), com o mesmo ciclo de confirmação.
- **Alertas proativos:** tarefas agendadas com consultas fixas (não geradas pela IA), respeitando a permissão do destinatário, com limite de consumo próprio.

## Piloto

Restrito ao usuário Rafael na Artvideo, por concessão individual de `uni.*`. A migration `20261228200000_uni_manual_access.sql` (aplicada) impede a concessão automática a cargos Gestor. As permissões financeiras existentes não são alteradas por esta arquitetura.
