import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:traccar_client_sdk/traccar_client_sdk.dart';

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/network/error_class.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';

/// Motor de localização em segundo plano (SDK oficial do Traccar, Apache 2.0).
abstract class TrackerPort {
  Future<bool> isTracking();
  Future<void> configure(String deviceId);
  Future<void> start();
  Future<void> stop();

  /// Uma posição avulsa enviada ao servidor: testa GPS e conexão antes da jornada.
  Future<bool> sendFix();
}

/// Perfil de economia: atualiza a cada 30 s ou 30 m, detecta parada para poupar bateria e
/// guarda as posições no aparelho quando não há internet (reenvio automático pelo SDK).
class TraccarTrackerPort implements TrackerPort {
  final TraccarClientSdk _sdk = TraccarClientSdk();

  static Config _config(String deviceId) => Config(
    serverUrl: traccarIngestUrl,
    deviceId: deviceId,
    location: const LocationConfig(
      accuracy: Accuracy.high,
      distanceMeters: 30,
      intervalSeconds: 30,
      angleDegrees: 30,
      stopDetection: true,
      stopTimeoutSeconds: 180,
      stationaryRadiusMeters: 60,
      heartbeatIntervalSeconds: 60,
    ),
    buffer: true,
    wakeLock: false,
    notification: const NotificationConfig(text: 'Jornada em andamento · localização ativa'),
  );

  @override
  Future<bool> isTracking() => _sdk.isTracking();

  @override
  Future<void> configure(String deviceId) async {
    final config = _config(deviceId);
    await _sdk.init(config);
    await _sdk.setConfig(config);
  }

  @override
  Future<void> start() => _sdk.start();

  @override
  Future<void> stop() async {
    if (await _sdk.isTracking()) await _sdk.stop();
  }

  @override
  Future<bool> sendFix() => _sdk.requestPosition();
}

/// Segredos (identificador do GPS) fora de arquivos comuns.
abstract class SecretStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class SecureSecretStore implements SecretStore {
  SecureSecretStore([FlutterSecureStorage? storage]) : _storage = storage ?? const FlutterSecureStorage();
  final FlutterSecureStorage _storage;

  @override
  Future<String?> read(String key) => _storage.read(key: key);
  @override
  Future<void> write(String key, String value) => _storage.write(key: key, value: value);
  @override
  Future<void> delete(String key) => _storage.delete(key: key);
}

/// Intenção de rastreamento gravada no aparelho: sobrevive a o app ser fechado ou o aparelho
/// reiniciar. O receptor de boot (Android) lê este arquivo para avisar o motorista.
class TrackingIntent {
  const TrackingIntent({required this.userId, required this.organizationId, required this.shiftId});
  final String userId;
  final String organizationId;
  final String shiftId;
}

enum TrackingWish { on, off }

/// Decisão única sobre ligar ou desligar o rastreamento (pura, testada).
/// - Servidor confirmou: segue a jornada (somente iniciada e não em encerramento).
/// - Sem confirmação (offline): mantém o que já estava ativo para esta conta; nunca liga sozinho.
TrackingWish decideTracking({
  required Journey? journey,
  required bool serverConfirmed,
  required TrackingIntent? intent,
  required String? userId,
  required bool finishing,
}) {
  if (finishing) return TrackingWish.off;
  if (serverConfirmed) {
    return journey != null && journey.started ? TrackingWish.on : TrackingWish.off;
  }
  if (intent != null && userId != null && intent.userId == userId) return TrackingWish.on;
  return TrackingWish.off;
}

typedef VerifyTracker = Future<bool> Function(String org, String shift, String identifier);
typedef EnrollTracker = Future<String> Function(String org, String shift);

class TrackingController extends ChangeNotifier {
  TrackingController({required this.port, required this.local, required this.secrets});

  final TrackerPort port;
  final LocalStore local;
  final SecretStore secrets;

  static const _intentFile = 'tracking_intent';

  bool _running = false;
  String _error = '';
  Timer? _watchdog;

  bool get running => _running;
  String get error => _error;

  String _identifierKey(String user, String org, String shift) => 'gps:$user:$org:$shift';

  Future<TrackingIntent?> readIntent() async {
    final data = await local.read(_intentFile);
    if (data == null || data['active'] != true) return null;
    final intent = TrackingIntent(
      userId: '${data['user_id'] ?? ''}',
      organizationId: '${data['organization_id'] ?? ''}',
      shiftId: '${data['shift_id'] ?? ''}',
    );
    return intent.shiftId.isEmpty ? null : intent;
  }

