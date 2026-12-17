# Central de impressão — Union World

## Acesso e permissões

A página `/admin/print-center` é visível a empresas com o módulo Documentos habilitado e `documents.print`. O atalho global abre o mesmo editor. As permissões existentes são reaproveitadas: `documents.create` cria modelos/perfis, `documents.edit` edita/arquiva, `documents.view` permite consultar as solicitações da empresa; operadores que só imprimem veem as próprias solicitações. As três tabelas novas têm RLS, filtros por organização e proteção contra mudança de empresa. O histórico registra solicitações, não confirma a saída física.

## Etiquetas

A Elgin L-42 utiliza inicialmente papel 104 × 23 mm, 3 etiquetas de 32 × 23 mm, intervalo de 3 mm e margens laterais de 1 mm. A calibração legada da OS é lida sem modificá-la. Há perfis de papel personalizados e A4. O editor usa SVG em unidades físicas, texto, imagens PNG/JPEG/WebP, linhas, retângulos, QR Code e Code 39. Na impressão pelo navegador, selecionar o driver adequado, papel correspondente, escala 100%, sem cabeçalho/rodapé e sem margens adicionais. Conferir legibilidade dos códigos no leitor físico.

Variáveis: empresa/data, produto/preco/sku/codigo, cliente, os/os_externa, equipamento/marca/modelo, além de colunas próprias de CSV (separador vírgula ou ponto e vírgula). Pesquisas no CRM são sob demanda e dependem das permissões da seção de origem. CSV tem limite de 500 registros. Escolher posição inicial para aproveitar fileiras parciais.

## Union Print Agent (Windows)

O projeto `tools/print-agent/UnionPrintAgent.csproj` é uma aplicação Windows .NET 8. O workflow Build Union Print Agent disponibiliza o EXE x64 como artefato; não há instalador assinado nem instalação automática nesta fase.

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

O workflow publica um pacote x64 com o executável self-contained, SHA256SUMS.txt, configuração de exemplo, Install-PrintAgent.ps1 e Uninstall-PrintAgent.ps1. Baixe somente do workflow oficial do repositório e confira o hash. O hash comprova integridade do artefato, não substitui assinatura Authenticode. O executável ainda não está assinado.

Extraia todos os arquivos. No PowerShell do usuário que operará o servidor, execute `& .\Install-PrintAgent.ps1 -StartNow` se a política de execução da empresa permitir. O instalador não muda a política de execução, não instala drivers e não exige administrador. Use `-NoStartup` para homologar sem criar o atalho de inicialização. A instalação fica em LocalAppData e a configuração protegida permanece no usuário Windows.

Para atualizar, aguarde o fim dos trabalhos, feche o agente e execute o instalador do novo pacote. Para remover, feche o agente e execute Uninstall-PrintAgent.ps1. Revogue o servidor no CRM se não for mais utilizado. Não é necessário acessar a Fila para instalar ou testar o CRM.

## Pareamento automático (CRM)

Na Central de impressão > Impressoras, cadastre um servidor ou clique em Parear servidor em um existente. Copie o código de uso único, válido por 15 minutos. Abra a versão atualizada do agente, cole o código, selecione os drivers e salve. Feche/reabra o agente. Não é necessário criar e-mail ou senha no Supabase. O backend cria uma identidade técnica sem perfil de funcionário, e as credenciais do dispositivo são armazenadas com DPAPI. O código é consumido antes da emissão de credenciais; se a rede falhar durante essa operação, gere outro código. Não compartilhe o código. A rotação desconecta o agente antigo, expira pedidos pendentes e marca pedidos em processamento como incertos. A Fila continua independente e opcional; o arquivo de configuração legado pode ser importado para ela.

## Atualização do agente

A Central de impressão > Impressoras contém o download estável do pacote Windows. A primeira migração das versões anteriores exige fechar o agente, extrair o ZIP e executar o instalador novamente. Versões 1.1 em diante possuem Verificar atualizações no aplicativo: consulta sob demanda ao release oficial, validação de versão, tamanho e SHA-256, confirmação, troca do executável apenas com o gate de impressão livre, backup .previous e reinício. Configuração DPAPI e drivers não são alterados. O binário ainda não tem assinatura Authenticode; SHA-256 verifica integridade do release, não substitui assinatura do editor.

O agente apresenta a opção **Iniciar automaticamente com o Windows**, marcada por padrão nas novas instalações. O controle cria/remove o atalho de inicialização do usuário atual sem exigir administrador. Atualizações preservam a escolha; a conexão inicia ao entrar na sessão do Windows, não antes do login.

O atualizador mostra uma barra de progresso nativa verde, percentual e etapa. Em caso de interrupção de rede, tenta até três vezes, preservando o download parcial e usando HTTP Range quando aceito; se o servidor enviar o arquivo completo, reinicia sem concatenar. O executável só é usado após validar tamanho e SHA-256. Nenhuma verificação TLS é desativada.

O agente permanece na bandeja do Windows: fechar (X) ou minimizar oculta a janela, mas mantém o servidor em execução. O menu do ícone permite abrir, configurar, atualizar ou sair explicitamente. Ao iniciar com o Windows, abre em segundo plano após o login; ao salvar o pareamento, recarrega os workers automaticamente aguardando o gate de impressão, sem reiniciar o aplicativo. Não é serviço do Windows e não funciona com o computador desligado, suspenso ou sem sessão iniciada.
