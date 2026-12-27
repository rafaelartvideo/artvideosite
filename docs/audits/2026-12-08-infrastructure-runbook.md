# Coleta controlada e liberação de espaço

## PostgreSQL

Executar a coleta global somente com autorização do responsável pelo ambiente. Reservar até 15 minutos e programar a remoção independente do ajuste antes de ativá-lo. Registrar o horário, o valor efetivo, a origem da configuração, a existência de sobreposição no painel de gerenciamento e o horário da última inicialização do Postgres.

Aplicar exclusivamente `log_temp_files=1MB` pela configuração oficial do Supabase em modo sem reinício. Confirmar em outra conexão o limiar efetivo e a ausência de reinício. Se a alteração ficar pendente de reinício, retirar a sobreposição. As configurações de log geral, parâmetros, memória e pool permanecem nas condições verificadas antes da janela.

Registrar `temp_files` e `temp_bytes` antes, durante e depois. Amostrar os logs do Postgres por blocos de dois minutos e emitir apenas agregados por serviço, papel, volume e faixa de tamanho. Validar com padrões no próprio mecanismo de logs se eventos de temporário estão acompanhados de SQL ou parâmetros. Evitar copiar mensagens brutas e interromper se houver exposição identificável, indisponibilidade, degradação ou mais de 250 eventos de temporário em dois minutos. O contador do banco e o volume de logs cobrem populações diferentes em razão do limiar. Atribuir consultas apenas quando houver ligação por horário e processo ou outra evidência confirmada.

Ao final, remover somente a sobreposição temporária, ou repor o valor explícito anterior caso ele já existisse. Confirmar em nova conexão o valor original, a ausência de reinício pendente e o horário de inicialização. Registrar o intervalo real, o volume observado e os limites da atribuição. Se o observador principal parar, a tarefa independente de reversão deve executar no limite da janela.

### Coleta de 8 de dezembro

A tarefa independente do Windows executou o comando real de restauração em um ensaio com a configuração padrão já ativa, sem criar sobreposição. Depois do ensaio, a tarefa de produção foi armada com prazo de 12 minutos e um disparo próprio como contingência. O limiar de 1 MB foi confirmado às 18h49 no horário de Brasília. A configuração original, `-1` com origem padrão, foi confirmada às 18h51 e o horário de inicialização do Postgres se manteve.

Os três temporários registrados somaram 12.243.824 bytes. Todos foram atribuídos ao `postgres_exporter`, papel gerenciado `supabase_admin`, em duas consultas a `pg_stat_statements`. O contador do banco subiu exatamente a mesma quantidade na janela medida. A coleta foi encerrada ao detectar texto SQL no campo de log. A análise retornou apenas contadores, rótulos e identificadores normalizados, sem copiar o texto. A confirmação da restauração encerrou a tarefa independente.

A janela identifica a fonte desses três arquivos. A causa de todo o acumulado histórico exige evidência adicional. Os IDs normalizados são `-8285757822602875730` e `5197431765113000632`. Em uma comparação de leitura com o mesmo agregado, a visão `pg_stat_statements` escreveu 570 blocos temporários e executou em 31,35 ms. A chamada `pg_stat_statements(false)` escreveu zero e executou em 10,75 ms, com 18 leituras compartilhadas em cache em ambos os casos. A comparação mede o diagnóstico da Union, uma vez por variante. O coletor gerenciado deve ser investigado com o Supabase antes de mudar a observabilidade ou a configuração de memória.

### Carga de madrugada

Em 8 de dezembro, das 00h às 05h no horário de Brasília, a Edge Function do agente PABX recebeu 1.771 requisições, o worker de avatares do WhatsApp recebeu 150 e o worker de captura fiscal recebeu 58. No gateway, a tabela de agentes teve 5.153 operações e a leitura separada de fluxos teve 1.594. Essa janela antecedeu a implantação do bootstrap consolidado. O pg_cron registrou 300 disparos de captura fiscal, 300 de lembretes, 150 de cada rotina periódica de WhatsApp, status fiscal e expiração de login PABX, 30 de manutenção de lixeira e cinco rotinas diárias. Um disparo de cron, uma requisição à Edge e uma chamada interna são medidas distintas.

A migração `20261208215520` preserva o cron de avatares, mas evita invocar a Edge quando a fila tem apenas itens futuros ou já reservados e a descoberta de contatos ainda está em dia. Quando houver item vencido, ou quando a descoberta aproximar-se da próxima execução, o worker continua usando as regras de autorização e reserva existentes. Para reversão, reaplicar apenas a definição anterior de `private.dispatch_crm_avatar_sync()` da migração `20261207145135`, com `CREATE OR REPLACE FUNCTION`. A fila, o cron e a Edge Function permanecem no lugar.

## Hospedagem compartilhada

O diretório inicial contém um arquivo `cpmove` de 42,14 GB. O gerenciador mostra o arquivo e o assistente de backup não o lista. Tratar a integridade e a possibilidade de restauração como pendentes. Antes de copiar, confirmar propriedade, capacidade e orçamento do destino, retenção, criptografia em repouso e acesso limitado ao operador responsável.

Destinos possíveis são um servidor SFTP administrado pelo responsável ou um bucket privado de armazenamento de objetos, preferencialmente já contratado. Para o bucket, usar uma estação ou servidor de transferência aprovado, com upload retomável e credenciais limitadas ao destino. Se a estação for pessoal, usar armazenamento criptografado e espaço livre suficiente para o arquivo e a validação. Usar HTTPS autenticado, FTPS com TLS ou SSH/SFTP conforme os acessos disponíveis. O arquivo deve sair da conta em leitura, sem gerar uma segunda cópia local na hospedagem.

Comparar bytes e SHA-256 na origem e no destino. Coordenar o checksum de origem com o provedor se o custo de leitura do disco compartilhado for relevante. Validar o gzip e listar o índice completo a partir da cópia remota, sem extrair na hospedagem cheia. Fazer uma restauração isolada com o provedor ou um servidor de teste cPanel, conferindo arquivos, banco, caixas postais e configuração. Manter o original até documentar o teste e obter autorização separada para sua movimentação ou retirada. Lixeiras têm pouco impacto sobre a cota medida. Arquivamento de e-mail e rotação de logs dependem de retenção acordada e autorização.
