import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');

test('app do motorista é nativo e rastreia pelo SDK oficial do Traccar, só durante a jornada', () => {
  const pubspec = read('apps/motorista/pubspec.yaml');
  assert.match(pubspec, /traccar_client_sdk:/);
  assert.doesNotMatch(pubspec, /webview/i);

  const tracking = read('apps/motorista/lib/modules/motorista/application/tracking.dart');
  assert.ok(tracking.includes('decideTracking'));
  assert.ok(tracking.includes('serverConfirmed'));
  assert.ok(tracking.includes('requestPosition'));
  // O rastreamento só liga com jornada iniciada; ao encerrar, para por completo.
  assert.match(tracking, /journey != null && journey\.started \? TrackingWish\.on : TrackingWish\.off/);
  assert.ok(tracking.includes('await port.stop()'));

  const controller = read('apps/motorista/lib/modules/motorista/application/motorista_controller.dart');
  assert.ok(controller.includes('await tracking.stopAll();'));
  // Início: posição atual do aparelho → servidor inicia → só então o rastreamento contínuo.
  assert.ok(controller.includes('location.fresh('));
  assert.ok(controller.indexOf('location.fresh(') < controller.indexOf('backend.startJourney('));
  assert.ok(read('apps/motorista/lib/modules/motorista/infrastructure/driver_api.dart').includes('driver_start_journey_v1'));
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
  assert.ok(manifest.includes('android:label="Union World"'));
  // applicationId preservado: quem já instalou o app atualiza por cima.
  assert.ok(read('apps/motorista/android/app/build.gradle.kts').includes('applicationId = "br.com.unionworld.app"'));
});

test('regras de operação: confirmação única, liberação para entrega e idempotência', () => {
  const rules = read('apps/motorista/lib/modules/motorista/domain/stop_rules.dart');
  assert.ok(!rules.includes('StopStep.confirmArrival'));
  assert.ok(rules.includes('StopStep.confirmOperation'));
  assert.ok(rules.includes('StopStep.notReleased'));

  const api = read('apps/motorista/lib/modules/motorista/infrastructure/driver_api.dart');
  const auth = read('apps/motorista/lib/core/auth/auth_backend.dart');
  assert.ok(auth.includes('username-auth'));
  assert.ok(auth.includes('load_auth_access_v1'));
  assert.ok(api.includes('driver_advance_job_v1'));
  assert.ok(api.includes('driver_app_snapshot_v2'), 'a v1 fica para as versões publicadas');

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
  assert.ok(read('apps/motorista/lib/core/config/app_config.dart').includes('union-motorista-app'));
  assert.ok(read('apps/motorista/lib/core/config/app_config.dart').includes('UnionMotorista.apk'));
});

test('arquitetura modular: núcleo compartilhado, módulo Motorista isolado e módulos futuros invisíveis', () => {
  const root = 'apps/motorista/lib';
  for (const dir of ['app/bootstrap', 'app/routing', 'app/shell', 'core/auth', 'core/modules', 'core/realtime', 'core/storage', 'core/updates', 'shared/widgets', 'shared/theme', 'modules/motorista/domain', 'modules/motorista/application', 'modules/motorista/infrastructure', 'modules/motorista/presentation']) {
    assert.ok(existsSync(`${root}/${dir}`), `pasta ${dir} ausente`);
  }
  // Só o Motorista está implementado; os demais ficam planejados (sem tela, sem inicialização).
  const catalog = read(`${root}/app/routing/module_catalog.dart`);
  assert.ok(catalog.includes('motoristaModule('));
  for (const id of ['tecnico', 'atendimentos', 'ordens_servico', 'estoque', 'vendas', 'financeiro', 'gestao', 'agenda']) {
    assert.ok(catalog.includes(`plannedModule(id: '${id}'`), `módulo ${id} não registrado como planejado`);
  }
  assert.ok(!existsSync(`${root}/modules/tecnico`) && !existsSync(`${root}/modules/financeiro`), 'módulo futuro não pode ter tela agora');

  // A sessão é única e central; nenhum módulo cria cliente, login ou sessão próprios.
  const session = read(`${root}/core/auth/session_controller.dart`);
  assert.ok(session.includes('switchOrganization'));
  assert.ok(session.includes('listenAccessChanges'));
  assert.ok(session.includes('accessRecheckInterval'));
  const module = read(`${root}/core/modules/app_module.dart`);
  for (const field of ['id', 'name', 'icon', 'initialRoute', 'requiredPermissions', 'requiredOrgModules', 'state']) {
    assert.ok(module.includes(`this.${field}`) || module.includes(`required this.${field}`), `AppModule.${field} ausente`);
  }
  const motorista = read(`${root}/modules/motorista/motorista_module.dart`);
  assert.ok(motorista.includes("requiredPermissions: const {'field_tracking.share'}"));
  assert.ok(motorista.includes("requiredOrgModules: const {'field_tracking'}"));
  assert.ok(motorista.includes('background: true'));

  // A permissão de GPS e o SDK de rastreamento só existem dentro do módulo.
  const outside = ['app', 'core', 'shared'].flatMap((d) => listDart(`${root}/${d}`));
  for (const file of outside) {
    const source = read(file);
    assert.ok(!source.includes('traccar_client_sdk'), `${file} não pode conhecer o SDK de rastreamento`);
    assert.ok(!source.includes('permission_handler'), `${file} não pode pedir permissões de GPS`);
    assert.ok(!source.includes('geolocator'), `${file} não pode usar o GPS`);
  }
  // Credenciais privilegiadas nunca entram no aplicativo.
  for (const file of listDart(root)) assert.ok(!/service_role|SERVICE_ROLE/.test(read(file)), `${file} cita service_role`);
});

