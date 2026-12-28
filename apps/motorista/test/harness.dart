import 'dart:io';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/modules/module_manager.dart';
import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/core/organization/organization_branding.dart';
import 'package:motorista_union/core/storage/app_preferences.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/core/updates/update_manifest.dart';
import 'package:motorista_union/core/updates/update_ports.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/outbox_store.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';

import 'core_support.dart';
import 'support.dart';

/// Controlador do motorista com todos os serviços falsos.
class Harness {
  Harness(this.dir);
  final Directory dir;
  final FakeBackend backend = FakeBackend();
  final FakeTracker tracker = FakeTracker();
  final FakeSecrets secrets = FakeSecrets();
  final FakePermissions permissions = FakePermissions();
  final FakeLocation location = FakeLocation();
  late final FakePhotos photos = FakePhotos(dir);
  late final MemoryLocalStore local = MemoryLocalStore(dir);

  Future<MotoristaController> build({Stream<bool>? connectivity}) async {
    final c = MotoristaController(
      connectivity: connectivity,
      backend: backend,
      local: local,
      engine: SyncEngine(store: OutboxStore(local), runner: backend.run),
      tracking: TrackingController(port: tracker, local: local, secrets: secrets),
      permissions: permissions,
      location: location,
      photos: photos,
      labels: LabelCache(Directory('${dir.path}/labels')),
      userId: 'user-1',
      org: 'org-1',
      notifier: FakeNotifier(),
      sessionExpired: (_) async {},
    );
    await c.start();
    return c;
  }

  /// Sessão já aberta, para as telas que usam o AppScope.
  Future<AppServices> services({bool secondModule = false}) async {
    final log = <String>[];
    final auth = FakeAuthBackend()
      ..log = log
      ..uid = 'user-1'
      ..defaultAccess = accessJson(orgName: 'Assistência Modelo');
    final registry = ModuleRegistry([
      fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking'),
      if (secondModule) fakeModule('outro', log, permission: 'field_tracking.share', orgModule: 'field_tracking'),
    ]);
    final prefs = AppPreferences(local);
    final session = SessionController(backend: auth, local: local, registry: registry, prefs: prefs);
    await session.start();
    final manager = ModuleManager(session: session, registry: registry, local: local);
    final updates = UpdateController(
      source: _NoUpdates(),
      downloader: _NoDownloads(),
      installer: _NoInstaller(),
      local: local,
      directory: Directory('${dir.path}/updates'),
      installedBuild: 36,
      installedVersion: '1.8.0',
    );
    return AppServices(
      session: session,
      manager: manager,
      prefs: prefs,
      updates: updates,
      branding: OrganizationBranding(local: local),
    );
  }
}

class _NoUpdates implements ManifestSource {
  @override
  Future<UpdateManifest?> fetch() async => null;
}

class _NoDownloads implements ApkDownloader {
  @override
  Future<void> download({
    required Uri url,
    required File target,
    required void Function(int received, int total) onProgress,
    required CancelToken cancel,
    int? expectedSize,
  }) async {}
}

class _NoInstaller implements ApkInstaller {
  @override
  Future<bool> canInstall() async => true;
  @override
  Future<void> openInstallSettings() async {}
  @override
  Future<ApkInspection?> inspect(String path) async => null;
  @override
  Future<void> install(String path) async {}
}
