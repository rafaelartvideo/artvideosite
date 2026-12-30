# Uni: arquitetura de operação do Union World

Direção definida pelo responsável em 28/12/2026: o Uni é a interface inteligente de operação de todo o ecossistema (texto e voz, no CRM, no aplicativo e, depois, em outros canais), e não apenas um assistente de consulta. Melhorias do personagem 3D ficam para outra etapa.

Status em 28/12/2026: o que está marcado **Implementado** existe na branch `feat/uni-agent-catalog`. Em produção estão o banco e as funções `union-ai-text` (v31) e `union-ai-expense` (v18) da primeira fase; licenciamento, leitura com voz de IA, conversa por voz e origem "Uni" (migrations `20261229000000` e `20261229010000` e a versão nova da função) **não foram aplicados nem publicados**. A tela do Uni ainda não está no CRM publicado (PR não mesclado). O que está marcado **Planejado** é só desenho.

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

## Três modos de uso (Implementado na branch)

| Modo | O que faz | Recurso contratável | Consumo |
|---|---|---|---|
| Texto | pergunta e resposta em fluxo | `chat_text` | tokens |
| Ditado | grava, transcreve e deixa o texto para revisar | `dictation` | minutos de áudio |
| Conversa por voz | chamada contínua em tempo real, com interrupção | `realtime_voice` (desligado por padrão) | tokens de áudio e texto, minutos |

A leitura em voz alta é à parte (`read_aloud`, desligada por padrão): `gpt-audio-1.5` devolve MP3 de até 1.800 caracteres; a voz do aparelho continua disponível sem custo.

## Conversa por voz em tempo real (Implementado na branch, não publicado)

```
navegador ──(oferta SDP)──► union-ai-text: uni_voice_start ── uni_voice_reserve ── POST /v1/realtime/calls
navegador ◄──── áudio WebRTC direto com o provedor ────► OpenAI ◄── canal de supervisão (sideband)
navegador ──(presença a cada 10 s)──► uni_voice_heartbeat ──► novo trecho de supervisão quando preciso
pg_cron (20 s) ──► union-ai-voice-watchdog ──► desliga chamadas órfãs
```

### Por que havia o limite de 140 segundos

1. Um único supervisor, numa tarefa de segundo plano da Edge Function, que tem tempo máximo de execução (150 s no plano gratuito, 400 s nos pagos, por instância; CPU de 2 s; 150 s de requisição ociosa).
2. As ferramentas consultam o CRM com o acesso do próprio funcionário (RLS), e esse acesso expira em cerca de 1 hora.

### Como ficou: supervisão em trechos

- Cada trecho é uma execução curta (120 s por padrão; `UNI_VOICE_SEGMENT_SECONDS`, 45 a 390). Perto do fim, o sinal de presença abre o trecho seguinte, com acesso renovado. O áudio não passa pelo supervisor, então a troca não interrompe a fala.
- O banco é a única fonte de verdade: `uni_voice_sessions` (canal, prazo, consumo) e `uni_voice_events` (cada fala, consulta e consumo entra uma vez só, mesmo que dois trechos recebam o mesmo evento).
- Duração configurável pela Union até 3.600 s. O provedor encerra qualquer sessão aos 60 minutos; o CRM encerra aos 59.

**Ainda não comprovado:** a documentação da OpenAI mostra o canal de supervisão aberto na criação da chamada, mas não diz se um **segundo** canal pode ser aberto numa chamada em andamento. Só uma chamada real com pelo menos duas renovações confirma (conferir `ultima_chamada` em `91_verify_voice.sql`). Se não puder, a chamada é encerrada depois de três tentativas (nunca segue sem supervisão) e será preciso o serviço permanente descrito abaixo.

### Controle da sessão (não depende do navegador)

| Risco | Controle |
|---|---|
| Navegador fechado, travado ou sem rede | Sem presença por 45 s o trecho desliga; por 60 s a vigia desliga |
| Supervisor morre | O próximo sinal de presença abre outro; sem retomada em 40 s a vigia desliga |
| Tempo máximo e silêncio | Prazo gravado na sessão; o silêncio continua contando entre trechos |
| Orçamento | O consumo é somado a cada resposta e a reserva cresce em blocos de 5 minutos; sem saldo, desliga |
| Licença, módulo, vínculo ou permissão retirados | Conferidos no trecho (20 s) e a cada sinal de presença |
| Concorrência | Uma chamada por pessoa e o limite simultâneo da empresa, na mesma transação da reserva |
| Sessão abandonada | A vigia fecha a conta; o que ninguém observou é cobrado como estimativa "não confirmada" |
| Reinício ou publicação da função | O trecho solta o canal sem desligar; o seguinte retoma |
| Falha ao desligar no provedor | Fica registrada em `uni_audit` e é tentada de novo até passar do teto do provedor |

