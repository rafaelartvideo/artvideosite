import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:traccar_client_sdk/traccar_client_sdk.dart';

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/network/error_class.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';

/// Documento local com a intenção de rastreamento (o receptor de boot do Android lê o mesmo).
const trackingIntentFile = 'tracking_intent';

/// Motor de localização em segundo plano (SDK oficial do Traccar, Apache 2.0).
abstract class TrackerPort {
  Future<bool> isTracking();
  Future<void> configure(String deviceId, TrackingSettings settings);

  /// Troca os parâmetros sem parar o rastreamento (mudança feita no CRM).
  Future<void> update(String deviceId, TrackingSettings settings);
  Future<void> start();
  Future<void> stop();

  /// Uma posição avulsa imediata (início, chegada, confirmação e fim).
  Future<bool> sendFix();
}

/// Durante a jornada envia continuamente no intervalo da empresa, inclusive parado: o SDK
/// não suspende a aquisição por atividade, pois isso pode atrasar a retomada do movimento.
/// Sem internet o SDK guarda as posições no aparelho e reenvia sozinho.
class TraccarTrackerPort implements TrackerPort {
  final TraccarClientSdk _sdk = TraccarClientSdk();

  static Config _config(String deviceId, TrackingSettings settings) => Config(
    serverUrl: traccarIngestUrl,
    deviceId: deviceId,
    location: LocationConfig(
      accuracy: switch (settings.accuracy) {
        'highest' => Accuracy.highest,
        'medium' => Accuracy.medium,
        _ => Accuracy.high,
      },
      distanceMeters: 0, // Android: o intervalo só é respeitado sem filtro de distância.
      intervalSeconds: settings.movingIntervalSeconds,
      angleDegrees: 30,
      stopDetection: false, // a classificação de parada é feita no CRM.
      stopTimeoutSeconds: 180,
      stationaryRadiusMeters: 60,
      heartbeatIntervalSeconds: settings.stationaryIntervalSeconds,
    ),
    buffer: true,
    wakeLock: true, // mantém o serviço de GPS ativo com a tela apagada durante a jornada.
    notification: const NotificationConfig(text: 'Jornada em andamento · localização ativa'),
  );

  @override
  Future<bool> isTracking() => _sdk.isTracking();

  @override
  Future<void> configure(String deviceId, TrackingSettings settings) async {
    final config = _config(deviceId, settings);
    await _sdk.init(config);
    await _sdk.setConfig(config);
  }

  @override
  Future<void> update(String deviceId, TrackingSettings settings) => _sdk.setConfig(_config(deviceId, settings));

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

/// Documento com os últimos eventos do GPS, para diagnóstico. Só texto fixo e números: nunca
/// coordenadas, identificadores, endereços ou dados de cliente.
const gpsDiagnosticsFile = 'gps_diagnostics';

class TrackingController extends ChangeNotifier {
  TrackingController({required this.port, required this.local, required this.secrets, DateTime Function()? clock})
    : _clock = clock ?? DateTime.now;

  final TrackerPort port;
  final LocalStore local;
  final SecretStore secrets;
  final DateTime Function() _clock;

  /// Intervalo mínimo entre religamentos automáticos, para o serviço não ficar reiniciando.
  static const recoveryCooldown = Duration(minutes: 3);

  /// Idade a partir da qual a conferência pede uma leitura nova em vez de usar a última.
  static const probeFreshness = Duration(seconds: 30);

  LocationFix? _fix;
  DateTime? _recoveredAt;
  DateTime? _verifiedAt;
  int _searches = 0;
  Future<void> _logging = Future<void>.value();
  Future<void> _queue = Future<void>.value();

  /// Ligar, desligar e religar passam por uma fila: um religamento em andamento nunca devolve o
  /// GPS depois de a jornada ter sido encerrada.
  Future<void> _locked(Future<void> Function() run) {
    final result = _queue.then((_) => run());
    _queue = result.then((_) {}, onError: (Object _) {});
    return result;
  }

  /// Última posição lida neste aparelho, usada só para mostrar a situação do sinal.
  LocationFix? get lastFix => _fix;
  bool get searching => _searches > 0;

