import 'package:geolocator/geolocator.dart';
import 'package:permission_handler/permission_handler.dart';

/// Situação das permissões que o rastreamento em segundo plano precisa.
class PermissionReport {
  const PermissionReport({
    required this.serviceEnabled,
    required this.location,
    required this.background,
    required this.notifications,
    required this.batteryUnrestricted,
    this.precise = true,
    this.activity = true,
  });

  const PermissionReport.unknown()
    : serviceEnabled = true,
      location = false,
      background = false,
      notifications = false,
      batteryUnrestricted = false,
      precise = false,
      activity = false;

  final bool serviceEnabled;
  final bool location;
  final bool background;
  final bool notifications;
  final bool batteryUnrestricted;

  /// Localização exata (e não apenas aproximada).
  final bool precise;

  /// Detecção de movimento, para o GPS economizar bateria com o veículo parado.
  final bool activity;

  /// Mínimo para iniciar: localização precisa permitida e GPS do aparelho ligado.
  bool get canStart => serviceEnabled && location && precise;

  /// Orientações em linguagem clara, da mais importante para a menos importante.
  List<String> get guidance => [
    if (!serviceEnabled) 'Ative a localização (GPS) do aparelho.',
    if (!location) 'Permita o acesso à localização para o aplicativo.',
    if (location && !precise) 'Ative a localização precisa para o aplicativo.',
    if (location && !background) 'Escolha "Permitir o tempo todo" na localização para rastrear com a tela bloqueada.',
    if (!notifications) 'Permita as notificações: o aviso da jornada ativa fica visível durante o rastreamento.',
    if (!batteryUnrestricted) 'Desative a otimização de bateria do aplicativo para o GPS não ser interrompido.',
  ];

  bool get complete => canStart && background && notifications && batteryUnrestricted && activity;
}

/// Os pedidos devolvem `true` quando o Android não vai mais perguntar (negada de forma
/// definitiva): a tela então abre as configurações em vez de repetir o pedido.
abstract class PermissionPort {
  Future<PermissionReport> check();
  Future<bool> requestLocation();
  Future<bool> requestBackground();
  Future<bool> requestNotifications();
  Future<bool> requestActivity();
  Future<bool> requestBatteryExemption();
  Future<void> openSettings();
  Future<void> openLocationSettings();
}

class DevicePermissions implements PermissionPort {
  @override
  Future<PermissionReport> check() async => PermissionReport(
    serviceEnabled: await Permission.location.serviceStatus.isEnabled,
    location: await Permission.location.isGranted,
    background: await Permission.locationAlways.isGranted,
    notifications: await Permission.notification.isGranted,
    batteryUnrestricted: await Permission.ignoreBatteryOptimizations.isGranted,
    precise: await _precise(),
    activity: await Permission.activityRecognition.isGranted,
  );

  Future<bool> _precise() async {
    if (!await Permission.location.isGranted) return false;
    try {
      return await Geolocator.getLocationAccuracy() != LocationAccuracyStatus.reduced;
    } catch (_) {
      return true; // aparelho sem essa distinção
    }
  }

  @override
  Future<bool> requestLocation() async => (await Permission.location.request()).isPermanentlyDenied;

  @override
  Future<bool> requestBackground() async => (await Permission.locationAlways.request()).isPermanentlyDenied;

  @override
  Future<bool> requestNotifications() async => (await Permission.notification.request()).isPermanentlyDenied;

  @override
  Future<bool> requestActivity() async => (await Permission.activityRecognition.request()).isPermanentlyDenied;

  @override
  Future<bool> requestBatteryExemption() async =>
      (await Permission.ignoreBatteryOptimizations.request()).isPermanentlyDenied;

  @override
  Future<void> openSettings() async {
    await openAppSettings();
  }

  @override
  Future<void> openLocationSettings() async {
    await Geolocator.openLocationSettings();
  }
}
