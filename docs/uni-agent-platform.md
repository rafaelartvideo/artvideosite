# Uni — agente técnico oficial da Union World

## Distribuição e licenciamento

O Uni é um produto independente da Union World, integrado à infraestrutura Union IA. Chave `uni`, permissão `uni.use`. A Union define créditos e recursos contratados; cada empresa autoriza os seus funcionários. Nenhuma empresa é ativada automaticamente.

A licença comercial fica em `uni_agent_entitlements`, separada de `organization_modules.settings`. Somente a administração Union, com associação direta, perfil ativo, `platform.management.manage` e `organizations.modules.manage`, pode alterar esses limites pelo endpoint autenticado. O módulo precisa ser habilitado também no catálogo e na empresa. Gestores podem consultar o consumo e administrar sua própria base técnica conforme permissões.

## Código desenvolvido na branch

- Página Ferramentas > Uni com conversas, histórico por usuário/empresa/OS, exclusão de conversa, câmera e galeria. Imagens são reduzidas a 1600px e reencodadas sem EXIF; não são arquivadas pelo agente.
- Entrada contextual em detalhes de OS e Painel do Técnico. Os campos de OS comum passam por RLS e permissões; no painel restrito é usada a RPC de OS atribuída. Não há análise paga automática na abertura.
- Chat com Terra e Sol, fonte de conhecimento recuperada e contexto autorizado. Sem alteração automática de OS. Respostas separam hipóteses e testes confirmados.
- Mascote 3D procedural WebGL com movimento em estados de análise, escuta e fala, pausa em aba oculta, suporte a movimento reduzido e fallback.
- Ditado local e leitura por voz local do navegador. Não inicia transmissão de áudio a um serviço de reconhecimento remoto. Depende de suporte e idioma instalado no dispositivo; não equivale a sessão de voz contínua.
- Pesquisa pública de manuais sob confirmação explícita e licença; não envia contexto da OS, imagem, histórico ou base privada ao pedido com ferramenta web. Limite de uma chamada de pesquisa; fontes com links HTTPS.
- Histórico persistente por empresa, funcionário, OS e escopo de permissão. Histórico do componente não é usado como fonte confiável para conversas persistentes. Anexos não são armazenados. Exclui a conversa e seus turnos por cascata.
- Base global curada pela Union e base privada curada por gestor autorizado. Categoria, marca, modelo/chassi, componente, fonte e status. Rascunhos não entram na recuperação; busca textual PostgreSQL por termos relevantes, com prioridade para marca/modelo exatos (normalização de pontuação no modelo) e categoria autorizados da OS; ainda não usa embeddings. Não há transferência de reparos privados para a base global.
- Cadastro e aprovação explícita de conhecimento técnico; nenhum aprendizado de hipóteses não confirmadas. Em OS solucionadas e concluídas, gestor autorizado pode registrar sintomas, testes comprovados, causa e solução em rascunho privado vinculado à OS, com bloqueio de duplicatas ativas. Não há importação automática de dados de clientes nem cobrança pela gravação. A aprovação permanece na base técnica.
- Relatório de gastos por empresa e usuário, pesquisas e reservas não conciliadas. Configuração comercial na ficha da empresa parceira.
- Testes de aplicação com provedor simulado, testes estáticos, compilação dos componentes e fixture PostgreSQL isolado incorporados ao check de PR.

## Cobrança

Preços Standard confirmados em 16/12/2026: Terra US$1/5, Sol US$2/10 por milhão de tokens entrada/saída. Pesquisa web: US$0,01 por chamada mais tokens. Reserva inicial conservadora de US$0,10/0,20 (Terra/Sol) e adicional de US$0,40 para pesquisa. O valor reservado não é cobrança final; utiliza-se o consumo retornado pelo provedor. Falhas com faturamento incerto permanecem reservadas. A reserva é uma proteção conservadora, não garantia absoluta de teto em cada chamada.

## SQL ainda candidato — não executar em produção

`docs/uni/sql/01-agent-foundation.candidate.sql`: catálogo, permissões, licenças, cotas, ledger e funções de relatório.
`docs/uni/sql/02-conversations-knowledge.candidate.sql`: conversas e conhecimento técnico, RLS, grants restritos ao serviço, recuperação textual.
`supabase/tests/uni-agent-fixture.sql`: fixture descartável para o CI; não utiliza credenciais de produção.

Os SQLs devem ser promovidos a migrações oficiais após ensaio em banco isolado e conferência das dependências reais. O módulo fica inativo por padrão; a branch não altera produção.

## Critérios antes do merge e liberação

1. Aprovar todos os checks da revisão final, executar migrações em homologação, confirmar escopos e concorrência, testar revogação e exclusão de dados, validar reservas e conciliação com o provedor.
2. Validar os modelos habilitados na chave, uso real, câmera, fotos, fala, estados e responsividade em desktop/celular. Revisar a UI com técnicos e definir a versão visual final do mascote.
3. Definir retenção e exclusão administrativa de históricos, política de privacidade e autorização das imagens. Implementar conciliação operacional das reservas, auditoria de alteração de licença e relatórios comerciais finais.
4. Popular a base global com documentação autorizada e revisar um conjunto representativo de reparos reais. Avaliar respostas por marca/modelo/categoria. Validar o novo registro estruturado a partir de OS concluídas, decidir se haverá sugestão automática de rascunhos com revisão humana, implementar pesquisa semântica e diagnóstico guiado mais estruturado.
5. Confirmar preço comercial, margem, assinatura e créditos; não ativar o módulo por inclusão automática em planos. O conhecimento de todos os modelos não é garantido.
6. Somente depois de aprovação, preparar merge e publicação em etapas; manter a Artvideo como primeiro piloto.

