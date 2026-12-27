# Presença de ramais por eventos (Asterisk AMI)
O agente usa uma sessão AMI de leitura, local (127.0.0.1:5038), escutando ContactStatus. O envio assinado ocorre apenas quando muda o estado observado; Updated (renovação do contato) não inicia sessão. Os ramais gerenciados usam um contato por endpoint. O legado union-301 é reconciliado quando recebe um evento, para não presumir desconexão se houver mais de um contato.
Reconciliação geral na inicialização, reconexão e a cada 600 segundos. Falhas do fluxo ficam como desconhecidas; sessões não são inventadas. O heartbeat de provisionamento continua a cada 30 segundos, sem consultar a presença de todos os ramais. O painel recebe um sinal Realtime restrito à empresa e usa contador local. Os horários indicam a observação pelo Asterisk, que pode detectar perda de rede com atraso de qualificação/expiração.

## Ativação na VPS (necessária)
1. Conferir que o AMI existente escuta exclusivamente loopback e que o arquivo de configuração não será sobrescrito. Não reutilizar o usuário de recarga de filas nem ampliar suas permissões.
2. Criar uma conta dedicada em manager.conf (ou include aprovado) com segredo aleatório exclusivo:
```ini
[union-presence]
secret=<segredo aleatório de 64 caracteres>
deny=0.0.0.0/0.0.0.0
permit=127.0.0.1/255.255.255.255
read=system
write=none
eventfilter=Event: ContactStatus
```
   Proteger /etc/union-pbx-agent/presence-manager.json com proprietário root, modo 0600, conteúdo JSON com username e secret correspondentes. Não registrar segredos. Validar config e recarregar somente o manager em janela segura; não reiniciar Asterisk.
3. Copiar os arquivos revisados agent.py e extension_presence.py para /opt/union-pbx-agent/ após backup e checagem de divergências locais. Executar py_compile e teste de presença em staging. Reiniciar somente os serviços do agente (incluindo perfis habilitados), não o Asterisk.
4. Confirmar login AMI com Events: on, assinatura e admissão dos reports, ausência de consultas de contatos a cada poll, conexão/desconexão e reconciliação. Testar interrupção de AMI e rede, e presença de duas empresas. Sem essas credenciais o listener permanece inativo; a UI mostra ausência de confirmação, não inventa sessões.
5. Reversão: parar os agentes atualizados, restaurar os arquivos anteriores em janela segura, remover somente a conta AMI dedicada se necessário. Não apagar o histórico.

Limitações: máximo de 120 ramais observados por perfil; a fila em memória preserva a ordem durante falhas transitórias, mas uma parada abrupta do agente pode perder eventos; o próximo estado é reconciliado e a janela anterior não é considerada confirmada.
