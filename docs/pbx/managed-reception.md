# Recepção de fila gerenciada (candidata)
- A recepção local já instalada permanece até que um gestor salve explicitamente a configuração.
- Uma fila pode tocar normalmente ou atender e tocar música padrão, com avisos de entrada, periódicos e de encerramento.
- Somente membro direto ativo da plataforma com pbx.manage na plataforma e empresa pode liberar um aviso para a recepção. O cliente pode escolher os áudios liberados, nunca criar a liberação. Áudios já publicados são imutáveis e protegidos contra exclusão.
- O módulo de menus genéricos continua separado: uploads antigos de URA não são automaticamente liberados como boas-vindas da fila. Para bloquear qualquer locução personalizada inclusive em menus, falta montagem de menu autenticada no servidor e desativação do upload genérico pelo cliente.
- Sem cobrança automática: a liberação é o controle de entrega do serviço comercial.
- A biblioteca compartilhada exige armazenamento/licença verificados; neste estágio a Union publica por empresa. Sem catálogo global, sem música personalizada, sem avisos de transferência ou feriado exclusivo.
- Ordem de implantação: validar SQL e testes de RLS em ambiente descartável, gerar migration, aplicar migration, publicar Edge Function, atualizar agente com pins e procedimento de rollback, validar capacidade, testar uma fila isolada, só então publicar interface. Não aplicar o SQL candidato diretamente em produção.
- Testar dois tenants com o mesmo número 850, áudio não liberado, membro de tenant não podendo publicar, erro de upload, versão antiga do agente, configuração ausente preservando recepção local, rejeição durante chamada ativa, retorno do modo toque, música/áudio real, sinalização e gravação.
