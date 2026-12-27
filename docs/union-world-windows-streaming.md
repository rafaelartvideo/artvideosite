# Union World Windows: transmissão de tela, capturas e atualização

Documento técnico do monitoramento de telas das estações de trabalho. Status de cada item na seção final.

## Arquitetura

- **Vídeo**: WebRTC ponto a ponto entre o agente (Windows) e o navegador do CRM, em trilha de vídeo (SRTP).
  - **Escolha do codificador**: H.264 por hardware (Media Foundation: Quick Sync, NVENC ou AMF, o que o driver oferecer), depois H.264 por software (Media Foundation) e por fim VP8 por software (libvpx, `vpxmd.dll` ao lado do executável). O que o computador oferece é descoberto **codificando um quadro de teste**, não pela lista do Windows; um codificador de hardware que falha é descartado até o agente reiniciar. A empresa pode fixar `auto`, `h264` ou `vp8` e desligar a aceleração. Os codificadores H.264 são componentes do Windows/driver: nada é redistribuído além do libvpx (BSD).
  - **Compatibilidade**: JPEG pelo canal de dados quando não há negociação de vídeo (navegador ou agente antigo), com `ack` por quadro e no máximo 2 quadros em voo.
  - **Fila de um quadro**: captura e codificação em threads separadas; o quadro novo substitui o pendente (o descarte é contado). Tela parada gera no máximo 1 quadro por segundo: quadros não são duplicados para aparentar taxa maior.
  - **Qualidade**: 15, 30 ou 60 quadros/s; resolução nativa, 720p, 1080p, 1440p ou 2160p, **nunca ampliando** a tela; qualidade econômica, normal, alta ou máxima. A taxa de bits sai de resolução × quadros × bits por pixel, limitada pelo teto da empresa (até 30 Mbps).
  - **Adaptação**: o navegador envia perda, jitter e latência medidos; o agente reduz primeiro a taxa de bits, depois os quadros e por fim a largura, e sobe de volta com calma. Desligada, mantém o configurado. Sem relatório por 15 s a transmissão é encerrada (`stalled`).
  - **Troca durante a sessão**: monitor, resolução, quadros e qualidade (`tune`), sempre dentro dos limites da empresa.
- **Estatísticas**: o visualizador mostra apenas valores medidos (quadros recebidos, resolução, codec e se é hardware, taxa, latência, perda, direto ou relay, tempos de captura, codificação e decodificação, descartes, CPU). “Ao vivo” só aparece quando há quadros chegando.
- **Sinalização**: Supabase Realtime, **só** para controle e troca de SDP/ICE, em canais privados autorizados no banco: `wsdev:<computador>` (pedido enviado pelo banco ao agente) e `wslive:<sessão>` (oferta, resposta, ICE). Vídeo nunca passa pelo Realtime. Um pedido que chega enquanto a sessão anterior ainda encerra fica na fila do agente.
- **Identidade do computador**: usuário próprio no Supabase Auth com o papel Postgres `workstation_device`, sem acesso direto às tabelas; só executa RPCs liberadas. A service role nunca vai para o aplicativo.
- **Autorização**: cada transmissão é uma sessão em `workstation_live_sessions`, criada por RPC (permissão, política da empresa, horário, abrangência por computador, limite de sessões). O banco encerra a sessão ao perder a permissão, mudar a política, sair do horário, expirar o tempo ou revogar o computador, e avisa o agente. Início e fim são auditados.
- **Compatibilidade de configuração**: agentes antigos continuam recebendo as chaves antigas limitadas a 15 quadros/s, 1920 px e 6000 kbps; os valores novos vão em `settings.v2`.
- **Capturas periódicas**: independentes do WebRTC. O agente pede reserva por RPC (`workstation_capture_authorize_v1`), envia o JPEG pela Edge Function `workstation-capture` ao bucket privado `workstation-captures`. O CRM só abre imagens por URL assinada de 60 s (`workstation-capture-access`, que audita visualização e exclusão).
- **Retenção**: tarefa agendada (`pg_cron` `workstations-capture-retention`, a cada 15 minutos) dispara a Edge Function `workstation-capture-retention`, autenticada por segredo gerado no banco. Apaga do Storage e **só depois** remove as linhas. A limpeza oportunista a cada captura e consulta continua existindo.
- **Auditoria de ICE/TURN**: cada emissão de credenciais grava `live.ice_issued` (sem credencial nem endereços), no máximo 16 por sessão; o teste das configurações grava `stream.ice_tested`, no máximo 20 por empresa por hora.

