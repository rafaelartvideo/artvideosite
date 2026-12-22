# Union Motorista (Android)

Aplicativo nativo em Flutter para o motorista do Union World: jornadas, paradas por endereço, confirmação em duas
etapas com foto, despesas, histórico e rastreamento GPS **somente durante a jornada** (SDK oficial do Traccar,
serviço em primeiro plano). Funciona sem internet e envia os registros depois, sem duplicar.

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

## Estrutura
- `lib/domain`: regras puras (etapas, agrupamento por endereço, fila).
- `lib/data`: acesso ao Supabase (`driver_api.dart`) e armazenamento local.
- `lib/application`: controlador, fila de envio, rastreamento, permissões.
- `lib/ui`: telas e tema.
- Banco: migration `*_driver_app_native.sql`; Edge `driver-evidence-sync`.

## Versão e assinatura
- `version` no `pubspec.yaml` (nome). O código de versão é o número da execução do workflow.
- APK oficial (só na `main`): assinado com a chave dos segredos `MOTORISTA_KEYSTORE_BASE64`, `MOTORISTA_STORE_PASSWORD`,
  `MOTORISTA_KEY_ALIAS` e `MOTORISTA_KEY_PASSWORD`. Nunca versionar a chave. Fora da `main` sai um APK de piloto
  (`applicationId` com sufixo `.pilot`, assinatura de depuração).
- Publicação: release `union-motorista-app` (`UnionMotorista.apk`, `SHA256SUMS.txt`, `latest.json`). O app consulta o
  `latest.json` e avisa quando há versão nova.
