# Central de impressão — Union World

## Acesso e permissões

Em Funções e Permissões → Ferramentas → Impressão, há duas permissões independentes: **Central de impressão** (`documents.print_center.manage`) abre a página de Ferramentas, permite imprimir e administrar modelos, perfis, servidores, calibração e histórico da empresa; **Impressão rápida** (`documents.quick_print.use`) habilita o botão do cabeçalho e a edição/impressão avulsa sem salvar modelos ou administrar servidores. Ambas exigem o módulo Documentos habilitado. A permissão existente `documents.print` continua autorizando a impressão operacional pela OS e estoque, sem dar acesso à Central nem ao atalho do cabeçalho. A migração concede a impressão rápida às funções que já tinham impressão de documentos e a Central apenas às funções Gestor e Gestor do Sistema que já imprimiam. A separação também é aplicada nas políticas do banco, inclusive pareamento, calibração, gravação de modelos e histórico. O histórico registra solicitações, não confirma saída física.

## Etiquetas

A Elgin L-42 utiliza inicialmente papel 104 × 23 mm, 3 etiquetas de 32 × 23 mm, intervalo de 3 mm e margens laterais de 1 mm. A calibração legada da OS é lida sem modificá-la. Há perfis de papel personalizados e A4. O editor usa SVG em unidades físicas, texto, imagens PNG/JPEG/WebP, linhas, retângulos, QR Code e Code 39. Na impressão pelo navegador, selecionar o driver adequado, papel correspondente, escala 100%, sem cabeçalho/rodapé e sem margens adicionais. Conferir legibilidade dos códigos no leitor físico.

Variáveis: empresa/data, produto/preco/sku/codigo, cliente, os/os_externa, equipamento/marca/modelo, além de colunas próprias de CSV (separador vírgula ou ponto e vírgula). Pesquisas no CRM são sob demanda e dependem das permissões da seção de origem. CSV tem limite de 500 registros. Escolher posição inicial para aproveitar fileiras parciais.

## Avanço da bobina, ajustes e calibração (Elgin L-42)

O CRM monta cada página em 203 ou 300 DPI e o agente a imprime no tamanho informado. A impressão pela OS, o **Teste de impressão** e o **Teste de alinhamento** do modal "Configurar impressora" usam o mesmo caminho; o teste só troca o conteúdo por dados demonstrativos.

As configurações ficam na estação (`union_print_servers.printer_media`), por impressora:

- **Sensor de intervalo (padrão):** cada fileira é uma página com a altura da etiqueta. Quem encontra a próxima etiqueta é a impressora, pelo sensor. O espaçamento vertical não entra no cálculo.
- **Avanço contínuo:** a página inclui o espaçamento vertical (passo = altura + espaçamento). Fileiras do mesmo pedido são agrupadas em páginas de até 297 mm. Pedidos separados ainda podem acumular o arredondamento do driver, por isso o modo com sensor é o recomendado.
- **Ajuste horizontal e vertical:** movem o conteúdo dentro da etiqueta, sem mudar o avanço. Não servem para corrigir deslocamento que cresce a cada fileira.

O driver da L-42 não informa o tipo de sensor nem o intervalo: o modo de mídia fica gravado na própria impressora. O CRM não calibra o sensor. Conteúdo que sobe ou desce um pouco mais a cada fileira indica impressora em modo contínuo ou sensor não calibrado. No painel (manual da L42 PRO): segurar FEED até o LED verde piscar uma vez imprime o autoteste, que mostra o "Tipo de Etiqueta"; duas vezes inicia a calibração. Se a calibração falhar, a impressora passa sozinha para "Contínuo". Depois, conferir com o teste de alinhamento de 5, 10 e 20 fileiras.

## Union Print Agent (Windows)

O projeto `tools/print-agent/UnionPrintAgent.csproj` é uma aplicação Windows .NET 8. O workflow Build Union Print Agent compila um instalador EXE x64 em português e o executável self-contained. A assinatura Authenticode ainda não foi contratada.

1. Instalar/configurar o driver com o configurador de impressoras existente.
2. Abrir o executável. Escolher a impressora e marcar a autorização da sessão.
3. Copiar a chave temporária e colá-la em Central de impressão → Impressoras → Parear agente local.
4. Conectar e testar. O navegador pode pedir autorização de acesso à rede local; permitir apenas ao CRM oficial.
5. Selecionar impressão direta e enviar uma etiqueta de teste. Confirmar alinhamento, escala e leitura do código.
6. Ao fechar o agente, a chave perde validade. É preciso parear novamente na sessão seguinte.