  bool _running = false;
  bool _disposed = false;
  String _error = '';
  Timer? _watchdog;

  /// Parâmetros definidos pela empresa; aplicados na próxima conciliação.
  TrackingSettings settings = const TrackingSettings();
  TrackingSettings? _applied;

  bool get running => _running;
  bool _transferRequired = false;
  bool get transferRequired => _transferRequired;
  String? _authorizedShift;

  /// Somente o início local ou a confirmação explícita de troca permite emitir outro vínculo.
  void authorizeEnrollment(String shift) => _authorizedShift = shift;
  String get error => _error;

  String _identifierKey(String user, String org, String shift) => 'gps:$user:$org:$shift';

  Future<TrackingIntent?> readIntent() async {
    final data = await local.read(trackingIntentFile);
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
      await local.write(trackingIntentFile, {'active': false});
    } else {
      await local.write(trackingIntentFile, {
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
    required bool existingJourneyFix,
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
        if (_authorizedShift != shift && (existingJourneyFix || identifier != null || _transferRequired)) {
          _transferRequired = true;
          throw StateError('Esta jornada pode estar vinculada a outro aparelho. Confirme a troca de GPS somente no celular do motorista.');
        }
        _authorizedShift = null;
        identifier = await enroll(org, shift);
        await secrets.write(key, identifier);
      }
      _authorizedShift = null;
      _transferRequired = false;
      _verifiedAt = _clock();
    }
    if (identifier == null || identifier.isEmpty) {
      throw StateError('Conecte-se à internet uma vez para vincular o GPS desta jornada.');
    }
    await port.configure(identifier, settings);
    _applied = settings;
    return identifier;
  }

  /// Posição imediata em momentos importantes; falha não interrompe a ação do motorista.
  Future<void> sendFix() async {
    if (!_running) return;
    _searches++;
    notifyListeners();
    try {
      final sent = await port.sendFix();
      if (!sent) await log('posição pedida ao serviço não foi entregue');
    } catch (_) {
      await log('pedido de posição falhou'); // o envio periódico cobre
    } finally {
      _searches--;
      notifyListeners();
    }
  }

  /// Confere o sinal no próprio aparelho: a última posição conhecida e, se estiver velha, uma
  /// leitura única. Não é um segundo rastreador e não envia nada.
  Future<void> probe(LocationPort location) async {
    if (!_running) return;
    var fix = await location.lastKnown();
    if (fix == null || _clock().difference(fix.at) > probeFreshness) {
      _searches++;
      notifyListeners();
      try {
        fix = await location.probe() ?? fix;
      } finally {
        _searches--;
      }
    }
    final previous = _fix;
    if (fix != null && (previous == null || !fix.at.isBefore(previous.at))) _fix = fix;
    notifyListeners();
  }

  /// Ausência prolongada de posições: religa o serviço (só com o aplicativo na tela, único
  /// momento em que o Android deixa criá-lo) e pede uma posição. Devolve `true` se agiu.
  Future<bool> recover({required bool canRestart, required String reason}) async {
    if (!_running) return false;
    final last = _recoveredAt;
    if (last != null && _clock().difference(last) < recoveryCooldown) return false;
    _recoveredAt = _clock();
    await log('recuperação automática: $reason');
    if (canRestart) {
      await _locked(() async {
        if (!_running) return;
        try {
          final intent = await readIntent();
          if (intent == null) return;
          final identifier = await secrets.read(_identifierKey(intent.userId, intent.organizationId, intent.shiftId));
          if (identifier != null && identifier.isNotEmpty) await _restart(identifier);
        } catch (_) {
          _running = await _safeIsTracking();
          await log('não foi possível religar o serviço');
        }
      });
    }
    await sendFix();
    return true;
  }

  /// Desliga, reaplica a configuração (o SDK descarta os componentes antigos) e liga de novo. O
  /// vínculo do rastreador e a fila offline do SDK ficam como estão.
  Future<void> _restart(String identifier) async {
    await port.stop();
    await port.configure(identifier, settings);
    _applied = settings;
    await port.start();
    _running = true;
    await log('serviço de localização religado');
  }

