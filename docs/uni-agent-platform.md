# Uni — agente da Union World

Estado em 27/12/2026: **implementado na branch `feat/uni-agent-catalog`, ainda não publicado**. Nenhuma migration aplicada em produção, função não publicada, módulo desligado. A integração com o provedor de IA foi testada apenas com respostas simuladas.

## O que o Uni faz

- Conversa real pela Edge Function `union-ai-text` (OpenAI Responses API, `store:false`), com resposta em fluxo, interrupção, histórico, busca, renomear e excluir. Sem chave no servidor, responde com erro; não existe resposta de demonstração.
- Acesso pelo botão no cabeçalho do CRM (janela sobre a tela atual), pela página Ferramentas > Uni, pelos detalhes da OS e pelo Painel do Técnico. Envia apenas qual tela e registro estão abertos.
- Mascote 3D em WebGL com os estados disponível, pensando, analisando imagem, pesquisando, consultando o CRM, ouvindo, falando, erro e indisponível; reage a mouse e toque; recolhível; pausa fora da tela; respeita movimento reduzido; tem substituto sem WebGL.
- Até 3 imagens por pergunta (câmera, galeria ou fotos da OS), reduzidas a 1600 px sem EXIF, com consentimento explícito antes do primeiro envio. Vídeos não são analisados.
- Diagnóstico guiado por OS, base técnica com rascunho/aprovado/arquivado, memória de reparo concluído e pesquisa pública de manuais sob confirmação.
- Voz: ditado local quando o navegador suporta; caso contrário grava até 60 s e transcreve no servidor. Leitura em voz alta pelo sintetizador do navegador, com boca acompanhando as palavras. Não há conversa contínua por voz.

## Ferramentas do CRM

Leitura sempre pelo cliente do próprio funcionário (RLS), com a empresa filtrada de novo e a mesma permissão da tela correspondente: ordens de serviço (busca e detalhes), reparos anteriores, estoque, produtos, clientes (sem telefone, documento, e-mail ou endereço), financeiro (parcelas em aberto), logística e base técnica. Não há SQL livre. O PABX não tem ferramenta. No Painel do Técnico não há ferramentas de consulta geral.

Escrita: o modelo só **prepara** nota no histórico da OS ou rascunho de memória técnica. A gravação acontece quando o funcionário confirma no cartão, com nova verificação de permissão. O Uni não altera diagnóstico, solução nem status.

## Dados, privacidade e isolamento

- Tabelas `uni_*` com RLS e sem acesso para `anon` ou `authenticated`; só a Edge Function acessa, sempre filtrando empresa e usuário.
- E-mail, telefone e documento são mascarados antes do envio ao provedor. O nome do cliente vai ao provedor quando o funcionário tem acesso a cadastros. Fotos vão como foram tiradas: o consentimento pede que não mostrem documentos ou rostos.
- Retenção de conversas por empresa (7 a 730 dias, padrão 180), exclusão do próprio histórico, trilha em `uni_audit` e limpeza diária `uni_maintenance()` (agendada por `pg_cron` quando disponível).
- Mudança de permissão do funcionário esconde conversas do escopo anterior.

## Licença, consumo e custos

A licença fica em `uni_agent_entitlements` (orçamento mensal em US$, limite diário e por minuto, modo avançado, pesquisa web). Só a administração Union altera. Preços e reserva ficam em `uni_model_prices`; o consumo gravado usa os tokens devolvidos pelo provedor.

| Uso | Modelo inicial | Entrada / saída por milhão de tokens | Reserva por chamada |
|---|---|---|---|
| Padrão | gpt-6.1-terra | US$ 1 / 5 | US$ 0,10 |
| Avançado | gpt-6.2-sol | US$ 2 / 10 | US$ 0,20 |
| Transcrição | gpt-4o-mini-transcribe | US$ 3 / 5 | US$ 0,02 |
| Pesquisa web | — | US$ 0,01 por chamada + tokens | +US$ 0,40 |
| Busca semântica | text-embedding-3-small | US$ 0,02 (entrada) | dentro da reserva |

Conferir os preços em https://developers.openai.com/api/docs/pricing antes de ativar. A reserva é proteção, não teto absoluto: uma pergunta que consulta o CRM faz até 4 rodadas no modelo e pode custar mais que o reservado. Falha com faturamento incerto fica reservada e, após 24 h, é contabilizada pelo valor reservado como não confirmada.

## Onde está o código

- Servidor: `supabase/functions/union-ai-text/uni-*.ts`. `uni-provider.ts` é a única fronteira com o provedor: trocar de provedor é escrever outro adaptador e atualizar `uni_model_prices`.
- Banco: `supabase/migrations/20261227230000_uni_agent_foundation.sql` e `20261227230100_uni_conversations_knowledge.sql` (só criam objetos).
- Tela: `src/features/union-ai/`.
- Testes: `npm run test:uni` (provedor e banco simulados) e `supabase/tests/uni-agent-fixture.sql` (PostgreSQL descartável, no check de PR).

## Ativação (depende de autorização; ordem banco → função → site)

1. Aplicar as duas migrations. Atenção: o histórico de migrations de produção diverge dos arquivos; um `supabase db push` comum pode levar trabalho de outras frentes. Aplicar somente estes dois arquivos.
2. Publicar a função `union-ai-text`.
3. Confirmar o segredo `OPENAI_API_KEY` no Supabase, com acesso aos modelos da tabela.
4. Mesclar o PR para publicar o site.
5. Ativar o módulo `uni` no catálogo (`system_modules.is_active`), habilitar na empresa piloto, cadastrar a licença e conceder `uni.use` (e as demais `uni.*`) aos cargos. A licença de empresa parceira é configurada na ficha dela; se a própria organização operadora não aparecer nessa ficha, o primeiro registro de módulo e licença é feito por SQL.
6. Opcional: `UNI_SEMANTIC_SEARCH_ENABLED=true` e `UNI_PERSISTENT_INDEX_ENABLED=true`, desligados por padrão.

## Homologação pendente

- Conversa real, imagem, ferramentas, voz e cancelamento com a chave do provedor, conferindo o consumo com o painel do provedor.
- Uso autenticado no CRM: permissões por cargo, duas empresas, celular, câmera e microfone em aparelhos reais.
- Qualidade das respostas por marca e categoria, avaliada por técnicos.
- Base técnica ainda vazia: cadastrar documentação autorizada e validar reparos.
- Política de privacidade para o envio de dados e fotos ao provedor; preço comercial e créditos. Não há cobrança nem integração de pagamento.

## Limites conhecidos

- Busca semântica é varredura exata de vetores (sem `pgvector`/HNSW) e sem fragmentação de documentos longos.
- Interromper a resposta para a tela e as próximas rodadas; o que o provedor já processou é cobrado.
- Vídeos, PABX e anexos que não sejam fotos ficam fora desta entrega.