test('atualização por cima do APK já distribuído: pacote, certificado e versionCode conferidos no pipeline', () => {
  const workflow = read('.github/workflows/build-motorista-apk.yml');
  assert.ok(workflow.includes('br.com.unionworld.app'));
  assert.ok(workflow.includes('Conferir atualização por cima da versão publicada'));
  assert.ok(workflow.includes('certificate SHA-256 digest'));
  assert.ok(workflow.includes('verify --verbose --print-certs "$1"'), 'sem --verbose o apksigner não imprime o certificado do v2');
  assert.ok(workflow.includes('versionCode'));
  assert.ok(workflow.includes('--build-number='));
  // Distribuição preservada: mesma release e mesmo nome de arquivo do CRM.
  assert.ok(workflow.includes('RELEASE_TAG: union-motorista-app'));
  assert.ok(workflow.includes('UnionMotorista.apk'));
  assert.ok(read('apps/motorista/pubspec.yaml').includes('name: motorista_union'));
});

test('identidade Union World: símbolo oficial, sem logo da ArtVideo, logos das empresas só depois do login', () => {
  const app = 'apps/motorista';
  assert.ok(!existsSync(`${app}/assets/brand/logo.png`), 'o logo antigo (ArtVideo) não pode voltar');
  assert.ok(existsSync(`${app}/assets/brand/symbol.png`));
  assert.ok(existsSync(`${app}/assets/brand/logo_full.png`));
  assert.ok(read(`${app}/android/app/src/main/AndroidManifest.xml`).includes('android:label="Union World"'));
  for (const file of listDart(`${app}/lib`)) {
    assert.ok(!read(file).includes('assets/brand/logo.png'), `${file} usa o logo antigo`);
  }
  // Login e abertura usam a marca do Union World; a empresa só aparece depois do login.
  assert.ok(read(`${app}/lib/app/shell/gate_screens.dart`).includes('UnionFullLogo'));
  assert.ok(read(`${app}/lib/app/shell/startup_splash.dart`).includes('MediaQuery.disableAnimationsOf'));
  assert.ok(read(`${app}/lib/core/auth/session_controller.dart`).includes('branding?.clear()'));
  const migration = readdirSync('supabase/migrations').find((f) => f.endsWith('_app_organization_branding.sql'));
  assert.ok(migration, 'migration da RPC de logos ausente');
  const sql = read(`supabase/migrations/${migration}`);
  assert.ok(sql.includes('security definer') && sql.includes("set search_path = ''"));
  assert.ok(sql.includes('private.can_access_organization'));
  assert.ok(sql.includes("'public-assets'"));
  assert.ok(sql.includes('revoke all on function public.app_organization_branding_v1() from public, anon'));
});

test('atualizador integrado: SHA-256, pacote e assinatura conferidos; jornada não impede instalar', () => {
  const app = 'apps/motorista';
  const controller = read(`${app}/lib/core/updates/update_controller.dart`);
  assert.ok(controller.includes('sha256'));
  assert.ok(controller.includes('signatureMatches'));
  assert.ok(controller.includes('info.package != appPackage'));
  assert.ok(controller.includes('beforeInstall'), 'grava os dados antes de abrir o instalador');
  assert.ok(controller.includes('installedBuild'), 'a comparação é por versionCode');
  // A confirmação da instalação é do Android: nada de instalação silenciosa.
  const kotlin = read(`${app}/android/app/src/main/kotlin/br/com/unionworld/app/MainActivity.kt`);
  assert.ok(kotlin.includes('ACTION_VIEW') && kotlin.includes('application/vnd.android.package-archive'));
  assert.ok(kotlin.includes('canRequestPackageInstalls') && kotlin.includes('ACTION_MANAGE_UNKNOWN_APP_SOURCES'));
  assert.ok(!kotlin.includes('PackageInstaller.Session'), 'sem instalação silenciosa');
  const manifest = read(`${app}/android/app/src/main/AndroidManifest.xml`);
  assert.ok(manifest.includes('REQUEST_INSTALL_PACKAGES'));
  assert.ok(manifest.includes('android:exported="false"'));
  assert.ok(read(`${app}/android/app/src/main/res/xml/file_paths.xml`).includes('cache-path'));
  // A jornada ativa só gera um aviso; o shell mostra "Sobre o aplicativo".
  assert.ok(!/installBlocker|updateBlocker/.test(controller + read(`${app}/lib/modules/motorista/application/motorista_controller.dart`)));
  assert.ok(read(`${app}/lib/shared/widgets/about_page.dart`).includes('Verificar atualizações'));
});