  Future<void> _writeIntent(TrackingIntent? intent) async {
    if (intent == null) {
      await local.write(_intentFile, {'active': false});
    } else {
      await local.write(_intentFile, {
        'active': true,
        'user_id': intent.userId,
        'organization_id': intent.organizationId,
        'shift_id': intent.shiftId,
      });
    }
  }

  /// Garante a credencial do rastreador e a configuração do SDK. Online: confere no servidor e
  /// gera outra se preciso. Offline: usa a guardada, se existir.
  Future<String> _prepare({
    required String user,
    required String org,
    required String shift,
    required bool online,
    required VerifyTracker verify,
    required EnrollTracker enroll,
  }) async {
    final key = _identifierKey(user, org, shift);
    var identifier = await secrets.read(key);
    if (online) {
      var valid = false;
      if (identifier != null && identifier.isNotEmpty) {
        try {
          valid = await verify(org, shift, identifier);
        } catch (error) {
          if (classifyError(error) != ErrorClass.network) rethrow;
          valid = true; // sem rede para conferir: mantém a credencial guardada
        }
      }
      if (!valid) {
        identifier = await enroll(org, shift);
        await secrets.write(key, identifier);
      }
    }
    if (identifier == null || identifier.isEmpty) {
      throw StateError('Conecte-se à internet uma vez para vincular o GPS desta jornada.');
    }
    await port.configure(identifier);
    return identifier;
  }

  /// Teste antes de iniciar: envia uma posição avulsa (não grava coordenadas da pré-jornada).
  Future<void> preflight({
    required String user,
    required String org,
    required String shift,
    required VerifyTracker verify,
    required EnrollTracker enroll,
  }) async {
    await _prepare(user: user, org: org, shift: shift, online: true, verify: verify, enroll: enroll);
    final ok = await port.sendFix();
    if (!ok) {
      throw StateError('Não foi possível confirmar o GPS. Verifique a localização do aparelho e a internet.');
    }
  }

  /// Ajusta o rastreamento ao estado conhecido da jornada. Pode ser chamado quantas vezes
  /// for preciso (abrir o app, voltar a ter rede, atualização em tempo real).
  Future<void> reconcile({
    required Journey? journey,
    required bool serverConfirmed,
    required String? userId,
    required bool finishing,
    required VerifyTracker verify,
    required EnrollTracker enroll,
  }) async {
    final intent = await readIntent();
    final wish = decideTracking(
      journey: journey,
      serverConfirmed: serverConfirmed,
      intent: intent,
      userId: userId,
      finishing: finishing,
    );
    try {
      if (wish == TrackingWish.off) {
        await _stopInternal();
        return;
      }
      final shift = serverConfirmed ? journey!.id : intent!.shiftId;
      final org = serverConfirmed ? journey!.organizationId : intent!.organizationId;
      final user = userId!;
      if (!await port.isTracking()) {
        await _prepare(user: user, org: org, shift: shift, online: serverConfirmed, verify: verify, enroll: enroll);
        await port.start();
      }
      await _writeIntent(TrackingIntent(userId: user, organizationId: org, shiftId: shift));
      _running = true;
      _error = '';
    } on PlatformException catch (e) {
      _running = await _safeIsTracking();
      _error = _platformMessage(e);
    } on StateError catch (e) {
      _running = await _safeIsTracking();
      _error = e.message;
    } catch (e) {
      _running = await _safeIsTracking();
      _error = friendlyMessage(e);
    }
    notifyListeners();
  }

  /// Desliga por completo (encerramento, cancelamento, saída da conta).
  Future<void> stopAll() async {
    await _stopInternal();
    notifyListeners();
  }

  Future<void> _stopInternal() async {
    try {
      await port.stop();
    } catch (_) {
      // Já parado ou SDK indisponível.
    }
    await _writeIntent(null);
    _running = false;
    _error = '';
  }

  Future<bool> _safeIsTracking() async {
    try {
      return await port.isTracking();
    } catch (_) {
      return false;
    }
  }

  String _platformMessage(PlatformException e) {
    final text = '${e.message}'.toLowerCase();
    if (text.contains('permission')) {
      return 'Permissão de localização negada. Abra as configurações do aplicativo e permita a localização.';
    }
    return 'O GPS não pôde ser iniciado. Verifique as permissões e a localização do aparelho.';
  }

  /// Vigia periódica: se o serviço foi interrompido pelo sistema com jornada ativa, religa.
  void watch(Future<void> Function() check) {
    _watchdog?.cancel();
    _watchdog = Timer.periodic(const Duration(minutes: 2), (_) => unawaited(check()));
  }

  void unwatch() {
    _watchdog?.cancel();
    _watchdog = null;
  }

  @override
  void dispose() {
    unwatch();
    super.dispose();
  }
}