O servidor fica restrito a 127.0.0.1:17631, valida a origem https://unionworld.com.br, a chave aleatória de 256 bits, limites de tamanho e resolução, e imprime somente na impressora escolhida localmente. Não aceita comandos arbitrários ou URLs de documentos. A chave não é enviada ao Supabase. A impressão direta rasteriza em 203 DPI e aceita até 100 fileiras e 20 MB por solicitação. Não repetir automaticamente após falha: o spooler pode ter aceitado parcialmente o lote. A impressão pelo navegador permanece disponível mediante escolha explícita.

## Checklist de liberação

- CI de regressão e build do CRM e do agente Windows.
- Aplicar a migration em ambiente de teste, revisar RLS com usuários de duas empresas e perfis de acesso distintos; não executar em produção antes da validação.
- Testar modelo salvo, edição, arquivamento, lote CSV, histórico, reimpressão, diferentes medidas, atalho e troca de empresa.
- Testar USB/rede por driver, Elgin L-42 com três colunas, aproveitamento de posição, A4, QR/Code 39 físico.
- Testar agente no Windows/Brave, CSP e autorização de rede local, spooler, cancelamento e desconexão.
- Publicação do executável assinado e migração para produção somente após validação.

## Servidor de impressão da empresa (unificado)

O mesmo executável processa senhas RAW/ESC-POS da Elgin i9, etiquetas da L-42 e páginas A4. Não é necessário instalar agente nos demais computadores ou celulares. O servidor é um PC Windows da empresa, ligado durante o expediente, com acesso aos drivers locais/de rede. A VPS de telefonia não é necessária.

### Preparação e instalação

1. Validar e aplicar as migrations em ambiente de teste nos DOIS projetos Supabase (CRM e Fila). Não usar chaves service-role no agente.
2. Criar uma conta Auth dedicada, sem permissões administrativas/organizacionais, em cada projeto. Confirmar email. Usar senha exclusiva. O agente faz o pareamento autenticado com a chave de dispositivo e a conta Auth.
3. No CRM, em Central de impressão → Impressoras → Servidores, cadastrar a Recepção e baixar server.json. Informar email/senha da conta dedicada e os nomes exatos dos drivers a compartilhar em allowedPrinters. Não compartilhar drivers virtuais ou impressoras não autorizadas.
4. Para a Fila, acrescentar a entrada kind=fila de tools/print-agent/server.example.json, reaproveitando supabaseUrl, supabaseKey, agentSlug, agentToken, printerName e feedLines do config.json legado. Completar com as credenciais dedicadas da Fila.
5. Salvar server.json em %LOCALAPPDATA%\UnionWorld\PrintAgent\server.json, restringindo o arquivo ao usuário Windows que executará o programa; a senha e a chave ficam nesse arquivo local. Nunca enviar esse arquivo por WhatsApp, email ou GitHub.
6. Encerrar e desativar o início automático do agente PowerShell da Fila. Após pareamento do universal, o RPC legado não consome os trabalhos desse dispositivo. Para rollback, interromper o universal, girar a chave na Fila (limpa o vínculo), atualizar config.json legado e iniciar apenas o legado.
7. Abrir o executável no PC central. Conferir status dos dois projetos, enviar uma senha de teste e uma etiqueta de teste. Em outras estações selecionar método "Servidor de impressão da empresa" e a impressora compartilhada. Não é preciso instalar nada além do servidor central.
8. Configurar inicialização no login somente após homologação (atalho do EXE em shell:startup ou tarefa no Agendador de Tarefas com usuário dedicado).

### Carga e consistência

- Uma conexão WebSocket privada por projeto, sem conteúdo de trabalhos no Broadcast; heartbeat a cada 25 s é mensagem de protocolo, não RPC ao banco.
- Claim ao conectar, receber wake ou reconciliar a cada 5 minutos. O agente aguarda o expediente configurado e não consulta enquanto fora dele. Backoff exponencial nas falhas, sem tentativas intensivas.
- Em 13h de ociosidade: ~156 reconciliações por projeto, contra ~4680 consultas de 10 s do legado. Há também autenticação/pareamento nas reconexões, e claims/acks por trabalho; esta é estimativa de arquitetura, não benchmark.
- Jobs pendentes ficam no banco. O CRM limita 30 fileiras e 2 MB por pedido central, 30 trabalhos pendentes/em processamento por servidor. Imagem é removida ao concluir, expirar ou entrar em estado incerto. Não repete automaticamente um envio possivelmente aceito pelo spooler. Status no histórico é consultado sob demanda.
- O servidor da empresa oferece seleção de impressora por nome/servidor, sem abrir porta na rede local ou internet. A conexão é de saída HTTPS/WSS.
- Se Realtime falhar, a reconciliação só acontece com uma conexão privada estabelecida: a fila é preservada e será drenada ao reconectar. Não há fallback silencioso que dispare uma segunda impressão.
- Testar RLS do tópico privado, credencial revogada, offline/reconexão, dois servidores, impressões simultâneas e perda de ACK. Não considerar confirmação do spooler como confirmação de papel impresso.

