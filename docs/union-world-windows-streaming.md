# Union World Windows: transmissão de tela, capturas e atualização

Documento técnico do monitoramento de telas das estações de trabalho. Status de cada item na seção final.

## Arquitetura

- **Vídeo**: WebRTC ponto a ponto entre o agente (Windows) e o navegador do CRM. Os quadros (JPEG) trafegam pelo **canal de dados** do WebRTC, em blocos de 15 000 bytes com cabeçalho de 16 bytes (`"UW" | versão | tipo | idDoQuadro | índice | total | largura | altura`). O navegador confirma cada quadro (`ack`); no máximo 2 quadros ficam em voo e a qualidade se adapta (qualidade, depois largura, depois quadros/s).
- **Sinalização**: Supabase Realtime, **só** para controle e troca de SDP/ICE, em canais privados autorizados no banco: `wsdev:<computador>` (pedido de transmissão enviado pelo banco ao agente) e `wslive:<sessão>` (oferta, resposta, ICE). Vídeo nunca passa pelo Realtime.
- **Identidade do computador**: usuário próprio no Supabase Auth com o papel Postgres `workstation_device`, sem acesso direto às tabelas; só executa RPCs liberadas (menor privilégio). A service role nunca vai para o aplicativo.
- **Autorização**: cada transmissão é uma sessão em `workstation_live_sessions`, criada por `workstation_live_request_v1` (permissão `workstations.screens.live`, política da empresa, horário, abrangência por computador, limite de sessões). O banco encerra a sessão ao perder a permissão, mudar a política, sair do horário, expirar o tempo ou revogar o computador, e avisa o agente pelo Realtime. Início e fim são auditados.
- **Capturas periódicas**: independentes do WebRTC. O agente pede reserva por RPC (`workstation_capture_authorize_v1`, que valida política, horário, intervalo, cota e monitor), envia o JPEG pela Edge Function `workstation-capture` ao bucket privado `workstation-captures`. O CRM só abre imagens por URL assinada de 60 s (`workstation-capture-access`, que audita visualização e exclusão).
- **Retenção**: capturas vencidas ou acima do limite de armazenamento da empresa são removidas a cada nova captura e a cada consulta da galeria. **Não há tarefa agendada**: arquivos de uma empresa sem nenhuma captura nova e sem consulta ficam até a próxima interação.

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

- A captura usa **GDI** (`CopyFromScreen`, vários monitores, miniatura/qualidade configuráveis, detecção de tela sem mudança). **Windows Graphics Capture / DXGI não foi implementado**; é evolução futura para menor custo de CPU.
- O vídeo é **JPEG por canal de dados**. **Não há codificação H.264/VP8 por hardware**: o ganho adaptativo vem de qualidade/largura/taxa e de não transmitir quadros sem mudança.
- O agente roda **na sessão interativa do usuário** (não é Windows Service). Um serviço (sessão 0) não consegue capturar a área de trabalho do usuário; uma arquitetura serviço + helper por sessão ficou avaliada e descartada nesta versão por exigir privilégio de administrador na instalação. Com a sessão bloqueada, a captura devolve vazio (não grava a tela de bloqueio).
- Indicador: faixa vermelha, sempre no topo, no canto da tela principal, enquanto há transmissão. O agente reporta o estado ao banco a cada 5 s; se o banco informar que a sessão acabou (política, permissão, horário, tempo ou revogação), ele encerra a transmissão e remove o indicador.

## Atualização do aplicativo

- O agente consulta `latest.json` (canal Windows, separado do Android) e só instala se a **assinatura ECDSA P-256** do manifesto for válida (chave pública embutida no aplicativo; a privada é um segredo do GitHub Actions) **e** o SHA-256 do pacote conferir. SHA-256 sozinho não prova autenticidade, por isso a assinatura cobre versão, URL, hash e tamanho.
- Só avança de versão; máximo de 3 tentativas por versão; resultado (`update_applied`/`update_failed`) vai para a auditoria e o CRM mostra a versão instalada e marca computadores desatualizados. Configurações do computador e o vínculo ficam preservados (instalação por cima, por usuário).
- A política por empresa permite desligar a atualização automática, fixar versão máxima e pedir atualização manual.
- **O instalador não tem assinatura Authenticode** (não há certificado de assinatura de código disponível). Ele não é apresentado como assinado nem pronto para distribuição irrestrita.

## Privacidade

Sem captura de teclado, senhas ou área de transferência; sem controle remoto de mouse e teclado; sem modo oculto; aviso configurável; indicador sempre visível; tudo desligado por padrão; permissões separadas; auditoria de início/fim de transmissão e de acesso a capturas.

## Status

| Item | Status |
|---|---|
| Sinalização Realtime, WebRTC por canal de dados, indicador, auto-parada, políticas, auditoria | Implementado e testado (banco local, testes automatizados, loopback WebRTC real) |
| Capturas periódicas, galeria, URLs temporárias, retenção oportunística | Implementado |
| Atualização assinada | Implementado; teste em PC físico pendente |
| TURN | Código e documentação prontos; **servidor Coturn depende de infraestrutura independente e autorização de custo** |
| Codificação por hardware, Windows Graphics Capture | Não implementado |
| Teste entre redes diferentes, sessão bloqueada, vários monitores físicos, instalação/desinstalação, consumo em PCs reais | Pendente de máquinas físicas |
