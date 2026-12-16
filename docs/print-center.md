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
