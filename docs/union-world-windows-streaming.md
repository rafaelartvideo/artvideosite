# Union World Windows: transmissão de tela, capturas e atualização

Documento técnico do monitoramento de telas das estações de trabalho. Status de cada item na seção final.

## Arquitetura

- **Vídeo**: WebRTC ponto a ponto entre o agente (Windows) e o navegador do CRM.
  - **Caminho preferido: trilha de vídeo VP8** (SRTP). O navegador pede vídeo só de recepção com VP8 na oferta; se o agente encontra VP8 na oferta, adiciona uma trilha de envio e codifica os quadros BGRA com libvpx (software, `vpxmd.dll` ao lado do executável). O canal de dados `uw` continua aberto só para controle (`hello`, `stats`, `profile`, `monitor`, `bye` e o relatório `rx`).
  - **Alternativa (compatibilidade): JPEG pelo canal de dados**, quando o navegador não oferece VP8 (ou o agente é uma versão antiga). Blocos de 15 000 bytes com cabeçalho de 16 bytes (`"UW" | versão | tipo | idDoQuadro | índice | total | largura | altura`), confirmação `ack` por quadro e no máximo 2 quadros em voo.
  - **Adaptação (vídeo)**: o navegador lê `inbound-rtp` a cada 2 s e envia `{"t":"rx","loss":…,"jitter":…,"rtt":…}`. O agente reduz primeiro a taxa de bits (−25% por nível), depois a largura e por fim os quadros/s, e sobe de volta com calma. Sem relatório `rx` por 15 s a transmissão é encerrada (`stalled`).
  - **Perfis**: miniatura (≈120 kbps, 1 quadro/s, 360 px), normal (até 700 kbps, 4 quadros/s, 960 px) e tela cheia (limites da política da empresa). A tela do computador só é capturada com visualizador conectado.
  - **Codec**: **H.264 por hardware (Media Foundation) não foi implementado**; o codec é VP8 por software. A negociação já é por SDP, então H.264 pode entrar depois sem mudar o protocolo.
- **Sinalização**: Supabase Realtime, **só** para controle e troca de SDP/ICE, em canais privados autorizados no banco: `wsdev:<computador>` (pedido de transmissão enviado pelo banco ao agente) e `wslive:<sessão>` (oferta, resposta, ICE). Vídeo nunca passa pelo Realtime.
- **Identidade do computador**: usuário próprio no Supabase Auth com o papel Postgres `workstation_device`, sem acesso direto às tabelas; só executa RPCs liberadas (menor privilégio). A service role nunca vai para o aplicativo.
- **Autorização**: cada transmissão é uma sessão em `workstation_live_sessions`, criada por `workstation_live_request_v1` (permissão `workstations.screens.live`, política da empresa, horário, abrangência por computador, limite de sessões). O banco encerra a sessão ao perder a permissão, mudar a política, sair do horário, expirar o tempo ou revogar o computador, e avisa o agente pelo Realtime. Início e fim são auditados.
- **Capturas periódicas**: independentes do WebRTC. O agente pede reserva por RPC (`workstation_capture_authorize_v1`, que valida política, horário, intervalo, cota e monitor), envia o JPEG pela Edge Function `workstation-capture` ao bucket privado `workstation-captures`. O CRM só abre imagens por URL assinada de 60 s (`workstation-capture-access`, que audita visualização e exclusão).
- **Retenção**: capturas vencidas (dias de retenção da empresa), não enviadas há mais de 15 minutos ou acima do limite de armazenamento são removidas por uma **tarefa agendada independente**: `pg_cron` (`workstations-capture-retention`, a cada 15 minutos) chama `private.ws_retention_tick_v1()`, que só dispara a Edge Function `workstation-capture-retention` (via `pg_net`) quando `workstation_retention_orgs_v1` encontra empresas com algo a limpar. A função não usa JWT: autentica por um segredo de 64 caracteres gerado no banco (`private.workstation_retention_worker`, sem acesso para nenhum papel de API), conferido por `workstation_retention_token_ok_v1`. Apaga do Storage e **só depois** remove as linhas (falha no Storage mantém as linhas marcadas e a próxima rodada tenta de novo). A limpeza oportunista a cada captura e a cada consulta da galeria continua existindo.
- **Auditoria de ICE/TURN**: cada emissão de credenciais pela `workstation-live-ice` grava `live.ice_issued` (papel visualizador/computador, se o TURN estava ligado; nunca a credencial nem os endereços), no máximo 16 por sessão. O teste de conectividade das configurações grava `stream.ice_tested`, no máximo 20 por empresa por hora.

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

