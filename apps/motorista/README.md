# Motorista Union (Flutter / Android)

Aplicativo nativo para o portal Motorista Union, sem WebView. A jornada é a página principal: coletas e entregas compartilham a ordem do roteiro, com navegação externa, identificação do equipamento, foto da etiqueta, confirmação com evidência fotográfica, despesas, veículo e histórico. Login usa a Edge Function existente e o acesso, os termos e as mutações seguem o Supabase do CRM.

## GPS e privacidade

O app usa o SDK oficial Apache 2.0 `traccar_client_sdk` (1.1.5). A gestão deve vincular à jornada um **Traccar Client dedicado ao motorista**. No primeiro uso, informe o Device Identifier gerado em Mapa de Campo > Frota > motorista > Traccar Client; ele fica no armazenamento seguro do Android, separado por usuário, empresa e rastreador. Só um identificador que corresponda à jornada e ao motorista passa pela RPC de verificação. Pare o Traccar Client externo para não ter dois serviços usando o mesmo identificador.

Ao pressionar Iniciar jornada, o app solicita uma posição única para testar a conexão (sem armazenar coordenadas pré-jornada no CRM); após confirmação no servidor, inicia o serviço de segundo plano. Enquanto houver uma jornada confirmada, o SDK mantém a notificação visível e usa o buffer de posições para falhas de conexão. O app desliga o serviço ao encerrar/sair ou quando confirma no servidor que não existe jornada ativa. O encerramento e as confirmações de coleta/entrega exigem conexão. A comunicação com um aparelho offline ou cujo processo foi encerrado não é instantânea: o banco de dados continua rejeitando posições fora dos intervalos de jornada, e o app verifica o estado ao retornar. O GPS não precisa ser habilitado continuamente nem separado em outro aplicativo.

## Build Android

Requisitos: Flutter 3.47.9, Dart 3.13, Java 21, Android SDK 37. A CI gera o host Android a partir do template Flutter, preservando os arquivos de aplicação, aplica as versões Gradle/Kotlin necessárias ao SDK e roda análise/testes antes de criar o APK. O aplicativo web e o deploy HostGator são independentes.

```bash
cd apps/motorista
flutter create --platforms=android --org br.com.unionworld --project-name motorista_union --no-pub .
rm -f test/widget_test.dart
python tool/configure_android.py
flutter pub get
flutter analyze
flutter test
flutter build apk --release --dart-define-from-file=build-config.json
```

Sem chave de distribuição, o APK de **piloto** usa o ID `br.com.unionworld.motorista_union.pilot`, assinatura de teste e é disponibilizado como artefato da Action. Não é uma versão para distribuir amplamente: reinstalação pode ser necessária entre builds. Para assinatura permanente, configure os secrets `MOTORISTA_KEYSTORE_BASE64`, `MOTORISTA_STORE_PASSWORD`, `MOTORISTA_KEY_ALIAS` e `MOTORISTA_KEY_PASSWORD`. A build assinada usa ID `br.com.unionworld.motorista_union`. Nenhuma chave privada deve ser commitada. Verifique em um celular real permissões, tela bloqueada, perda de rede, fechamento de jornada e instalação/atualização antes da distribuição geral.
