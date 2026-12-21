# Histórico de conexões dos ramais

O histórico é independente do login do CRM, das filas e do registro de chamadas.
O agente observa os contatos PJSIP em seu ciclo assinado existente (normalmente a cada 30 segundos, além do tempo de processamento). Contatos alcançáveis são contabilizados; contatos sem qualificação ou sem confirmação são exibidos como desconhecidos. Quando a coleta fica interrompida por mais de 120 segundos, a sessão é limitada à última confirmação; o sistema não inventa logout nem contabiliza o intervalo perdido. A conexão inicial é a primeira observação, não necessariamente o instante do REGISTER. Não há reconstrução de sessões anteriores à ativação.

A sessão registra a empresa, ramal, número e funcionário vinculados no momento da observação. Trocas de funcionário encerram a atribuição anterior sem misturar durações. O RPC de leitura respeita o escopo da empresa e as permissões de cadastro ou PABX; o de escrita é exclusivo do service_role após validação da assinatura e sequência do agente. O payload contém apenas identificadores e estado, nunca URI SIP ou credenciais. Há limite de 120 ramais por coleta; se a lista ou o payload exceder o limite, a coleta é omitida sem interromper o provisionamento.

## Publicação

1. Aplicar a migração e publicar a Edge Function union-pbx-agent preservando sua autenticação por assinatura.
2. Na VPS, conferir a versão instalada de /opt/union-pbx-agent/agent.py e reconciliar mudanças locais com o commit revisado; salvar backup. Executar python3 -m py_compile no arquivo novo e python3 -m unittest test_extension_presence em staging.
3. Instalar somente o agente revisado; reiniciar os serviços union-pbx-agent habilitados (inclusive perfis por empresa) em janela segura. Não recarregar nem reiniciar o Asterisk para esta funcionalidade.
4. Verificar se o agente continua assinando os polls, e se a tela passa de Sem confirmação para o estado observado. Testar conexão, ocupação, desconexão e perda de telemetria e conferir a mesma sessão no cadastro e no dashboard.
5. Em caso de regressão, restaurar o agente anterior; ausência de observações fica marcada como sem confirmação. A migração é aditiva e não exige apagar sessões.