test('publicação automática: latest.json v2 com histórico, política remota e texto da release', () => {
  const workflow = read('.github/workflows/build-motorista-apk.yml');
  assert.ok(workflow.includes('scripts/app-release/build-latest-json.mjs'));
  assert.ok(workflow.includes('--previous'), 'o histórico vem do latest.json já publicado');
  assert.ok(workflow.includes('somente_politica') && workflow.includes('--mode policy'));
  assert.ok(workflow.includes('--notes-file output/release-body.md'));
  // O latest.json só é enviado depois dos APKs.
  assert.ok(workflow.indexOf('output/latest.json --clobber') > workflow.indexOf('"${FILES[@]}" --clobber'));
  assert.ok(existsSync('apps/motorista/CHANGELOG.md') && existsSync('apps/motorista/update-policy.json'));
  assert.equal(JSON.parse(read('apps/motorista/update-policy.json')).mandatory, false);
});

test('GPS integrado: início sem rastreador externo, migration aditiva e restrita', () => {
  const sql = read('supabase/migrations/20261224180000_driver_integrated_gps.sql');
  assert.ok(sql.includes('create or replace function public.driver_start_journey_v1'));
  assert.ok(sql.includes("e.profile_id=uid"), 'só o motorista da própria jornada inicia');
  assert.match(sql, /revoke all on function public\.driver_start_journey_v1[^;]*from public,anon/);
  for (const table of ['logistics_tracking_settings', 'logistics_driver_device_status']) {
    assert.ok(sql.includes(`alter table public.${table} enable row level security`));
    assert.ok(sql.includes(`revoke all on table public.${table} from public,anon,authenticated`));
  }
  assert.ok(!/\bdrop\s+table\b(?![^\n]*--)|\btruncate\b/i.test(sql.replace(/^\s*--.*$/gm, '')), 'migration deve ser aditiva');
});

