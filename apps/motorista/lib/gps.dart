import 'package:traccar_client_sdk/traccar_client_sdk.dart';

import 'api.dart';
import 'domain.dart';

/// SDK is only armed by a verified journey; a preflight is a single fix, never a
/// continuous service. The server discards pending and out-of-window fixes.
class JourneyGps {
  final TraccarClientSdk sdk = TraccarClientSdk();
  String? configuredShift;
  Future<bool> running() => sdk.isTracking();
  Future<void> stop() async {
    if (await sdk.isTracking()) await sdk.stop();
    configuredShift = null;
  }

  Future<void> configure(
    DriverApi api,
    String org,
    Json context,
    String identifier,
  ) async {
    final shift = str(asJson(context['shift'])['id']);
    if (identifier.trim().isEmpty)
      throw StateError('Vincule o identificador GPS fornecido pela gestão.');
    await api.validateTracker(org, shift, identifier);
    if (configuredShift != shift) {
      await stop();
      final config = Config(
        serverUrl: traccarUrl,
        deviceId: identifier,
        location: const LocationConfig(
          accuracy: Accuracy.highest,
          distanceMeters: 0,
          intervalSeconds: 30,
          heartbeatIntervalSeconds: 30,
          stopDetection: false,
        ),
        buffer: true,
        wakeLock: true,
        notification: const NotificationConfig(
          text: 'Motorista Union · GPS da jornada ativo',
        ),
      );
      await sdk.init(config);
      await sdk.setConfig(config);
      configuredShift = shift;
    }
  }

  Future<void> preflight(
    DriverApi api,
    String org,
    Json context,
    String identifier,
  ) async {
    if (hasJourney(context)) throw StateError('Jornada já iniciada.');
    await configure(api, org, context, identifier);
    if (!(await sdk.requestPosition()))
      throw StateError(
        'Não foi possível confirmar o GPS. Verifique a localização e a internet.',
      );
  }

  Future<void> sync(
    DriverApi api,
    String org,
    Json? context,
    String identifier,
  ) async {
    if (!hasJourney(context)) {
      await stop();
      return;
    }
    await configure(api, org, context!, identifier);
    if (!await sdk.isTracking()) await sdk.start();
  }
}