Referências: https://developers.openai.com/api/docs/pricing e https://developers.openai.com/api/docs/guides/tools-web-search.

## Atualização da branch

A branch foi sincronizada com a main de 17/12/2026 sem publicar o Uni. O histórico geral também passa a considerar as permissões Uni atuais na chave de escopo, invalidando conversas de escopos revogados. A nova memória é manual e revisada, não treinamento automático do modelo. A aprovação dos testes do commit anterior não substitui o CI dos novos commits.

## Diagnóstico guiado

Nas OS e no Painel do Técnico há uma entrada separada para diagnóstico guiado. A conversa tem seu próprio histórico, segregado do chat livre pelo campo `guided` e pelas permissões efetivas. O técnico inicia a análise, registra verificação, resultado observado/não observado/inconclusivo/não realizado e evidências; a IA reavalia hipóteses e propõe apenas o próximo passo seguro. Há resumo explícito sob demanda. Cada consulta usa o ledger existente; nenhuma chamada automática na abertura. O agente recebe até 12 turnos anteriores, com truncamento de texto; não tem acesso ilimitado ao histórico. Não altera a OS, não confirma medições autonomamente. Esta entrega usa o histórico de turnos, não um motor de regras de diagnóstico nem tabelas de medições estruturadas. Validar o fluxo no CI e em homologação antes de liberar.

## Recuperação semântica híbrida

A primeira implementação neural usa `text-embedding-3-small`, 256 dimensões e similaridade cosseno para reclassificar até 12 candidatos aprovados, com preferência por marca/modelo exatos e filtro de relevância. A seleção preliminar usa texto, equipamento e registros recentes. Não é ainda um índice vetorial de toda a base, portanto pode perder casos fora dos 12 candidatos. O fallback textual continua disponível; nenhuma semelhança confirma compatibilidade de peças. Ativação opcional exclusivamente pelo servidor (`UNI_SEMANTIC_SEARCH_ENABLED=true`), desativada por padrão. Não usa a ferramenta web, não envia histórico, imagens ou URLs para o endpoint de embeddings. As consultas e os trechos técnicos autorizados são minimizados antes do envio. O custo de embeddings (US$ 0,02/milhão de tokens, preço consultado 17/12/2026) é registrado no mesmo ledger e incluído na reserva existente; uma rejeição posterior do chat não descarta o custo conhecido. Falhas de faturamento incerto permanecem reservadas. Nenhum índice pago é construído em segundo plano. Testes simulados verificam o lote, ordenação, escopo e custo; SQL ainda candidato, sem aplicação em produção. Documentação: https://developers.openai.com/api/docs/guides/embeddings.

## Evolução do mascote e experiência de bancada

O Uni agora possui um personagem procedural tridimensional articulado em WebGL: cabeça, visor, olhos, boca, antena, braços, núcleo e pés. Materiais com iluminação especular e emissão, acompanhamento de ponteiro sem câmera, poses para análise de imagem, pesquisa, escuta, fala, erro e indisponibilidade. O modo compacto libera espaço de leitura; animação limitada a aproximadamente 30 FPS, suspensão fora da tela e aba oculta, respeito a movimento reduzido e fallback. A fala local usa animação aproximada de boca, não sincronização fonética. Ainda requer revisão visual em navegador e mobile; não há GLB externo nem versão artística aprovada.

Conversas longas agora carregam 25 turnos por página, com cursor revalidado no mesmo usuário, empresa e conversa, preservando a posição de leitura. Há cópia de resposta, tentativa de recuperação da disponibilidade e interrupção de voz ao trocar de contexto. A recuperação considera sintomas autorizados, motivo de retorno e modelo livre, além de marca e categoria; fontes recuperadas são identificadas por origem e tipo quando disponível. Isso não torna o Uni capaz de observar a bancada sem uma foto selecionada ou o técnico fornecer dados.

## Vetores persistentes e indexação explícita

A base técnica possui um vetor normalizado de 256 dimensões por registro aprovado, com fingerprint de versão e conteúdo, invalidação ao arquivar/alterar e estados não indexado/pendente/pronto/falhou. Indexação manual na base técnica privada ou global, com confirmação e reserva transacional antes do provedor; global exige licença e orçamento da própria organização Union. Não aceita conteúdo nem escopo global escolhido livremente pelo cliente. Falhas ambíguas mantêm a reserva e o registro pendente para conciliação; nenhuma indexação automática em massa. A busca, quando habilitada, compara um vetor da consulta com todos os registros indexados autorizados por similaridade exata e combina os resultados com a busca textual. É uma varredura exata PostgreSQL de vetores normalizados, não um índice ANN/HNSW; opção deliberada para a primeira homologação sem dependência de extensão. Ainda não há fragmentação de documentos longos. `UNI_PERSISTENT_INDEX_ENABLED=true` habilita a indexação; a recuperação depende também de `UNI_SEMANTIC_SEARCH_ENABLED=true`. Ambos ficam desligados por padrão. Testes de banco descartável e provedor simulado, sem custo real; conciliação operacional e benchmark em base grande ainda necessários.
