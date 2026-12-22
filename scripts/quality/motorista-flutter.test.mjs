import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');

test('app do motorista é nativo e rastreia pelo SDK oficial do Traccar, só durante a jornada', () => {
  const pubspec = read('apps/motorista/pubspec.yaml');
  assert.match(pubspec, /traccar_client_sdk:/);
  assert.doesNotMatch(pubspec, /webview/i);

  const tracking = read('apps/motorista/lib/application/tracking.dart');
  assert.ok(tracking.includes('decideTracking'));
  assert.ok(tracking.includes('serverConfirmed'));
  assert.ok(tracking.includes('requestPosition'));
  // O rastreamento só liga com jornada iniciada; ao encerrar, para por completo.
  assert.match(tracking, /journey != null && journey\.started \? TrackingWish\.on : TrackingWish\.off/);
  assert.ok(tracking.includes('await port.stop()'));

  const controller = read('apps/motorista/lib/application/driver_controller.dart');
  assert.ok(controller.includes('await tracking.stopAll();'));
  assert.ok(controller.includes('tracking.preflight('));
  assert.ok(controller.includes('_purgeCaches'));

  const manifest = read('apps/motorista/android/app/src/main/AndroidManifest.xml');
  for (const permission of [
    'ACCESS_BACKGROUND_LOCATION',
    'FOREGROUND_SERVICE_LOCATION',
    'POST_NOTIFICATIONS',
    'RECEIVE_BOOT_COMPLETED',
  ]) {
    assert.ok(manifest.includes(permission), `permissão ${permission} ausente`);
  }
  assert.ok(manifest.includes('android:allowBackup="false"'));
  assert.ok(manifest.includes('Union Motorista'));
});

test('regras de operação: duas etapas, liberação para entrega e idempotência', () => {
  const rules = read('apps/motorista/lib/domain/stop_rules.dart');
  assert.ok(rules.includes('StopStep.confirmArrival'));
  assert.ok(rules.includes('StopStep.confirmOperation'));
  assert.ok(rules.includes('StopStep.notReleased'));

  const api = read('apps/motorista/lib/data/driver_api.dart');
  assert.ok(api.includes('username-auth'));
  assert.ok(api.includes('load_auth_access_v1'));
  assert.ok(api.includes('driver_advance_job_v1'));
  assert.ok(api.includes('driver_app_snapshot_v1'));

  const migration = read('supabase/migrations/20261222154518_driver_app_native.sql');
  assert.match(migration, /create or replace function public\.driver_advance_job_v1/i);
  assert.ok(migration.includes('logistics_driver_operations'));
  assert.ok(migration.includes('order_released_for_delivery'));
  assert.ok(!migration.includes('a_driver_delivery_release'), 'a trava de entrega já existe no banco; não duplicar');
  assert.match(migration, /revoke all on function public\.driver_advance_job_v1[^;]*from public,\s*anon/i);
  assert.match(migration, /security definer/i);
  assert.ok(!/\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\b/i.test(migration), 'migration deve ser aditiva');

  const evidence = read('supabase/functions/driver-evidence-sync/index.ts');
  assert.ok(evidence.includes('driver_evidence_sources_v1'));
  assert.ok(evidence.includes('logistics_evidence_order_links'));
});

test('o APK é gerado por pipeline próprio, separado do deploy do CRM e do site', () => {
  const workflow = read('.github/workflows/build-motorista-apk.yml');
  assert.ok(workflow.includes('flutter analyze'));
  assert.ok(workflow.includes('flutter test'));
  assert.ok(workflow.includes('flutter build apk --release'));
  assert.ok(workflow.includes('apksigner'));
  assert.ok(workflow.includes('platforms;android-37.0'), 'o pacote do SDK é android-37.0, não android-37');
  assert.ok(workflow.includes('MOTORISTA_KEYSTORE_BASE64'));
  assert.ok(workflow.includes('union-motorista-app'));
  assert.ok(workflow.includes('latest.json'));
  // O host Android é versionado: nada de flutter create dentro da CI.
  assert.ok(!workflow.includes('flutter create'));
  // Só o job de publicação escreve na release, e apenas a partir da main.
  assert.match(workflow, /publish:[\s\S]*if: github\.ref == 'refs\/heads\/main'[\s\S]*permissions:\s+contents: write/);
  assert.match(workflow, /^permissions:\s+contents: read/m);

  const deploy = read('.github/workflows/deploy-hostgator.yml');
  assert.ok(!deploy.includes('build-motorista-apk'), 'o deploy dos sites não pode depender do APK');
  assert.ok(!deploy.includes('flutter'));
});

test('assinatura de release nunca fica no repositório', () => {
  const gradle = read('apps/motorista/android/app/build.gradle.kts');
  assert.ok(gradle.includes('MOTORISTA_KEYSTORE_PATH'));
  assert.ok(gradle.includes('MOTORISTA_STORE_PASSWORD'));
  assert.ok(gradle.includes('applicationIdSuffix = ".pilot"'));
  assert.ok(!existsSync('apps/motorista/android/key.properties'));
  const ignore = read('apps/motorista/.gitignore') + read('apps/motorista/android/.gitignore');
  assert.ok(ignore.includes('key.properties'));
  assert.match(ignore, /\*\.jks/);
});

test('o CRM aponta para o APK da release fixa publicada pelo pipeline próprio', () => {
  const setup = read('src/features/field-tracking/presentation/DriverTraccarSetup.tsx');
  const url = 'https://github.com/rafaelartvideo/artvideosite/releases/download/union-motorista-app/UnionMotorista.apk';
  assert.ok(setup.includes(url));
  assert.ok(read('apps/motorista/lib/core/config.dart').includes('union-motorista-app'));
  assert.ok(read('apps/motorista/lib/core/config.dart').includes('UnionMotorista.apk'));
});