A publicação do executável, cadastro Auth e instalação no computador físico não estão automatizados nesta versão.

## Instalação somente CRM (Fila temporariamente indisponível)

1. Baixe o artefato Windows do build homologado.
2. No CRM, cadastre o servidor e baixe server.json (não contém senha).
3. Abra Union Print Agent → Configurar servidor da empresa → Importar configuração do CRM.
4. Informe a conta Auth dedicada e sua senha; marque apenas as impressoras autorizadas e o expediente. Deixe a Fila desativada ou ausente. Não é necessário acessar o Supabase da Fila.
5. Salve, feche e abra o aplicativo quando não houver impressão em andamento. O armazenamento server.dpapi em LocalAppData é protegido pelo DPAPI do usuário Windows; não pode ser reutilizado por outro usuário/computador. Um server.json legado é lido apenas se o arquivo protegido não existe; remova o arquivo antigo contendo segredos depois de confirmar a migração.
6. Em cada estação, selecione a impressora compartilhada e use "Usar como padrão neste computador". A preferência é isolada por empresa/usuário/navegador. Não há envio automático ao abrir a página.
7. Depois da reativação ou transferência da Fila, importe a configuração combinada usando server.example.json, habilite a Fila e reinicie o agente. A transferência de conta não exige juntar os bancos. Confira URL, chave publicável e credencial do projeto.

Uma fonte inválida/offline não impede a outra de iniciar; o status de cada fonte é separado. Apenas uma instância do aplicativo é permitida por sessão Windows.

## Pacote de instalação Windows

Na Central de impressão > Impressoras, baixe **UnionWorld-PrintAgent-Setup.exe** do release oficial. Abra o instalador e siga o assistente. Não é preciso PowerShell, descompactar arquivos, instalar .NET ou executar como administrador.

- Instalação por usuário Windows em `%LOCALAPPDATA%\UnionWorld\PrintAgent\app`, o mesmo diretório da instalação legada.
- Atalho no menu Iniciar, opções de inicialização automática e atalho na área de trabalho, abertura ao concluir.
- Em computadores já instalados, aguarde as impressões e use Sair no ícone da bandeja antes de executar o Setup. O instalador não encerra à força um servidor em funcionamento.
- Reinstalações preservam as preferências reais dos atalhos e o pareamento DPAPI fora da pasta app. Não é necessário gerar novo código. Não instala nem modifica drivers.
- Remoção em Configurações > Aplicativos > Aplicativos instalados > Union Print Agent. Encerre o agente antes de desinstalar. Configuração protegida permanece para recuperação; desative o servidor no CRM se não for mais utilizado.
- A atualização integrada continua baixando o EXE oficial, validando tamanho, SHA-256 e versão, aguardando o gate de impressão e reiniciando. A versão registrada no Windows é atualizada quando houver registro do Setup.
- O pacote ZIP com scripts permanece disponível apenas para compatibilidade e recuperação de instalações antigas.

O Setup e o agente ainda são distribuídos sem assinatura Authenticode. O SHA-256 verifica integridade, não comprova identidade do editor. Não desative proteções do Windows.

### Assinatura de código (próxima etapa)

Contratar certificado de Code Signing público OV em nome da razão social que distribui o software, em autoridade certificadora confiável (por exemplo, Sectigo ou DigiCert). Verificar disponibilidade para CNPJ brasileiro e opção de assinatura em nuvem/HSM ou token. Azure Artifact Signing Public Trust tem restrições geográficas de validação de organizações; confirmar elegibilidade antes de contratar.

Quando houver credencial de assinatura, integrar SignTool ao pipeline Windows: assinar o agente antes de compilar o Setup, utilizar a opção SignTool do Inno Setup para o instalador e SignedUninstaller=yes, aplicar timestamp RFC 3161/SHA-256, validar as assinaturas e só então calcular hashes/publicar o release. Nunca enviar chave privada ao GitHub ou gravá-la no repositório; usar identidade/credenciais protegidas da solução de assinatura. Certificado e integração efetiva ainda pendentes. O Inno Setup solicita que usuários comerciais adquiram licença; consultar https://jrsoftware.org/inno-setup/purchase antes de distribuição comercial.