1. Use um servidor **independente** com IP público (VPS própria, máquina da empresa com porta aberta, etc.). **Não instale na VPS do PABX/Asterisk.** Esta entrega não contrata nem altera infraestrutura; o servidor TURN é um custo à parte que depende de autorização do responsável.
2. Copie `tools/union-world-windows/coturn/turnserver.conf.example` para `turnserver.conf`, preencha IP, domínio, segredo e certificado (Let's Encrypt).
3. Libere no firewall: `3478` (UDP e TCP), `5349` (TCP), e `49160–49200` (UDP).
4. `docker compose up -d` no diretório `tools/union-world-windows/coturn/`.
5. Cadastre os três segredos na Edge Function e faça o novo deploy se mudar o código.
6. No CRM: Configurações → Transmissão → ligar TURN → **Testar conectividade** (mostra STUN, emissão de credencial e candidatos `host`, `srflx` e `relay`). Abra uma transmissão entre redes diferentes e confira o indicador “Via servidor TURN (relay)”.

## Captura no Windows e serviço do Windows

- **Captura principal: Windows Graphics Capture (WGC)**, com Direct3D 11 (Vortice) e leitura direta da textura mapeada: só entrega quadro quando a tela muda, inclui o cursor, reduz na CPU para a largura pedida e reaproveita o resultado enquanto a tela e a largura não mudam. **GDI** (`CopyFromScreen`) é só o plano B: se o WGC não existir ou falhar três vezes seguidas, o GDI assume e o Diagnóstico mostra o método realmente usado.
- A sessão WGC de cada monitor existe **só enquanto há consumo** (transmissão ou captura agendada) e é encerrada após ~6 s sem uso, ao fim da transmissão, ao bloquear a sessão ou trocar de usuário. Sem visualizador e sem captura autorizada nada é capturado. Enquanto a sessão existe o Windows mostra a borda de captura (indicação adicional ao indicador do Union World).
- Monitor escolhido pelo visualizador (`monitor`), trocável durante a transmissão. Sessão bloqueada, UAC ou tela segura: a captura devolve vazio (não grava a tela de bloqueio).
- **Autoteste**: `UnionWorld-Agent.exe --self-test` captura o monitor principal, codifica quadros VP8 e grava `self-test.json` na pasta de dados (método, monitores, ms por quadro). Não usa rede nem vínculo.
- O agente roda **na sessão interativa do usuário** (não é Windows Service). Um serviço (sessão 0) não consegue capturar a área de trabalho do usuário; serviço + helper por sessão exigiria privilégio de administrador. Ao suspender, desconectar ou sair da sessão, a transmissão é encerrada.
- Indicador: faixa vermelha, sempre no topo, no canto da tela principal, enquanto há transmissão. O agente reporta o estado ao banco a cada 5 s; se o banco informar que a sessão acabou (política, permissão, horário, tempo ou revogação), ele encerra a transmissão e remove o indicador.

### Desempenho medido (loopback neste computador de desenvolvimento, 8 núcleos, 2 monitores)

Captura WGC + codificação VP8 (tela de trabalho com pouca mudança; `CaptureTests.Medicao_de_desempenho_por_resolucao_fps_e_monitor`):

| Largura / quadros por s | CPU (% de 1 núcleo) | ms por quadro |
|---|---|---|
| 640 px / 5 | 7 | 12–16 |
| 960 px / 10 | 9–13 | 9–15 |
| 1280 px / 10 | 14–24 | 15–23 |
| 1280 px / 15 | 21–30 | 14–22 |
| 1920 px / 15 | 53–75 | 39–55 |

Em transmissão real a Chrome decodificou 46 quadros 1280×720 sem perda (`BrowserHarness`). O pico de memória do processo de teste ficou entre 125 e 240 MB. **Isto é loopback no mesmo computador e tela quase parada: não representa a rede entre máquinas físicas nem tela em movimento.** 1920 px por software é pesado: o limite padrão de largura é 1280.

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

`tools/union-world-windows/scripts/e2e-update.ps1` instala a versão A com o instalador Inno real, e prova: pacote adulterado recusado (versão e dados intactos), rollback quando a versão nova não inicia, atualização A→B preservando `device.dpapi`, `settings.json` e identidade, recuperação de atualização interrompida e desinstalação. Roda no CI (perfil limpo) e localmente.

## Privacidade

Sem captura de teclado, senhas ou área de transferência; sem controle remoto de mouse e teclado; sem modo oculto; aviso configurável; indicador sempre visível; tudo desligado por padrão; permissões separadas; auditoria de início/fim de transmissão e de acesso a capturas.

## Status

| Item | Status |
|---|---|
| Sinalização Realtime, WebRTC, indicador, auto-parada, políticas, auditoria | Implementado e testado (banco local, testes automatizados, loopback WebRTC real) |
| Vídeo VP8 por trilha WebRTC, adaptação por relatório do navegador, JPEG como alternativa | Implementado; testado em loopback com Chrome real neste computador |
| Captura WGC com plano B em GDI, sessão só com consumo | Implementado; testado neste computador (2 monitores) |
| H.264 / aceleração por hardware | **Não implementado** (VP8 por software) |
| Capturas periódicas, galeria, URLs temporárias | Implementado |
| Limpeza agendada de capturas (pg_cron + Edge Function) | Implementado (aplicação em produção depois do merge) |
| Auditoria e limite da emissão ICE/TURN | Implementado (aplicação em produção depois do merge) |
| Atualização assinada, modos, janela, pausa, liberação gradual, rollback, recuperação | Implementado; teste ponta a ponta real neste computador |
| Gestão de atualizações no CRM | Implementado |
| Aplicativo WinUI (bandeja, configurações, atualizações, sobre, diagnóstico, desvinculação) | Implementado; build e execução testados neste computador |
| Authenticode | Fluxo pronto; **sem certificado** |
| TURN | Código e documentação prontos; **servidor Coturn depende de infraestrutura independente e autorização de custo** |
| Teste entre redes diferentes, sessão bloqueada, vários monitores físicos, instalação/desinstalação e consumo em PCs da empresa, atualização a partir da 0.1.8 instalada | **Pendente de máquinas físicas** |
