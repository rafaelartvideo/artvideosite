# Destino após tempo máximo de fila
- Recurso candidato: novo pacote fixo de voz v2 SHA-256 85cc3602a77a2882519ec91955dafd6f23c55fa48f87f071d679d9c496e13160. O agente continua aceitando o pacote v1, mas só anuncia queue-reception-v2 com o pacote novo.
- Após salvar no CRM: aviso dedicado e encerramento (padrão), encaminhar para outra fila, encaminhar para ramal provisionado, ou esperar sem limite da fila. Transferência usa aviso de encaminhamento, nunca o pedido para ligar depois.
- Os destinos são restritos à organização; ramais manuais não gerenciados são excluídos; proteção de ciclos no SQL e por chamada; alterações de destino ativo são bloqueadas no agente até remover a referência. Se destino não estiver localmente disponível, encerra com aviso.
- Sem limite não significa garantia de chamada infinita: o provedor, rede e outras regras ainda podem encerrá-la.
- Não mudar produção até testes de SQL, renderização e build. Promover SQL a migration, implantar banco, Edge Function, agente e pacote v2, UI, testar a fila de forma controlada. Nenhuma fila alterada automaticamente; salvar recepção para aplicar a configuração.
