# Uni — agente da Union World

Estado em 28/12/2026. **Em produção:** as cinco migrations do Uni, as funções `union-ai-text` (v31) e `union-ai-expense` (v18) e o módulo habilitado só na Artvideo, com acesso individual do Rafael. **Só na branch:** a tela (o CRM publicado ainda não tem o Uni). A despesa por linguagem natural foi homologada pelo responsável em 28/12 (lançamento real com baixa via Pix). **Correções da homologação (só na branch, função e migration ainda não publicadas):** voz, layout da conversa, opções clicáveis, empresa no contexto, estados dos cartões e origem "Uni" no Financeiro. A voz corrigida ainda não foi testada com microfone em aparelho real. Arquitetura em [uni-architecture.md](uni-architecture.md).

## O que o Uni faz

- Conversa real pela Edge Function `union-ai-text` (OpenAI Responses API, `store:false`), com resposta em fluxo, interrupção, histórico, busca, renomear e excluir. Sem chave no servidor, responde com erro; não existe resposta de demonstração.
- Acesso pelo botão no cabeçalho do CRM (janela sobre a tela atual), pela página Ferramentas > Uni, pelos detalhes da OS e pelo Painel do Técnico. Envia apenas qual tela e registro estão abertos.
- Mascote 3D em WebGL com os estados disponível, pensando, analisando imagem, pesquisando, consultando o CRM, ouvindo, falando, erro e indisponível; reage a mouse e toque; recolhível; pausa fora da tela; respeita movimento reduzido; tem substituto sem WebGL.
- Até 3 imagens por pergunta (câmera, galeria ou fotos da OS), reduzidas a 1600 px sem EXIF, com consentimento explícito antes do primeiro envio. Vídeos não são analisados.
- Diagnóstico guiado por OS, base técnica com rascunho/aprovado/arquivado, memória de reparo concluído e pesquisa pública de manuais sob confirmação.
- Voz: grava com `getUserMedia` e `MediaRecorder` (até 60 s) e transcreve no servidor; o ditado nativo do navegador não é usado, porque podia ficar preso em "Ouvindo…" sem disparar evento. Há nível real do áudio, tempo, concluir, cancelar sem enviar, prazo em cada etapa e nova tentativa da transcrição. O texto entra no campo, sem envio automático. Leitura em voz alta com voz de IA (recurso contratável) ou pelo sintetizador do aparelho, com pausar, continuar, parar e velocidade. Conversa contínua por voz em tempo real (recurso contratável, desligado por padrão, **não testada com o provedor**): detalhes em [uni-architecture.md](uni-architecture.md).
- Tela: altura inteira, um cabeçalho, só a conversa rola, histórico lateral recolhível (sobreposto em telas estreitas), composição fixa e configurações em modal (preferências pessoais, ferramentas disponíveis e administração).
- Opções clicáveis para categoria, situação, forma, conta e vencimento. O servidor monta as opções com os identificadores reais e confere de novo a escolha (`uni_choose`), sem chamar o modelo.
- Empresa e primeiro nome do usuário vêm do banco, depois de conferido o vínculo; o navegador não os informa.

## Ferramentas do CRM

Leitura sempre pelo cliente do próprio funcionário (RLS), com a empresa filtrada de novo e a mesma permissão da tela correspondente: ordens de serviço (busca e detalhes), reparos anteriores, estoque, produtos, clientes (sem telefone, documento, e-mail ou endereço), financeiro (parcelas em aberto), logística e base técnica. Não há SQL livre. O PABX não tem ferramenta. No Painel do Técnico não há ferramentas de consulta geral.

Escrita: o modelo só **prepara** nota no histórico da OS, rascunho de memória técnica ou despesa no Financeiro. A gravação acontece quando o funcionário confirma no cartão, com nova verificação de permissão. O Uni não altera diagnóstico, solução nem status. Detalhes em [uni-architecture.md](uni-architecture.md).

## Union IA antiga (descontinuada)

O servidor já recusa as ações antigas; o CRM publicado mostra os botões antigos (Teste e Cti) até a publicação desta branch. Na branch, os botões "Gerar com IA" e "Melhorar texto" e a barra de consumo saíram do orçamento e da resolução da OS; diagnóstico e solução continuam pelos dropdowns. A administração passou para a página do Uni. A leitura de documentos financeiros virou o módulo `document_ai` (permissão `document_ai.use`). As ações antigas de `union-ai-text` respondem 410. Nenhuma tabela, histórico ou configuração foi apagada.

## Dados, privacidade e isolamento

- Tabelas `uni_*` com RLS e sem acesso para `anon` ou `authenticated`; só a Edge Function acessa, sempre filtrando empresa e usuário.
- E-mail, telefone e documento são mascarados antes do envio ao provedor. O nome do cliente vai ao provedor quando o funcionário tem acesso a cadastros. Fotos vão como foram tiradas: o consentimento pede que não mostrem documentos ou rostos.
- Retenção de conversas por empresa (7 a 730 dias, padrão 180), exclusão do próprio histórico, trilha em `uni_audit` e limpeza diária `uni_maintenance()` (agendada por `pg_cron` quando disponível).
- Mudança de permissão do funcionário esconde conversas do escopo anterior.
- Na voz, o áudio não é guardado. O texto da chamada em andamento fica em `uni_voice_events` e é apagado no encerramento; o que permanece segue a retenção das conversas. A fala da pessoa só é transcrita quando a empresa contrata e ela liga.
- `store:false` não impede os registros de monitoramento de abuso da OpenAI, guardados por até 30 dias. Por padrão, dados da API não treinam modelos.

## Licença, consumo e custos