test('botões com ícone à direita e sem ligação para o cliente', () => {
  for (const file of listDart('apps/motorista/lib')) {
    assert.ok(!/(Filled|Outlined|Text|Elevated)Button\.icon\(/.test(read(file)), `${file}: use ActionButton`);
    assert.ok(!read(file).includes('callPhone'), `${file}: ligação para o cliente está desativada`);
  }
});

test('push no núcleo: nenhum módulo é conhecido pelo núcleo e a credencial de envio fica só no servidor', () => {
  const root = 'apps/motorista/lib';
  for (const file of listDart(`${root}/core`)) {
    const source = read(file);
    assert.ok(!source.includes('package:motorista_union/modules/'), `${file} não pode depender de um módulo`);
    if (!file.includes('/core/push/')) assert.ok(!/package:firebase_/.test(source), `${file}: Firebase só em core/push`);
  }
  for (const file of listDart(root)) assert.ok(!/private_key|service_account|FCM_SERVICE/i.test(read(file)), `${file} cita credencial de envio`);
  assert.ok(read('apps/motorista/android/.gitignore').includes('/app/google-services.json'));
  const workflow = read('.github/workflows/build-motorista-apk.yml');
  assert.ok(workflow.includes('GOOGLE_SERVICES_JSON: ${{ secrets.UNION_GOOGLE_SERVICES_JSON }}'));
  assert.doesNotMatch(workflow, /MOTORISTA_GOOGLE_SERVICES_JSON/);
  assert.ok(workflow.includes('rm -f android/app/google-services.json'));
  const boot = read('apps/motorista/android/app/src/main/kotlin/br/com/unionworld/app/BootReceiver.kt');
  assert.ok(boot.includes('store/tracking_intent.json'), 'o lembrete pós-reinício lê o mesmo arquivo que o app grava');
  const worker = read('supabase/functions/app-push-dispatch/index.ts');
  assert.ok(worker.includes('app_push_worker_check_v1') && worker.includes('FCM_SERVICE_ACCOUNT_JSON'));
});

test('avisos e mídias do motorista: tabelas fechadas, funções restritas e migrations aditivas', () => {
  const push = read('supabase/migrations/20261225130000_app_push_notifications.sql');
  for (const table of ['app_push_installations', 'app_push_preferences', 'app_notifications', 'app_notification_deliveries']) {
    assert.ok(push.includes(`alter table public.${table} enable row level security`), `${table} sem RLS`);
  }
  const media = read('supabase/migrations/20261225131000_driver_job_media.sql');
  assert.ok(media.includes('private.owns_logistics_shift'), 'só a jornada aberta do próprio motorista');
  assert.match(media, /revoke all on function public\.driver_job_media_v1\(uuid, uuid\) from public, anon/);
  assert.ok(media.includes("types.kind <> 'payment_proof' or a.uploaded_by"), 'comprovante só de quem enviou');
  for (const sql of [push, media]) {
    assert.ok(!/\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b/i.test(sql.replace(/^\s*--.*$/gm, '')), 'migration deve ser aditiva');
  }
});

test('comprovantes e histórico do motorista: migration aditiva, bucket privado e sem edição', () => {
  const sql = read('supabase/migrations/20261227210000_driver_expense_receipts_and_history.sql').replace(/\r\n/g, '\n');
  const code = sql.replace(/^\s*--.*$/gm, '');
  assert.ok(!/\bdrop\b|\btruncate\b|\bdelete\s+from\b/i.test(code), 'migration deve ser aditiva');
  assert.ok(code.includes("'logistics-expense-receipts', 'logistics-expense-receipts', false"), 'bucket privado');
  for (const guard of ['read_guard', 'insert_guard', 'no_overwrite', 'no_delete', 'no_anon']) {
    assert.ok(code.includes(`create policy driver_receipts_${guard} on storage.objects as restrictive`), guard);
  }
  assert.ok(code.includes('create unique index if not exists logistics_expenses_receipt_path'), 'um arquivo por despesa');
  for (const fn of ['driver_add_expense_v2', 'driver_history_extras_v1']) {
    assert.match(code, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon`));
  }
  // Depois de encerrada a jornada, o motorista só lê o que ele mesmo enviou.
  assert.ok(code.includes("split_part(p_name, '/', 3) = (select auth.uid())::text"));
  assert.ok(code.includes('(not p_write and (private.can_read_linked_logistics_evidence(p_name) or private.driver_owns_closed_evidence(p_name)))'));
});

function listDart(dir) {
  return readdirSync(dir, {withFileTypes: true}).flatMap((e) =>
    e.isDirectory() ? listDart(`${dir}/${e.name}`) : e.name.endsWith('.dart') ? [`${dir}/${e.name}`] : []);
}

test('identificador definitivo br.com.unionworld.app; o antigo só aparece na troca única do pipeline', () => {
  const app = 'apps/motorista';
  const gradle = read(`${app}/android/app/build.gradle.kts`);
  assert.ok(gradle.includes('namespace = "br.com.unionworld.app"'));
  assert.ok(gradle.includes('applicationId = "br.com.unionworld.app"'));
  assert.ok(read(`${app}/lib/core/config/app_config.dart`).includes("const appPackage = 'br.com.unionworld.app';"));
  for (const name of ['MainActivity', 'BootReceiver', 'NotificationChannels']) {
    assert.ok(read(`${app}/android/app/src/main/kotlin/br/com/unionworld/app/${name}.kt`).startsWith('package br.com.unionworld.app'));
  }
  assert.ok(!gradle.includes('motorista_union'));

  const workflow = read('.github/workflows/build-motorista-apk.yml');
  assert.ok(workflow.includes('[ "$OLD_PKG" = "br.com.unionworld.motorista_union" ] && [ "$NEW_PKG" = "br.com.unionworld.app" ]'));
  // Certificado e versionCode continuam obrigatórios também na troca.
  assert.ok(workflow.includes('[ "$NEW_CERT" = "$OLD_CERT" ]'));
  assert.ok(workflow.includes('[ "$NEW_CODE" -gt "$OLD_CODE" ]'));
});

test('APK de teste assinado sai só como artefato e nunca publica a release', () => {
  const workflow = read('.github/workflows/build-motorista-apk.yml').replace(/\r\n/g, '\n');
  assert.ok(workflow.includes('apk_de_teste:'));
  assert.ok(workflow.includes('BASE=UnionWorld-Teste'));
  const publish = workflow.slice(workflow.indexOf('\n  publish:'), workflow.indexOf('\n  policy:'));
  assert.ok(publish.includes("github.ref == 'refs/heads/main'"));
  assert.ok(publish.includes('!inputs.apk_de_teste'));
  // Mesclar na main nunca publica: só o acionamento manual com "publicar".
  assert.ok(publish.includes("github.event_name == 'workflow_dispatch' && inputs.publicar"));
  assert.match(workflow, /publicar:\s+description:[^\n]+\s+type: boolean\s+default: false/);
});