## Pareamento automático (CRM)

A tela da Central não cadastra nem pareia mais o agente legado; o texto a seguir descreve o pareamento das estações que já o usam. Copie o código de uso único, válido por 15 minutos. Abra a versão atualizada do agente, cole o código, selecione os drivers e salve. Feche/reabra o agente. Não é necessário criar e-mail ou senha no Supabase. O backend cria uma identidade técnica sem perfil de funcionário, e as credenciais do dispositivo são armazenadas com DPAPI. O código é consumido antes da emissão de credenciais; se a rede falhar durante essa operação, gere outro código. Não compartilhe o código. A rotação desconecta o agente antigo, expira pedidos pendentes e marca pedidos em processamento como incertos. A Fila continua independente e opcional; o arquivo de configuração legado pode ser importado para ela.

## Atualização do agente

A Central de impressão > Impressoras contém o download estável do pacote Windows. A migração para o instalador EXE exige fechar o agente pela bandeja e executar o Setup; as configurações existentes são preservadas. Versões 1.1 em diante possuem Verificar atualizações no aplicativo: consulta sob demanda ao release oficial, validação de versão, tamanho e SHA-256, confirmação, troca do executável apenas com o gate de impressão livre, backup .previous e reinício. Configuração DPAPI e drivers não são alterados. O binário ainda não tem assinatura Authenticode; SHA-256 verifica integridade do release, não substitui assinatura do editor.

O agente apresenta a opção **Iniciar automaticamente com o Windows**, marcada por padrão nas novas instalações. O controle cria/remove o atalho de inicialização do usuário atual sem exigir administrador. Atualizações preservam a escolha; a conexão inicia ao entrar na sessão do Windows, não antes do login.

O atualizador mostra uma barra de progresso nativa verde, percentual e etapa. Em caso de interrupção de rede, tenta até três vezes, preservando o download parcial e usando HTTP Range quando aceito; se o servidor enviar o arquivo completo, reinicia sem concatenar. O executável só é usado após validar tamanho e SHA-256. Nenhuma verificação TLS é desativada.

O agente permanece na bandeja do Windows: fechar (X) ou minimizar oculta a janela, mas mantém o servidor em execução. O menu do ícone permite abrir, configurar, atualizar ou sair explicitamente. Ao iniciar com o Windows, abre em segundo plano após o login; ao salvar o pareamento, recarrega os workers automaticamente aguardando o gate de impressão, sem reiniciar o aplicativo. Não é serviço do Windows e não funciona com o computador desligado, suspenso ou sem sessão iniciada.

## Organização da central e destino da impressão rápida

O botão de engrenagem ao lado do título abre as configurações de servidores, impressão pelo navegador, etiquetas da OS, perfis de papel e drivers. Modelos personalizados são criados ou editados em modal e excluídos logicamente. Servidores removidos ficam desativados e arquivados, sem apagar as solicitações anteriores. A barra de formatação aplica o estilo ao elemento de texto inteiro (alinhamento, negrito, itálico e sublinhado), inclusive na rasterização.

O destino de etiquetas é configurado por estação de impressão. Central de impressão → engrenagem → Servidores e impressoras: uma tabela única lista as estações e, abaixo de cada uma, os drivers detectados; clicar na linha da impressora abre o modal de papel e calibração. Após configurar e salvar o papel de etiquetas, marque a impressora como padrão da estação. Essa configuração é persistida no servidor e compartilhada pelos usuários que utilizarem a mesma estação. Não se usa a impressora padrão do Windows. A identificação local do agente prevalece; se bloqueada, vincule explicitamente o navegador ao computador correto no seletor da Central. Sem identificação nem vínculo explícito, o operador deve escolher ao imprimir. Um padrão ausente, desativado ou incompatível não é substituído automaticamente por outra estação. Impressoras virtuais e A4 não são usadas para etiquetas. A lista se atualiza automaticamente a cada 30 segundos enquanto a Central estiver aberta. Pausar ou excluir uma estação de impressão preserva o histórico; a exclusão não é desfeita pela tela. Cada estação mostra as impressoras ao abrir "Impressoras", e a identificação deste computador fica no cabeçalho do modal. Documentos A4 continuam no fluxo de impressão de documentos.
