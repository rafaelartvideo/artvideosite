import 'package:permission_handler/permission_handler.dart';

/// Situação das permissões que o rastreamento em segundo plano precisa.
class PermissionReport {
  const PermissionReport({
    required this.serviceEnabled,
    required this.location,
    required this.background,
    required this.notifications,
    required this.batteryUnrestricted,
  });

  const PermissionReport.unknown()
    : serviceEnabled = true,
      location = false,
      background = false,
      notifications = false,
      batteryUnrestricted = false;

  final bool serviceEnabled;
  final bool location;
  final bool background;
  final bool notifications;
  final bool batteryUnrestricted;

  /// Mínimo para iniciar: localização precisa permitida e GPS do aparelho ligado.
  bool get canStart => serviceEnabled && location;

  /// Orientações em linguagem clara, da mais importante para a menos importante.
  List<String> get guidance => [
    if (!serviceEnabled) 'Ative a localização (GPS) do aparelho.',
    if (!location) 'Permita o acesso à localização para o aplicativo.',
    if (location && !background) 'Escolha "Permitir o tempo todo" na localização para rastrear com a tela bloqueada.',
    if (!notifications) 'Permita as notificações: o aviso da jornada ativa fica visível durante o rastreamento.',
    if (!batteryUnrestricted) 'Desative a otimização de bateria do aplicativo para o GPS não ser interrompido.',
  ];

  bool get complete => canStart && background && notifications && batteryUnrestricted;
}

abstract class PermissionPort {
  Future<PermissionReport> check();
  Future<void> requestLocation();
  Future<void> requestBackground();
  Future<void> requestNotifications();
  Future<void> requestBatteryExemption();
  Future<void> openSettings();
}

class DevicePermissions implements PermissionPort {
  @override
  Future<PermissionReport> check() async => PermissionReport(
    serviceEnabled: await Permission.location.serviceStatus.isEnabled,
    location: await Permission.location.isGranted,
    background: await Permission.locationAlways.isGranted,
    notifications: await Permission.notification.isGranted,
    batteryUnrestricted: await Permission.ignoreBatteryOptimizations.isGranted,
  );

  @override
  Future<void> requestLocation() async {
    await Permission.location.request();
  }

  @override
  Future<void> requestBackground() async {
    await Permission.locationAlways.request();
  }

  @override
  Future<void> requestNotifications() async {
    await Permission.notification.request();
  }

  @override
  Future<void> requestBatteryExemption() async {
    await Permission.ignoreBatteryOptimizations.request();
  }

  @override
  Future<void> openSettings() async {
    await openAppSettings();
  }
}