## Suporte remoto autorizado

Separado da visualização e **desligado por padrão**.

- **Quatro portas em série**: política da empresa, liberação da estação, permissão do operador (`workstations.remote.control`, `.clipboard`, `.files_send`, `.files_receive`) e **aceite da pessoa no computador** em cada sessão.
- **Liberações vêm do servidor**, nunca do visualizador. Se o banco não as reconfirmar em 20 s, deixam de valer; ao perder uma, teclas e botões são soltos e a transferência é cancelada.
- **Mouse e teclado**: `SendInput` somente em `RemoteInput.cs`. UAC, tela segura e sessão bloqueada não são controlados nem contornados.
- **Área de transferência**: lida ou escrita apenas por um clique do operador; nunca observada.
- **Arquivos**: até 100 MB. Do CRM para o computador vão para `Downloads\Union World` (sem execução); do computador para o CRM, só o arquivo que a pessoa escolher. Não há navegação remota no disco.
- **Auditoria**: registra consentimento e ações (com tamanho), nunca o que foi digitado nem o conteúdo transferido.
- **Indicação**: o suporte sempre mostra o selo com botão de encerrar, mesmo com o aviso da empresa desativado. Na visualização com aviso desativado não há faixa nem pop-up, mas a sessão continua identificada na bandeja, com “Encerrar transmissão agora”.

## STUN e TURN (Coturn)

A Edge Function `workstation-live-ice` devolve os servidores ICE. As credenciais do TURN são **temporárias** (REST API do Coturn: usuário `expiração:identificador`, senha = HMAC-SHA1 do segredo, validade de até 1 h). O segredo permanente existe só no ambiente da função.

Variáveis da Edge Function (Supabase → Edge Functions → Secrets; nunca em arquivos do Git):

| Variável | Conteúdo |
|---|---|
| `WORKSTATION_TURN_SECRET` | segredo compartilhado com o Coturn (`static-auth-secret`) |
| `WORKSTATION_TURN_URLS` | lista separada por vírgula, ex.: `turn:turn.exemplo.com:3478?transport=udp,turns:turn.exemplo.com:5349?transport=tcp` |
| `WORKSTATION_STUN_URLS` | opcional; padrão `stun:stun.l.google.com:19302` |

Cada empresa pode, em Configurações → Transmissão, ligar/desligar o TURN, forçar o relay e informar endereços próprios, **desde que o host seja o do TURN da plataforma** (o segredo é um só). Endereços de outro host são recusados com o motivo `turn_custom_unsupported`.

Sem TURN configurado, ou com o TURN desligado, a função informa o motivo e o CRM mostra um aviso claro; a conexão direta ainda funciona na mesma rede e em NATs permissivos, mas pode falhar entre redes diferentes. Nada é simulado.

### Implantação do Coturn