A vigia só é chamada quando há sessão aberta. A URL e um segredo gerado pela própria migration ficam em `private.uni_voice_worker`; não há chave nova para configurar. Ela depende de `pg_cron` e `pg_net` (ambos instalados).

### Histórico da conversa

- O áudio bruto nunca é guardado.
- "Salvar conversas por voz no histórico" guarda o que o Uni falou e os cartões consultados.
- "Incluir a minha fala" (recurso `voice_transcript`, desligado por padrão e opcional para a pessoa) transcreve em paralelo, sem passar pelo campo de mensagem. Se o provedor recusar a transcrição, a chamada segue sem ela.
- A voz continua a conversa escrita aberta (o servidor confere a posse e envia o trecho recente), e o texto continua a conversa falada. A retenção é a das demais conversas.

### Troca de empresa

O CRM avisa o servidor (`uni_context_release`): as chamadas da empresa deixada são desligadas e as prévias pendentes são canceladas no banco. Não há corte automático por abrir o Uni em outra empresa, para não derrubar a chamada de quem usa dois aparelhos.

### Limites do desenho

- O canal de dados do navegador pode enviar `session.update` e mudar instruções da própria sessão. Ferramentas, permissões, consumo e orçamento continuam no servidor.
- Se a renovação falhar e depois recuperar, o intervalo sem canal é estimado pelo tempo, não medido.

### Precisa de um serviço permanente?

**Não, se a reabertura do canal funcionar no teste real.** Só se ela falhar: aí um serviço `union-ai-realtime-supervisor` manteria um canal por chamada do início ao fim, usando as mesmas RPCs (`uni_voice_claim`, `uni_voice_pulse`, `uni_voice_record`, `uni_voice_finish`). A vigia continuaria como rede de segurança.

#### Avaliação da VPS do PABX (nada instalado)

VPS HostGator Ubuntu 22.04, 2 vCPU, 4 GB, 100 GB, usada pelo Asterisk. A carga real **não foi medida** (sem acesso).

| Recurso | Estimativa para o supervisor |
|---|---|
| Memória | 60 a 80 MB de base, mais ~1 MB por chamada |
| CPU | abaixo de 1% de um núcleo por chamada (não processa áudio) |
| Rede | poucos KB/s por chamada (só eventos) |
| Disco | desprezível (logs com rotação) |

Isolamento necessário: usuário próprio sem privilégios, unidade systemd com `MemoryMax=256M`, `CPUQuota=25%`, `ProtectSystem=strict`, `NoNewPrivileges`, apenas conexões de saída (nenhuma porta nova), chave da OpenAI de um projeto separado com limite rígido de gasto. Riscos: a chave ficaria num servidor exposto por SIP; um reinício do PABX derrubaria as chamadas; disputa de recursos durante ligações. Antes de usar: medir a carga em horário de pico. Alternativa sem tocar na telefonia: uma máquina pequena separada (custo mensal a cotar).

### Custo estimado (estimativa, não medida)

Preço oficial por 1 milhão de tokens, conferido em 28/12/2026: mini — áudio US$ 10 entrada, 0,30 em cache, 20 saída; 2.1 — áudio US$ 32, 0,40 e 64. O provedor conta 1 token a cada 100 ms de fala do usuário e 1 a cada 50 ms de fala do Uni.

| Duração (mini) | Voz | Transcrição da própria fala (US$ 0,0045/min falado) |
|---|---|---|
| 2 min | ~US$ 0,03 a 0,05 | < US$ 0,01 |
| 15 min | ~US$ 0,35 a 0,50 | ~US$ 0,03 |
| 30 min | ~US$ 0,70 a 1,00 | ~US$ 0,07 |
| 60 min | ~US$ 1,40 a 2,00 | ~US$ 0,14 |

No 2.1, cerca de 3 vezes mais. O contexto antigo é descartado em blocos (`truncation`, 8.000 tokens após as instruções), o que segura o custo das chamadas longas. A reserva é de US$ 0,06 por minuto (mini) e US$ 0,20 (2.1), em blocos de 5 minutos. Com o orçamento de US$ 5 do piloto, poucas horas de voz o consomem: os minutos do mês são o freio principal. Sem custo novo de infraestrutura fora das invocações de função (cerca de 360 sinais de presença por hora de chamada).

## Janela destacada (Implementado na branch)

