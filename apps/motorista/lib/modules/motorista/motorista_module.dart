import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/core/modules/app_module.dart';
import 'package:motorista_union/core/push/push_module.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/outbox_store.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/modules/motorista/infrastructure/driver_api.dart';
import 'package:motorista_union/modules/motorista/presentation/home.dart';

/// Peças do módulo que dependem do aparelho (trocadas por falsas nos testes).
class MotoristaDependencies {
  const MotoristaDependencies({
    required this.backend,
    required this.trackerPort,
    required this.secrets,
    required this.permissions,
    required this.location,
    required this.photos,
    required this.labelsDirectory,
    this.notifier = const SilentNotifier(),
    this.appVersion = '',
    this.pushActive,
  });
  final DriverBackend backend;
  final TrackerPort Function() trackerPort;
  final SecretStore secrets;
  final PermissionPort permissions;
  final LocationPort location;
  final PhotoPort photos;
  final Directory labelsDirectory;
  final NotifierPort notifier;
  final String appVersion;
  final bool Function()? pushActive;
}

/// Identificador estável do módulo (também é o nome usado nos registros e na documentação).
const motoristaModuleId = 'motorista';

/// Módulo Motorista: jornadas de coleta e entrega, evidências, despesas e rastreamento GPS da
/// jornada. Liberado para quem tem o módulo `field_tracking` na empresa, a permissão
/// `field_tracking.share` e cadastro de motorista da logística (verificado no servidor).
AppModule motoristaModule(MotoristaDependencies deps) => AppModule(
  id: motoristaModuleId,
  name: 'Motorista',
  icon: Icons.local_shipping_outlined,
  description: 'Jornadas de coleta e entrega com rastreamento.',
  initialRoute: '/motorista',
  state: ModuleState.implemented,
  requiredOrgModules: const {'field_tracking'},
  requiredPermissions: const {'field_tracking.share'},
  // O rastreamento de uma jornada em andamento precisa sobreviver a trocar de módulo e ser
  // retomado depois que o aparelho reinicia: o módulo fica ativo enquanto houver sessão.
  background: true,
  verify: (access) async => await deps.backend.isLinkedDriver(access.organizationId)
      ? const ModuleVerdict.allowed()
      : const ModuleVerdict.denied('Motorista não vinculado a esta empresa.'),
  create: (context) => MotoristaRuntime(
    MotoristaController(
      backend: deps.backend,
      local: context.local,
      engine: SyncEngine(store: OutboxStore(context.local), runner: deps.backend.run),
      tracking: TrackingController(port: deps.trackerPort(), local: context.local, secrets: deps.secrets),
      permissions: deps.permissions,
      location: deps.location,
      photos: deps.photos,
      labels: LabelCache(deps.labelsDirectory),
      userId: context.userId,
      org: context.organizationId,
      sessionExpired: context.sessionExpired,
      connectivity: context.connectivity,
      notifier: deps.notifier,
      appVersion: deps.appVersion,
      pushActive: deps.pushActive,
    ),
  ),
);

class MotoristaRuntime implements ModuleRuntime, PushAwareRuntime {
  MotoristaRuntime(this.controller);
  final MotoristaController controller;

  /// A tela de permissões do módulo já pede a de notificações.
  @override
  bool get asksNotificationPermission => true;

  @override
  void openLink(Map<String, String> data) => unawaited(controller.openLink(data));

  @override
  void onPush(Map<String, String> data) => controller.onPush(data);

  @override
  Future<void> start() => controller.start();

  @override
  void setForeground(bool value) => controller.setForeground(value);

  @override
  String? switchBlocker() => controller.switchBlocker;

  @override
  String? logoutWarning() => controller.logoutWarning;

  @override
  String? updateNotice() => controller.updateNotice;

  @override
  Future<void> prepareForUpdate() => controller.prepareForUpdate();

  @override
  Widget buildHome(BuildContext context) => HomeShell(controller: controller);

  @override
  Future<void> shutdown() => controller.shutdown();
}
