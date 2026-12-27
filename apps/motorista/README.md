# Union World (Android)

Aplicativo corporativo único do Union World, em Flutter, organizado por módulos. Hoje só o módulo **Motorista**
está disponível: jornadas, paradas por endereço, confirmação única com foto, fotos e vídeos da parada, despesas, histórico e
rastreamento GPS **somente durante a jornada** (SDK oficial do Traccar, serviço em primeiro plano). Funciona sem
internet e envia os registros depois, sem duplicar.

O pacote Android definitivo é `br.com.unionworld.app`. A pasta continua `apps/motorista`, a release
`union-motorista-app` e o arquivo `UnionMotorista.apk`, então os links do CRM seguem válidos.

### Transição do identificador antigo (até a versão 1.6.0)
A 1.7.0 não instala por cima de `br.com.unionworld.motorista_union`: o Android a trata como outro aplicativo, sem
sessão, fila, permissões ou dados do anterior. Antes de remover o antigo:
1. Encerre a jornada (no app e no Mapa de Campo do CRM não deve haver jornada em andamento).
2. Com internet, abra o app antigo e espere até **Configurações** mostrar "Nada pendente de envio."
3. Confira no Mapa de Campo que a última posição do rastreador é recente (a fila de posições do SDK não tem
   tela própria no aplicativo).
4. Desinstale o antigo, instale o novo, entre e autorize as permissões. Não mantenha os dois instalados.

## Desenvolvimento
```bash
export PATH="<flutter 3.50.4>/bin:$PATH"
cd apps/motorista
flutter pub get
flutter analyze && flutter test
```
O APK só é gerado na CI (`.github/workflows/build-motorista-apk.yml`); não é preciso SDK Android local para os testes.
`build-config.json` (URL e chave pública do Supabase) é gerado na CI a partir de `utils/supabase/info.tsx`.
Para rodar num aparelho: `flutter run --dart-define-from-file=build-config.json` com o mesmo arquivo gerado localmente.

## Estrutura (`lib/`)
- `app/`: `bootstrap` (montagem dos serviços), `routing` (catálogo de módulos e rotas), `shell` (tela de entrada,
  telas de login/bloqueio/termos, lista de módulos e conta).
- `core/`: infraestrutura compartilhada. `auth` (sessão, acesso, horário), `modules` (registro e gerenciador),
  `realtime`, `storage`, `network`, `notifications`, `updates`, `media`, `security`, `config`.
- `shared/`: tema, widgets, formatadores e utilitários sem regra de negócio.
- `modules/motorista/`: `domain`, `application`, `infrastructure`, `presentation` e `motorista_module.dart`.
- Banco: migrations `*_driver_app_native.sql`, `*_app_push_notifications.sql` e `*_driver_job_media.sql`;
  Edge `driver-evidence-sync` e `app-push-dispatch`.

Para criar um novo módulo, siga a nota "Aplicativo Union World" do Obsidian (procedimento passo a passo).

## Notificações (Firebase Cloud Messaging)
O Firebase é só o transporte; dados, login e arquivos continuam no Supabase. O registro do aparelho fica em
`core/push`, o envio na Edge `app-push-dispatch` (acionada pelo banco) e cada módulo trata o próprio aviso por
`PushAwareRuntime`. Um módulo novo avisa um usuário chamando `private.app_notify(...)` no banco.

Sem as duas configurações abaixo o aplicativo funciona normalmente, apenas sem avisos com ele fechado:
1. `google-services.json` do app Android (pacote `br.com.unionworld.app`) no segredo de repositório
   `UNION_GOOGLE_SERVICES_JSON` (nunca versionar o arquivo).
2. Chave da conta de serviço no segredo `FCM_SERVICE_ACCOUNT_JSON` das Edge Functions do Supabase.

## Versão e assinatura
- `version` no `pubspec.yaml` (nome). O código de versão é o número da execução do workflow.
- APK de teste: executar o workflow manualmente com `apk_de_teste` gera o APK assinado com a chave oficial só como
  artefato (`UnionWorld-Teste.apk`), sem publicar.
- APK oficial (publicado só por execução manual na `main` com "publicar"): assinado com a chave dos segredos `MOTORISTA_KEYSTORE_BASE64`, `MOTORISTA_STORE_PASSWORD`,
  `MOTORISTA_KEY_ALIAS` e `MOTORISTA_KEY_PASSWORD`. Nunca versionar a chave. Nas demais execuções sai um APK de piloto
  (`applicationId` com sufixo `.pilot`, assinatura de depuração).
- Publicação: release `union-motorista-app` (`UnionMotorista.apk`, `SHA256SUMS.txt`, `latest.json`). O app consulta o
  `latest.json` e avisa quando há versão nova.