  Future<void> log(String event) {
    final line = '${_clock().toUtc().toIso8601String()} $event';
    debugPrint('GPS: $event');
    return _logging = _logging.then((_) async {
      try {
        final data = await local.read(gpsDiagnosticsFile);
        final lines = [for (final item in (data?['lines'] as List?) ?? const []) '$item', line];
        await local.write(gpsDiagnosticsFile, {'lines': lines.length > 80 ? lines.sublist(lines.length - 80) : lines});
      } catch (_) {
        // diagnóstico é opcional
      }
    });
  }

  Future<List<String>> diagnostics() async {
    await _logging;
    final data = await local.read(gpsDiagnosticsFile);
    return [for (final item in (data?['lines'] as List?) ?? const []) '$item'];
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
    bool canRestart = false,
  }) => _locked(
    () => _reconcile(
      journey: journey,
      serverConfirmed: serverConfirmed,
      userId: userId,
      finishing: finishing,
      verify: verify,
      enroll: enroll,
      canRestart: canRestart,
    ),
  );

  Future<void> _reconcile({
    required Journey? journey,
    required bool serverConfirmed,
    required String? userId,
    required bool finishing,
    required VerifyTracker verify,
    required EnrollTracker enroll,
    required bool canRestart,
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
      var tracking = await port.isTracking();
      // Serviço ainda ligado com a jornada anterior: reinicia com o vínculo desta.
      if (tracking && intent != null && intent.shiftId != shift) {
        await port.stop();
        tracking = false;
      }
      // Uma transferência explícita invalida a credencial do aparelho antigo. Não continue
      // exibindo GPS ativo nele nem tente recuperar o vínculo automaticamente.
      if (tracking && serverConfirmed && _applied != null &&
          (_verifiedAt == null || _clock().difference(_verifiedAt!) >= const Duration(minutes: 1))) {
        final identifier = await secrets.read(_identifierKey(user, org, shift));
        try {
          if (identifier == null || !await verify(org, shift, identifier)) {
            await port.stop();
            _transferRequired = true;
            throw StateError('O GPS desta jornada foi transferido. Confirme a troca somente no aparelho do motorista.');
          }
          _verifiedAt = _clock();
        } catch (e) {
          if (classifyError(e) != ErrorClass.network) rethrow;
        }
      }
      var revived = false;
      if (!tracking) {
        await _prepare(user: user, org: org, shift: shift, online: serverConfirmed, existingJourneyFix: journey?.trackerLastRecorded != null || journey?.trackerSharing == true, verify: verify, enroll: enroll);
        await port.start();
        await log('rastreamento ligado');
        revived = true;
      } else if (_applied == null && canRestart) {
        // Processo novo (aplicativo reaberto ou atualizado): "ligado" é só a marca gravada pelo
        // SDK. Religa de verdade, o que também tira o SDK do modo parado.
        await port.stop();
        await _prepare(user: user, org: org, shift: shift, online: serverConfirmed, existingJourneyFix: journey?.trackerLastRecorded != null || journey?.trackerSharing == true, verify: verify, enroll: enroll);
        await port.start();
        await log('serviço de localização religado ao reabrir');
        revived = true;
      } else if (_applied != settings) {
        final identifier = await secrets.read(_identifierKey(user, org, shift));
        if (identifier != null && identifier.isNotEmpty) {
          await port.update(identifier, settings);
          _applied = settings;
        }
      }
      await _writeIntent(TrackingIntent(userId: user, organizationId: org, shiftId: shift));
      _running = true;
      _transferRequired = false;
      _error = '';
      // Posição atual assim que a jornada é aberta ou recuperada, sem esperar o movimento. A
      // carência da recuperação automática conta a partir daqui.
      if (revived) {
        _recoveredAt = _clock();
        unawaited(sendFix());
      }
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
    await _locked(_stopInternal);
    notifyListeners();
  }

  Future<void> _stopInternal() async {
    try {
      await port.stop();
    } catch (_) {
      // Já parado ou SDK indisponível.
    }
    await _writeIntent(null);
    _applied = null;
    _transferRequired = false;
    _authorizedShift = null;
    _running = false;
    _error = '';
    _fix = null;
    _recoveredAt = null;
    _verifiedAt = null;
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
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    unwatch();
    super.dispose();
  }
}

