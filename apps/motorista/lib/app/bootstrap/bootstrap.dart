import 'dart:async';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

import 'package:motorista_union/app/routing/module_catalog.dart';
import 'package:motorista_union/app/shell/app.dart';
import 'package:motorista_union/app/shell/gate_screens.dart';
import 'package:motorista_union/app/push/background_push.dart';
import 'package:motorista_union/core/push/firebase_push.dart';
import 'package:motorista_union/core/push/push_api.dart';
import 'package:motorista_union/core/push/push_controller.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/auth/auth_backend.dart';
import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/core/modules/module_manager.dart';
import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/core/organization/organization_branding.dart';
import 'package:motorista_union/core/realtime/realtime_hub.dart';
import 'package:motorista_union/core/security/session_storage.dart';
import 'package:motorista_union/core/storage/app_preferences.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/core/updates/update_ports.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/modules/motorista/infrastructure/driver_api.dart';
import 'package:motorista_union/modules/motorista/motorista_module.dart';


Future<void> bootstrap() async {
  WidgetsFlutterBinding.ensureInitialized();
  _catchUnhandledErrors();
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
  final client = Supabase.instance.client;
  final realtime = RealtimeHub(client);
  final info = await PackageInfo.fromPlatform();
  final online = Connectivity().onConnectivityChanged.map((r) => r.any((e) => e != ConnectivityResult.none)).asBroadcastStream();

  // Notificações push: serviço do núcleo, usado por qualquer módulo.
  final push = PushController(
    transport: FirebasePushTransport(unionBackgroundPush),
    backend: SupabasePushBackend(client),
    local: local,
    userId: () => client.auth.currentUser?.id,
    appVersion: '${info.version}+${info.buildNumber}',
  );

  // Só o Motorista existe por enquanto. As peças dele (GPS, SDK do Traccar, câmera) são criadas
  // quando o módulo é aberto para um usuário que tem acesso, nunca na abertura do aplicativo.
  final registry = buildModuleRegistry(
    motorista: MotoristaDependencies(
      backend: DriverApi(client, realtime),
      trackerPort: TraccarTrackerPort.new,
      secrets: SecureSecretStore(),
      permissions: DevicePermissions(),
      location: DeviceLocation(),
      photos: CameraPhotos(),
      labelsDirectory: Directory('${support.path}/labels'),
      notifier: NativeNotifier(),
      appVersion: '${info.version}+${info.buildNumber}',
      // Só quando o servidor conhece este aparelho; senão o aviso local continua valendo.
      pushActive: () => push.registered,
    ),
  );

  final prefs = AppPreferences(local);
  final branding = OrganizationBranding(local: local);
  final session = SessionController(
    backend: SupabaseAuthBackend(client, realtime),
    branding: branding,
    local: local,
    registry: registry,
    prefs: prefs,
    connectivity: online,
  );
  session.beforeLogout = push.signOut;
  session.onEnter = push.resume;
  // Nenhuma assinatura em tempo real sobrevive à saída da conta.
  session.addListener(() {
    if (session.phase == SessionPhase.signedOut) realtime.closeAll();
  });
  final manager = ModuleManager(session: session, registry: registry, local: local, connectivity: online);
  final cache = await getTemporaryDirectory();
  final updates = UpdateController(
    source: GithubManifestSource(),
    downloader: HttpApkDownloader(),
    installer: AndroidApkInstaller(),
    local: local,
    directory: Directory('${cache.path}/updates'),
    installedBuild: int.tryParse(info.buildNumber) ?? 0,
    installedVersion: info.version,
    notice: manager.updateNotice,
    beforeInstall: manager.prepareForUpdate,
  );
  final services = AppServices(session: session, manager: manager, prefs: prefs, updates: updates, branding: branding, push: push);

  runApp(_Lifecycle(services: services, registry: registry));
  unawaited(session.start());
  // Atualizador: consulta na abertura, sem atrasar o acesso.
  unawaited(updates.start());
  online.listen((up) => unawaited(updates.setOnline(up)));
  unawaited(push.start());
}

/// Ponto único para erros não tratados: registra o tipo (sem dados de cliente) e o aplicativo
/// continua.
void _catchUnhandledErrors() {
  PlatformDispatcher.instance.onError = (error, stack) {
    debugPrint('Erro não tratado: ${error.runtimeType}\n$stack');
    return true;
  };
}

class _Lifecycle extends StatefulWidget {
  const _Lifecycle({required this.services, required this.registry});
  final AppServices services;
  final ModuleRegistry registry;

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
    widget.services.manager.setForeground(state == AppLifecycleState.resumed);
    if (state == AppLifecycleState.resumed) unawaited(widget.services.updates.onResume());
  }

  @override
  Widget build(BuildContext context) => UnionWorldApp(services: widget.services, registry: widget.registry);
}
