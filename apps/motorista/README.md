# Union World (Android)

Aplicativo corporativo único do Union World, em Flutter, organizado por módulos. Hoje só o módulo **Motorista**
está disponível: jornadas, paradas por endereço, confirmação em duas etapas com foto, despesas, histórico e
rastreamento GPS **somente durante a jornada** (SDK oficial do Traccar, serviço em primeiro plano). Funciona sem
internet e envia os registros depois, sem duplicar.

A pasta continua `apps/motorista`, o pacote Android `br.com.unionworld.motorista_union`, a release `union-motorista-app`
e o arquivo `UnionMotorista.apk`: quem já instalou o app anterior atualiza por cima, e os links do CRM seguem válidos.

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
- Banco: migration `*_driver_app_native.sql`; Edge `driver-evidence-sync`.

Para criar um novo módulo, siga a nota "Aplicativo Union World" do Obsidian (procedimento passo a passo).

## Versão e assinatura
- `version` no `pubspec.yaml` (nome). O código de versão é o número da execução do workflow.
- APK oficial (só na `main`): assinado com a chave dos segredos `MOTORISTA_KEYSTORE_BASE64`, `MOTORISTA_STORE_PASSWORD`,
  `MOTORISTA_KEY_ALIAS` e `MOTORISTA_KEY_PASSWORD`. Nunca versionar a chave. Fora da `main` sai um APK de piloto
  (`applicationId` com sufixo `.pilot`, assinatura de depuração).
- Publicação: release `union-motorista-app` (`UnionMotorista.apk`, `SHA256SUMS.txt`, `latest.json`). O app consulta o
  `latest.json` e avisa quando há versão nova.
