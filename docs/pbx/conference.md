
# Conferência telefônica — base nativa, primeira etapa

Asterisk 22: ConfBridge mixa o áudio no servidor. Não confundir conferência
com transferência SIP REFER. A fase de teste não muda o telefone do CRM,
os arquivos de configuração, os contextos, as filas, o SIP nem os troncos.

## Homologação interna (root, somente participantes cientes)

Instalar `conference_lab.py` ao lado do agente vigente após aprovação dos
testes. Executar com o UUID do perfil isolado; não usar perfil legado.
O comando preview não inicia chamadas.

```sh
python3 /opt/union-pbx-agent/conference_lab.py --profile <uuid> preview
python3 /opt/union-pbx-agent/conference_lab.py --profile <uuid> start --ramal 301 --ramal 302 --apply
python3 /opt/union-pbx-agent/conference_lab.py --profile <uuid> status --room <sala-retornada>
python3 /opt/union-pbx-agent/conference_lab.py --profile <uuid> invite --room <sala-retornada> --ramal 303 --apply
python3 /opt/union-pbx-agent/conference_lab.py --profile <uuid> status --room <sala-retornada>
```

Escolher ramais gerenciados disponíveis de acordo com preview. Atender as
duas chamadas iniciais e, após confirmar a entrada de ambos, convidar o
terceiro. Testar ouvir/falar dos três lados. `mute`, `unmute` e `kick`
recebem --room, --ramal e --apply; status confirma a composição após cada
ação. Os participantes desligam normalmente para sair.

O piloto é restrito a 4 tentativas por sala, incluindo os dois primeiros
ramais; não rediscagem automática em caso de resposta incerta. Não há
discagem externa, reinício ou abertura de porta AMI. O arquivo de estado
privado vincula sala, empresa, ramais/endereços e execução do Asterisk.
Comandos somente locais, sem canal arbitrário fornecido pelo usuário.

## Fases restantes (não ativadas por este PR)

- Conciliação de canais de uma ligação existente: autenticar operador e
  ramal, resolver SIP Call-ID local, validar Uniqueid, Linkedid e BridgeId,
  conferir os dois participantes, evitar redirecionar canal de outra empresa.
  Provar o tratamento de falha parcial, desligamento durante convite e
  recuperação de uma chamada original antes de permitir merge em produção.
- Canal de controle assinado e isolado, proteção contra repetição,
  estados observados/confirmados por eventos do Asterisk. Nenhum AMI ou
  identificador de canal bruto acessível ao navegador.
- Interface compartilhada de telefone completo e mini telefone: adicionar
  participante, consultar em particular, mesclar, lista de participantes e
  controles individuais, estados de convite, recusa e desconexão.
- Convite externo sempre pela admissão de capacidade, permissões e roteamento
  existentes, sem discagem direta de troncos. Histórico e gravação de
  conferência precisam ser integrados à política da organização; não
  pressupor que a gravação de uma ligação comum cobre o ConfBridge.
- Homologar operação com mobile/tablet, duas chamadas concorrentes e fila;
  manter botão de conferência oculto até os controles e capacidades estarem
  confirmados.

Referência: documentação do Asterisk 22 ConfBridge e comandos CLI.
https://docs.asterisk.org/Asterisk_22_Documentation/API_Documentation/Dialplan_Applications/ConfBridge/
https://docs.asterisk.org/Configuration/Applications/Conferencing-Applications/ConfBridge/ConfBridge-CLI-Commands/
