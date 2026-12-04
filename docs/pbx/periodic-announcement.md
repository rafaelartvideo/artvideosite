# Aviso periódico
- Preferência por fila, ligada por padrão; não altera música, boas-vindas, espera inicial, ocupados ou encerramento.
- Agente antigo não recebe preferência desativada; alteração exige capacidade assinada recente.
- Prévia privada por empresa e voz, publicada pelo agente com assinatura Ed25519 e SHA-256 do WAV real, incluindo o suplemento instalado. Sem upload no navegador.
- Validar candidato SQL e testes antes de promover; implantar migração, Edge e agente coordenadamente. Rodar publish_queue_periodic_previews.py --profile UUID na VPS para publicar as duas vozes. Nunca reiniciar o Asterisk durante chamadas.

- Sequência ordenada, sem duplicatas, com os avisos realmente publicados: gravação periódica e aguarde atendimento quando são diferentes. O Asterisk repete nativamente a lista; parar após o último requer uma implementação por chamada diferente, ainda não suportada. Não usar reentrada na fila para simular esse comportamento. Novos avisos precisam ser gravados, revisados e incluídos no catálogo/pacote verificado.