1. Use um servidor com IP público. A recomendação é um servidor **independente** do PABX. Nenhum servidor foi contratado nem alterado, e a VPS atual **não foi medida**; a escolha depende do responsável.
2. Copie `tools/union-world-windows/coturn/turnserver.conf.example` para `turnserver.conf`, preencha IP, domínio, segredo e certificado (Let's Encrypt).
3. Libere no firewall: `3478` (UDP e TCP), `5349` (TCP), e `49160–49200` (UDP).
4. `docker compose up -d` no diretório `tools/union-world-windows/coturn/`.
5. Cadastre os três segredos na Edge Function e faça o novo deploy se mudar o código.
6. No CRM: Configurações → Transmissão → ligar TURN → **Testar conectividade** (mostra STUN, emissão de credencial e candidatos `host`, `srflx` e `relay`). Abra uma transmissão entre redes diferentes e confira o indicador “Via servidor TURN (relay)”.

### Antes de pensar em usar a VPS atual (somente leitura)

A VPS já roda Asterisk e Wuzapi, e áudio de ligação sofre com disputa de rede e CPU. Medir em horário de pico, sem alterar nada:

```bash
nproc; free -h; df -h /            # CPU, memória e disco
uptime; vmstat 5 12                # carga e espera de CPU
ss -lntup                          # portas em uso (3478, 5349 e 49160-49200 precisam estar livres)
docker stats --no-stream           # consumo por contêiner, se houver
```

Conferir no painel do provedor a franquia mensal e a velocidade de envio. **Conta de banda por sessão em relay**: o servidor recebe e reenvia o fluxo; a 4 Mbps (1080p a 30 quadros/s medidos aqui) são cerca de 1,8 GB de entrada e 1,8 GB de saída por hora. O uso só ocorre nas sessões que não conseguem conexão direta. Só considerar coexistência se sobrar CPU, memória e banda com folga no pico; ainda assim, limitar `total-quota` e `bps-capacity`. **TURN só é considerado funcionando depois de uma sessão real aparecer como “relay”.**

## Captura no Windows e serviço do Windows

- **Captura principal: Windows Graphics Capture (WGC)**, com Direct3D 11 (Vortice) e leitura direta da textura mapeada: só entrega quadro quando a tela muda, inclui o cursor, reduz na CPU para a largura pedida e reaproveita o resultado enquanto a tela e a largura não mudam. **GDI** (`CopyFromScreen`) é só o plano B: se o WGC não existir ou falhar três vezes seguidas, o GDI assume e o Diagnóstico mostra o método realmente usado.
- A sessão WGC de cada monitor existe **só enquanto há consumo** (transmissão ou captura agendada) e é encerrada após ~6 s sem uso, ao fim da transmissão, ao bloquear a sessão ou trocar de usuário. Sem visualizador e sem captura autorizada nada é capturado. Enquanto a sessão existe o Windows mostra a borda de captura (indicação adicional ao indicador do Union World).
- Monitor escolhido pelo visualizador (`monitor`), trocável durante a transmissão. Sessão bloqueada, UAC ou tela segura: a captura devolve vazio (não grava a tela de bloqueio).
- **Autoteste**: `UnionWorld-Agent.exe --self-test` captura o monitor principal, codifica quadros VP8 e grava `self-test.json` na pasta de dados (método, monitores, ms por quadro). Não usa rede nem vínculo.
- O agente roda **na sessão interativa do usuário** (não é Windows Service). Um serviço (sessão 0) não consegue capturar a área de trabalho do usuário; serviço + helper por sessão exigiria privilégio de administrador. Ao suspender, desconectar ou sair da sessão, a transmissão é encerrada.
- Indicador: faixa vermelha, sempre no topo, no canto da tela principal, enquanto há transmissão. O agente reporta o estado ao banco a cada 5 s; se o banco informar que a sessão acabou (política, permissão, horário, tempo ou revogação), ele encerra a transmissão e remove o indicador.

### Desempenho medido

Computador de desenvolvimento (i3-10105F, 8 threads, AMD Radeon HD 6450 **sem codificador H.264 por hardware**), agente e Chrome **no mesmo computador** (loopback). CPU é a fatia do computador inteiro usada pelo processo de teste, incluindo a geração da imagem sintética.

| Cenário | Quadros/s decodificados | Taxa | CPU | Memória |
|---|---|---|---|---|
| **Antes**: VP8, perfil normal (teto 5/s, 960 px), sintético | 3,4 | 2,8 Mbps | — | — |
| **Antes**: VP8, tela cheia 1080p (teto 15/s), sintético | 6,4 | 3,3 Mbps | — | — |
| **Antes**: VP8, tela cheia 1080p, tela real | 1,9 | 0,6 Mbps | — | — |
| H.264 software 1080p, alvo 30 | 28,6–30,2 | 2,9–3,6 Mbps | 13–16% | ~200 MB |
| H.264 software 1080p, alvo 60 | 33,7–59,2 (varia com a carga da máquina) | 4,8–6,4 Mbps | 6–26% | ~195 MB |
| H.264 software 720p, alvo 60 | 59,7–61 | 3,8 Mbps | 20–22% | ~145 MB |
| VP8 1080p, alvo 60 | 52,2 | 7,6 Mbps | 24% | ~170 MB |
| H.264 software 1080p, tela real | 24,4 | 2,4 Mbps | 15% | ~210 MB |

Autoteste do executável publicado (tela real, WGC, 720p): VP8 6,7 ms e H.264 7,4 ms por quadro. No CRM real contra o agente (Chrome): 1920×1080, 30 de 30 quadros/s, latência 1 ms, perda 0%, decodificação 2,2 ms.

**Limites do que foi medido**: não há evidência de aceleração por hardware (a placa não tem); 60 quadros/s em 1080p por software não é garantido; loopback não representa a rede entre computadores, relay TURN nem tela em movimento de um usuário real.

## Validação nos computadores da empresa

Fazer com a versão **pré-lançamento**, em dois computadores (A = atendido, B = CRM). Anotar o resultado de cada item.

1. A com a 0.1.11: instalar a prévia por cima. Conferir que continua vinculado, com o mesmo nome, e que a impressão funciona (imprimir uma etiqueta).
2. A: Diagnóstico → autoteste. Anotar `capture_backend`, `h264`, `h264_hardware` e ms por quadro.
3. B: assistir A na mesma rede a 30 e a 60 quadros/s, resolução nativa. Anotar quadros recebidos, codec, hardware, latência e CPU/memória do agente no Gerenciador de Tarefas de A.
4. B em outra rede (4G/5G): conferir conexão direta ou falha; com TURN configurado, conferir “relay”.
5. A com dois monitores ou monitor vertical: trocar de monitor durante a sessão; mudar a resolução do Windows.
6. Bloquear A e provocar um UAC: a imagem deve parar, sem mostrar a tela protegida.
7. Suporte remoto: recusar; aceitar; mouse, teclado (acentos, Tab, Esc, Ctrl+C/Ctrl+V), texto copiado, envio e recebimento de arquivo; encerrar pelo selo em A.
8. Com o suporte ativo, tirar a permissão do operador ou desligar a política: o controle deve parar em segundos.
9. Avisos “discreto” e “desativado”: conferir o que aparece em A e a opção de encerrar na bandeja.
10. Sessão de 30 minutos: memória do agente não deve crescer continuamente; sem visualizador, CPU perto de zero.
11. Desinstalar e reinstalar: vínculo preservado.

## Atualização do aplicativo

Instala uma vez; depois cada versão se instala de dentro do aplicativo, sem UAC (instalação por usuário).

- **Manifesto** (`latest.json` estável, `latest-prerelease.json` pré-lançamento, `releases.json` histórico): esquema 2 com `channel`, `notes`, `publishedAt`, `minVersion`, `blocked`, `requireAuthenticode` e `signatureV2` (ECDSA P-256, assinatura IEEE P1363, chave privada só no segredo `UW_UPDATE_SIGNING_KEY`). O texto assinado inclui versão, canal, URL, SHA-256, tamanho, data, versão mínima, bloqueios e o hash das notas. A assinatura antiga (`signature`) continua no mesmo manifesto para as versões anteriores (0.1.8).
- **Verificação antes de instalar**: assinatura, SHA-256, tamanho, origem (`github.com` em `/rafaelartvideo/artvideosite/releases/download/union-world-windows/`), versão maior que a instalada, versão não bloqueada e (se declarado) Authenticode. Pacote adulterado é recusado e a versão instalada permanece.
- **Modos**: automático (baixa e instala fora de transmissão e de trabalho em andamento), baixar e perguntar antes de instalar, e manual. Vale o mais restritivo entre a empresa e a preferência local. Pedido de instalação feito no CRM ou aprovação do usuário ignora o modo, a janela e a liberação gradual, **nunca** uma transmissão em andamento.
- **Gestão pela empresa** (CRM → Estações → Atualizações): modo, canal (estável/pré-lançamento), versão fixada, **versões pausadas**, **janela de horário** (dias, início/fim, fuso; avaliada no servidor), **liberação gradual** (percentual por estação via hash do identificador de instalação), pedir verificação ou instalação para uma ou várias estações, versões instaladas, falhas e histórico de versões com notas.
- **Instalação independente**: o agente copia a si mesmo para `updater\UnionWorld-Updater.exe` e o executa (`--apply-update`): revalida o pacote, fecha o agente, guarda cópia em `rollback\<versão>`, registra recuperação em `HKCU\RunOnce`, executa o instalador silencioso, confere a versão instalada, inicia o agente e espera ele ficar saudável. Qualquer falha restaura a versão anterior; queda de energia no meio é recuperada no próximo logon (`--recover-update`). No máximo 3 tentativas por versão e 1 h de intervalo (sem laços).
- **Preservado**: vínculo, identidade da estação, login e preferências ficam fora da pasta do programa (`%LOCALAPPDATA%\UnionWorld\Windows`); a desinstalação remove programa, `updater`, `updates` e `rollback` e preserva as credenciais.
- **Instalação por máquina** (com UAC) nunca é atualizada automaticamente (`elevation_required`): o UAC não é contornado.
- **Authenticode**: o instalador **ainda não é assinado** (sem certificado). O fluxo já está pronto: com os segredos `UW_CODESIGN_PFX_BASE64` e `UW_CODESIGN_PASSWORD` o CI assina executáveis e instalador com carimbo de tempo e o manifesto passa a exigir Authenticode. O manifesto assinado **não substitui** o Authenticode (SmartScreen continua avisando até haver certificado).
- **Publicação**: um push na `main` publica só o canal **pré-lançamento** (`UnionWorld-Windows-<v>-pre<N>.exe`, `latest-prerelease.json`, `releases.json`). O canal estável (`latest.json`, `UnionWorld-Windows-Setup.exe`, `UnionWorld-Windows-<v>-b<N>.exe`, notas na descrição) só é publicado pela promoção manual do workflow (`promote_version`), sem recompilar.

## Teste ponta a ponta da atualização (real, neste computador)

O CI também instala o instalador **estável publicado** e instala a versão nova por cima, conferindo versão, vínculo, preferências e início automático. `tools/union-world-windows/scripts/e2e-update.ps1` instala a versão A com o instalador Inno real, e prova: pacote adulterado recusado (versão e dados intactos), rollback quando a versão nova não inicia, atualização A→B preservando `device.dpapi`, `settings.json` e identidade, recuperação de atualização interrompida e desinstalação. Roda no CI (perfil limpo) e localmente.

## Privacidade

Sem captura do teclado local, coleta de senhas ou leitura silenciosa da área de transferência; sem contorno do UAC ou da tela de bloqueio; sem transmissão oculta (a sessão é sempre identificável no computador e encerrável por quem o usa). Controle remoto só com aceite a cada sessão. Tudo desligado por padrão, permissões separadas e auditoria.

## Status

| Item | Status |
|---|---|
| Vídeo H.264/VP8, até 60 quadros/s, resolução nativa, adaptação | Implementado; testado em loopback com Chrome real neste computador |
| H.264 por hardware | Implementado; **não testado** (sem hardware compatível) |
| Suporte remoto (mouse, teclado, área de transferência, arquivos) | Implementado; testado em loopback com entrada e arquivos simulados; **pendente entre máquinas físicas** |
| Avisos completo, discreto e desativado | Implementado; **conferir em máquina física** |
| Interface das Estações no CRM | Implementada; conferida em navegador com dados simulados |
| Captura WGC com plano B em GDI | Implementado; testado neste computador |
| Capturas periódicas, galeria, retenção agendada, auditoria de ICE | Implementado |
| Atualização assinada, rollback, recuperação, gestão no CRM | Implementado; teste ponta a ponta no CI |
| Authenticode | Fluxo pronto; **sem certificado** |
| TURN | Credenciais temporárias, diagnóstico e modelo Coturn prontos; **sem servidor, relay nunca testado** |
| Rede diferente, sessão bloqueada, vários monitores, consumo em PCs da empresa | **Pendente de máquinas físicas** |
