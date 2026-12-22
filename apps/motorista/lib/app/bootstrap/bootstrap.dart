import 'dart:io';

import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/outbox_store.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/modules/motorista/infrastructure/driver_api.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/app/shell/app.dart';
import 'package:motorista_union/app/shell/gate_screens.dart';

/// A sessão do Supabase fica no armazenamento seguro do Android (Keystore), não em texto
/// aberto: o motorista continua conectado depois de fechar o aplicativo ou reiniciar o aparelho.
class SecureSessionStorage extends LocalStorage {
  const SecureSessionStorage();
  static const _key = 'union-motorista-session';
  static const _store = FlutterSecureStorage();

  @override
  Future<void> initialize() async {}

  @override
  Future<bool> hasAccessToken() async => (await _store.read(key: _key)) != null;

  @override
  Future<String?> accessToken() => _store.read(key: _key);

  @override
  Future<void> removePersistedSession() => _store.delete(key: _key);

  @override
  Future<void> persistSession(String persistSessionString) =>
      _store.write(key: _key, value: persistSessionString);
}

Future<void> bootstrap() async {
  WidgetsFlutterBinding.ensureInitialized();
  await initializeDateFormatting('pt_BR');

  if (supabaseUrl.isEmpty || supabaseAnonKey.isEmpty) {
    runApp(const MaterialApp(home: Splash(label: 'Aplicativo sem configuração do servidor.')));
    return;
  }

  await Supabase.initialize(
    url: supabaseUrl,
    publishableKey: supabaseAnonKey,
    authOptions: const FlutterAuthClientOptions(localStorage: SecureSessionStorage()),
  );

  final support = await getApplicationSupportDirectory();
  final local = FileLocalStore(Directory('${support.path}/store'));
  final api = DriverApi(Supabase.instance.client);
  final engine = SyncEngine(store: OutboxStore(local), runner: api.run);
  final tracking = TrackingController(port: TraccarTrackerPort(), local: local, secrets: SecureSecretStore());
  final info = await PackageInfo.fromPlatform();

  final controller = MotoristaController(
    backend: api,
    local: local,
    engine: engine,
    tracking: tracking,
    permissions: DevicePermissions(),
    location: DeviceLocation(),
    photos: CameraPhotos(),
    updates: GithubUpdates(),
    labels: LabelCache(Directory('${support.path}/labels')),
    installedBuild: int.tryParse(info.buildNumber) ?? 0,
    installedVersion: info.version,
    connectivity: Connectivity().onConnectivityChanged.map((r) => r.any((e) => e != ConnectivityResult.none)),
  );

  runApp(_Lifecycle(controller: controller));
  unawaited(controller.start());
}

class _Lifecycle extends StatefulWidget {
  const _Lifecycle({required this.controller});
  final MotoristaController controller;

  @override
  State<_Lifecycle> createState() => _LifecycleState();
}

class _LifecycleState extends State<_Lifecycle> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    widget.controller.setForeground(state == AppLifecycleState.resumed);
  }

  @override
  Widget build(BuildContext context) => UnionMotoristaApp(controller: widget.controller);
}