"Destacar janela" abre `/admin/uni-janela` no mesmo CRM, com a mesma sessão. Conversa, rascunho e anexos passam em memória (`postMessage`, mesma origem); a URL leva só empresa, OS e modo. Com a janela aberta, o CRM mostra um aviso no lugar do chat, então não há duas conversas nem duas chamadas; uma chamada de voz em andamento é encerrada ao mudar de janela. A troca de empresa e o logout encerram a janela. Links do CRM abrem na janela principal.

## Licenciamento, permissões e consumo (Implementado na branch)

Disponível = **licença da empresa** (plano + exceções, definidos pela Union) **e** **restrições da própria empresa** (recursos, funcionários e limites menores) **e** **permissão do funcionário**. Tudo é conferido no servidor; a empresa nunca amplia o contratado e nenhuma permissão é concedida automaticamente. Recurso novo que gera custo nasce desligado, e os minutos de voz começam em zero. A tabela de preços tem histórico (`uni_model_price_history`), e cada registro de consumo guarda o preço usado.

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
| `uni_status` | — | `company.name`, `user.first_name`, `tools[]` (`name`, `effect`), `features` (o que este usuário pode usar), limites contratados |
| `uni_speak` | `text` | `audio` (base64), `mime` |
| `uni_voice_start` | `sdp` (oferta WebRTC), `full`, `save_history`, `order_id`, `technician_context`, `records[]`, `records_order_id` | `sdp`, `session_id`, `thread_id`, `max_seconds`, `idle_seconds` |
| `uni_voice_stop` | `session_id` | `success` |
| `uni_records` | `order_id` | registros da OS que podem ser anexados |
| `uni_threads`, `uni_history`, `uni_rename`, `uni_delete`, `uni_history_purge` | `thread_id` quando se aplica | conversas, turnos e cartões |
| `uni_preferences_get`, `uni_preferences_save` | preferências pessoais | preferências |
| `uni_usage`, `uni_company_rules_get`, `uni_company_rules_save` | exige a permissão administrativa | consumo e restrições da empresa |
| `uni_platform_*` | só a administração da Union | empresas, planos, modelos e base global |

`uni_chat` e `uni_choose` podem devolver `prompt` (`field`, `title`, `type`, `options[]`, `draft`): uma pergunta com respostas prontas. Os campos aceitos são `categoria`, `pago`, `forma_pagamento`, `conta` e `vencimento`. `uni_history` devolve todos os cartões da conversa com o estado real (`pending`, `expired`, `cancelled`, `executed`, `failed`).

`channel` aceita `crm_web` (padrão) e `mobile`. Os canais `whatsapp` e `pbx` existem no banco, mas só o servidor poderá usá-los.

### Aplicativo Flutter (Planejado)

Reutiliza a tabela acima, sem backend próprio: texto (`uni_chat`, `uni_choose`, `uni_action_confirm`), ditado (`uni_transcribe`), leitura (`uni_speak` ou o sintetizador do aparelho) e conversa por voz (`uni_voice_start` com a oferta de um cliente WebRTC nativo, `uni_voice_stop` ao sair). Regras para o aplicativo: nenhuma chave de IA no aparelho; consumo, limite e permissão vêm do servidor; a confirmação é por botão; o microfone só abre por gesto do usuário e é liberado ao sair da tela ou ir para segundo plano; sem escuta em segundo plano. Os cartões chegam em `consulted[].card` (`title`, `columns`, `rows[]` com `cells`, `href`, `pick`) e `actions[]`. `channel:"mobile"` já é aceito. Nenhum APK novo sem autorização.

## Modelos por finalidade

`uni_model_prices` define o modelo e o preço por faixa (`standard`, `advanced`, `transcribe`, `speech`, `realtime`, `realtime_full`). `uni-models.ts` liga cada finalidade (transcrição, comandos, consultas, imagens, raciocínio avançado, busca semântica, leitura de documentos, voz em tempo real) à faixa ou ao identificador. A ação `uni_platform_models`, na aba "Base global", confere os identificadores na lista de modelos da conta, sem gerar consumo. Estar listado não prova capacidade: cada finalidade precisa de uma chamada real antes de ser oferecida. **Leitura e conversa por voz ainda não tiveram chamada real.**

## Consumo (Implementado)

Por empresa (orçamento mensal e minutos de voz), usuário (limites diário e por minuto), canal, ferramenta, modalidade e modelo, com histórico mensal. O CRM alerta aos 80% do orçamento; sem saldo, o servidor recusa. O custo é por pergunta, não por ferramenta: o relatório por ferramenta mostra usos e usuários.

## Canais e automações futuras (Planejado, nada implementado)

Nada daqui está implementado. Antes de qualquer item: base legal (LGPD), aviso ao titular, retenção definida, minimização do que vai ao provedor e forma de exclusão.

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
