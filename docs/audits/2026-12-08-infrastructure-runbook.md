# Coleta controlada e liberação de espaço

## PostgreSQL

Executar a coleta global somente com autorização do responsável pelo ambiente. Reservar até 15 minutos e programar a remoção independente do ajuste antes de ativá-lo. Registrar o horário, o valor efetivo, a origem da configuração, a existência de sobreposição no painel de gerenciamento e o horário da última inicialização do Postgres.

Aplicar exclusivamente `log_temp_files=1MB` pela configuração oficial do Supabase em modo sem reinício. Confirmar em outra conexão o limiar efetivo e a ausência de reinício. Se a alteração ficar pendente de reinício, retirar a sobreposição. As configurações de log geral, parâmetros, memória e pool permanecem nas condições verificadas antes da janela.

Registrar `temp_files` e `temp_bytes` antes, durante e depois. Amostrar os logs do Postgres por blocos de dois minutos e emitir apenas agregados por serviço, papel, volume e faixa de tamanho. Validar com padrões no próprio mecanismo de logs se eventos de temporário estão acompanhados de SQL ou parâmetros. Evitar copiar mensagens brutas e interromper se houver exposição identificável, indisponibilidade, degradação ou mais de 250 eventos de temporário em dois minutos. O contador do banco e o volume de logs cobrem populações diferentes em razão do limiar. Atribuir consultas apenas quando houver ligação por horário e processo ou outra evidência confirmada.

Ao final, remover somente a sobreposição temporária, ou repor o valor explícito anterior caso ele já existisse. Confirmar em nova conexão o valor original, a ausência de reinício pendente e o horário de inicialização. Registrar o intervalo real, o volume observado e os limites da atribuição. Se o observador principal parar, a tarefa independente de reversão deve executar no limite da janela.

## Hospedagem compartilhada

O diretório inicial contém um arquivo `cpmove` de 42,14 GB. O gerenciador mostra o arquivo e o assistente de backup não o lista. Tratar a integridade e a possibilidade de restauração como pendentes. Antes de copiar, confirmar propriedade, capacidade e orçamento do destino, retenção, criptografia em repouso e acesso limitado ao operador responsável.

Destinos possíveis são um servidor SFTP administrado pelo responsável ou um bucket privado de armazenamento de objetos, preferencialmente já contratado. Para o bucket, usar uma estação ou servidor de transferência aprovado, com upload retomável e credenciais limitadas ao destino. Se a estação for pessoal, usar armazenamento criptografado e espaço livre suficiente para o arquivo e a validação. Usar HTTPS autenticado, FTPS com TLS ou SSH/SFTP conforme os acessos disponíveis. O arquivo deve sair da conta em leitura, sem gerar uma segunda cópia local na hospedagem.

Comparar bytes e SHA-256 na origem e no destino. Coordenar o checksum de origem com o provedor se o custo de leitura do disco compartilhado for relevante. Validar o gzip e listar o índice completo a partir da cópia remota, sem extrair na hospedagem cheia. Fazer uma restauração isolada com o provedor ou um servidor de teste cPanel, conferindo arquivos, banco, caixas postais e configuração. Manter o original até documentar o teste e obter autorização separada para sua movimentação ou retirada. Lixeiras têm pouco impacto sobre a cota medida. Arquivamento de e-mail e rotação de logs dependem de retenção acordada e autorização.