A licença fica em `uni_agent_entitlements` (orçamento mensal em US$, limite diário e por minuto, modo avançado, pesquisa web). Só a administração Union altera. Preços e reserva ficam em `uni_model_prices`; o consumo gravado usa os tokens devolvidos pelo provedor (na transcrição, a duração do áudio; sem duração informada, o teto de 60 s).

| Uso | Modelo inicial | Entrada / saída por milhão de tokens | Reserva por chamada |
|---|---|---|---|
| Padrão | gpt-6.1-terra | US$ 1 / 5 | US$ 0,10 |
| Avançado | gpt-6.2-sol | US$ 2 / 10 | US$ 0,20 |
| Transcrição | gpt-transcribe | US$ 0,0045 por minuto de áudio | US$ 0,02 |
| Pesquisa web | — | US$ 0,01 por chamada + tokens | +US$ 0,40 |
| Busca semântica | text-embedding-3-small | US$ 0,02 (entrada) | dentro da reserva |

Modelos e preços conferidos na documentação oficial em 27/12/2026; conferir novamente em https://developers.openai.com/api/docs/pricing antes de ativar. Os IDs só são comprovados por uma chamada real com a chave. O limite do Uni não substitui um limite rígido de gasto no projeto da OpenAI, que afeta também a Union IA se a chave for a mesma. A reserva é proteção, não teto absoluto: uma pergunta que consulta o CRM faz até 4 rodadas no modelo e pode custar mais que o reservado. Falha com faturamento incerto fica reservada e, após 24 h, é contabilizada pelo valor reservado como não confirmada.

## Onde está o código

- Servidor: `supabase/functions/union-ai-text/uni-*.ts`. `uni-provider.ts` é a única fronteira com o provedor: trocar de provedor é escrever outro adaptador e atualizar `uni_model_prices`.
- Banco: `supabase/migrations/20261227230000_uni_agent_foundation.sql`, `20261227230100_uni_conversations_knowledge.sql`, as três de `20261228`, `20261229000000_uni_entry_origin.sql` e `20261229010000_uni_licensing_speech_voice.sql` (**as duas últimas não aplicadas**).
- Voz: `uni-voice.ts` (supervisão em trechos) e `supabase/functions/union-ai-voice-watchdog/` (chamadas órfãs).
- Tela: `src/features/union-ai/`.
- Testes: `npm run test:uni` (provedor e banco simulados) e `supabase/tests/uni-agent-fixture.sql` (PostgreSQL descartável, no check de PR).

## Ativação (depende de autorização; ordem banco → função → site)

Scripts em `supabase/scripts/uni/`. Nada disso roda sozinho: nenhum workflow aplica migration ou publica função.

1. `00_preflight.sql` (somente leitura).
2. Aplicar **somente** as duas migrations com `supabase db query --remote=<ref> --file …` e registrá-las com `supabase migration repair --status applied`. Não usar `supabase db push`: o histórico de produção diverge dos arquivos. A primeira desliga, só durante o próprio insert, o gatilho que daria as permissões `uni.*` aos cargos Gestor, e aborta se algum cargo as receber. Depois dela o gatilho volta ao normal: ativar qualquer módulo ou criar ou alterar um cargo Gestor na organização operadora, ou numa empresa com o Uni, passa a incluir `uni.*`.
3. Publicar `union-ai-text` e `union-ai-voice-watchdog` e testar o texto no CRM.
4. Mesclar o PR para publicar o site. Com o módulo inativo, nada do Uni aparece.
5. `10_enable_artvideo.sql`: ativa o catálogo, habilita só a Artvideo e cadastra os limites do piloto. **Não habilitar o módulo pela tela nem por `insert`/`update` direto**: o gatilho de ativação concederia aos cargos Gestor todas as permissões que faltam, inclusive financeiro e clientes. A tela de licença existe apenas na ficha de empresa parceira, então a Artvideo é configurada por este script.
6. `20_grant_pilot.sql`: concessão individual às pessoas do piloto (editar uma cópia; e-mails não são versionados).
7. `90_verify.sql` (somente leitura). Desligar: `80_pause.sql`.
8. Opcional e desligado por padrão: `UNI_SEMANTIC_SEARCH_ENABLED=true` e `UNI_PERSISTENT_INDEX_ENABLED=true`.

A função exige vínculo ativo com a empresa em todas as chamadas: a equipe da plataforma que não for membro da Artvideo pode ver o botão, mas recebe 403. Comandos exatos, homologação e limites: [uni-activation-runbook.md](uni-activation-runbook.md).

## Homologação pendente

- Conversa real, imagem, ferramentas, voz e cancelamento com a chave do provedor, conferindo o consumo com o painel do provedor.
- Uso autenticado no CRM: permissões por cargo, duas empresas, celular, câmera e microfone em aparelhos reais.
- Qualidade das respostas por marca e categoria, avaliada por técnicos.
- Base técnica ainda vazia: cadastrar documentação autorizada e validar reparos.
- Política de privacidade para o envio de dados e fotos ao provedor; preço comercial e créditos. Não há cobrança nem integração de pagamento.

## Limites conhecidos

- Busca semântica é varredura exata de vetores (sem `pgvector`/HNSW) e sem fragmentação de documentos longos.
- Interromper a resposta para a tela e as próximas rodadas; o que o provedor já processou é cobrado.
- Vídeos aparecem na lista de registros, mas não são analisados. O PABX fica fora desta entrega. Documentos aceitos: PDF e XML de nota, até 8 MB cada.
- A duração longa da voz depende de o provedor aceitar reabrir o canal de supervisão; ver a arquitetura.
