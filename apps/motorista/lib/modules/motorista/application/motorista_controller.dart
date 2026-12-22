import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/infrastructure/driver_api.dart';
import 'package:motorista_union/core/network/error_class.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';

enum AppPhase { booting, signedOut, loading, blocked, terms, ready }

/// Uma operação dentro da confirmação em grupo.
class StopConfirmation {
  const StopConfirmation(this.stop, {required this.recipient, this.notes = ''});
  final Stop stop;
  final String recipient;
  final String notes;
}

/// Estado e ações do aplicativo. A tela só lê daqui; toda regra de negócio e toda chamada de
/// rede passam por este controlador (e pelo servidor, que é a autoridade).
class MotoristaController extends ChangeNotifier {
  MotoristaController({
    required this.backend,
    required this.local,
    required this.engine,
    required this.tracking,
    required this.permissions,
    required this.location,
    required this.photos,
    required this.updates,
    required this.labels,
    required this.installedBuild,
    this.installedVersion = '',
    this._connectivity,
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  final DriverBackend backend;
  final LocalStore local;
  final SyncEngine engine;
  final TrackingController tracking;
  final PermissionPort permissions;
  final LocationPort location;
  final PhotoPort photos;
  final UpdatePort updates;
  final LabelCache labels;
  final int installedBuild;
  final String installedVersion;
  final Stream<bool>? _connectivity;
  final DateTime Function() _clock;

  AppPhase phase = AppPhase.booting;
  String message = '';
  String blockedMessage = '';
  bool busy = false;
  bool online = true;
  bool finishing = false;
  DateTime? lastSyncAt;
  ThemeMode themeMode = ThemeMode.system;
  PermissionReport permissionReport = const PermissionReport.unknown();
  UpdateInfo? update;

  Json _access = {};
  Journey? _server;
  bool _confirmed = false;
  String? _preferredOrg;
  List<Json> history = [];
  int historyTotal = 0;
  bool historyLoading = false;

  bool _refreshing = false;
  bool _foreground = true;
  bool _disposed = false;

  /// Geração da sessão: sobe ao sair da conta. Respostas de rede que chegam depois disso não
  /// gravam nem exibem dados da conta anterior.
  int _session = 0;
  Timer? _poll;
  Timer? _retry;
  Timer? _debounce;
  StreamSubscription<bool>? _authSub;
  StreamSubscription<bool>? _netSub;
  VoidCallback? _unlisten;
  String _listeningShift = '';

  // ── Leitura ───────────────────────────────────────────────────────────────────────────
  String get org => str(asJson(_access['activeOrganization'])['organization_id']);
  String get orgName => str(asJson(_access['activeOrganization'])['organization_name'], 'Union World');
  String get employeeName => str(asJson(_access['employee'])['full_name'], 'Motorista');
  List<Json> get organizations => rows(_access['organizations']);
  List<Json> get pendingTerms => rows(_access['pendingTerms']);
  String? get userId => backend.userId;

  /// Jornada do servidor com as confirmações locais ainda não enviadas por cima.
  Journey? get journey => _server == null ? null : applyPending(_server!, engine.ops);
  bool get hasJourney => _server != null;
  int get pendingCount => engine.pending.length;
  List<PendingOp> get failedOps => engine.failed;
  bool get hasUnsynced => engine.ops.any((o) => !o.failed && o.kind != OpKind.syncEvidence);
  bool get updateAvailable => update != null && update!.build > installedBuild;

  File? labelFile(Stop stop) => stop.labelPath == null ? null : labels.cached(stop.labelPath!);

  // ── Ciclo de vida ─────────────────────────────────────────────────────────────────────
  Future<void> start() async {
    await _loadPrefs();
    _authSub = backend.signedInChanges.listen((signedIn) {
      if (!signedIn && phase != AppPhase.signedOut) unawaited(_signedOut());
    });
    _netSub = _connectivity?.listen((isOnline) {
      final regained = isOnline && !online;
      if (regained) {
        online = true;
        notifyListeners();
        unawaited(refresh());
      } else if (!isOnline) {
        online = false;
        notifyListeners();
      }
    });
    if (!backend.signedIn) {
      phase = AppPhase.signedOut;
      notifyListeners();
      return;
    }
    await _enterSession();
  }

  Future<void> _enterSession() async {
    final uid = backend.userId;
    if (uid == null) return;
    await engine.load(uid);
    phase = AppPhase.loading;
    notifyListeners();
    _startTimers();
    await refresh();
    unawaited(checkForUpdate());
  }

  void _startTimers() {
    _poll?.cancel();
    _poll = Timer.periodic(snapshotPollInterval, (_) {
      if (_foreground && phase == AppPhase.ready) unawaited(refresh(light: true));
    });
    _retry?.cancel();
    _retry = Timer.periodic(outboxRetryInterval, (_) {
      if (engine.hasWork && !engine.draining && online) unawaited(drainOutbox());
    });
    tracking.watch(() async {
      if (phase == AppPhase.ready) await _reconcileTracking();
    });
  }

  void setForeground(bool value) {
    _foreground = value;
    if (value && phase == AppPhase.ready) {
      unawaited(refreshPermissions());
      unawaited(refresh());
    }
  }

  Future<void> _loadPrefs() async {
    final prefs = await local.read('prefs');
    themeMode = switch (prefs?['theme']) {
      'light' => ThemeMode.light,
      'dark' => ThemeMode.dark,
      _ => ThemeMode.system,
    };
    final saved = prefs?['organization'];
    if (saved is String && saved.isNotEmpty) _preferredOrg = saved;
  }

  Future<void> _savePrefs() => local.write('prefs', {
    'theme': themeMode.name,
    'organization': _preferredOrg,
  });

  Future<void> setThemeMode(ThemeMode mode) async {
    themeMode = mode;
    notifyListeners();
    await _savePrefs();
  }

  // ── Sessão ────────────────────────────────────────────────────────────────────────────
  Future<void> login(String username, String password) => _action(() async {
    if (username.trim().isEmpty || password.isEmpty) throw StateError('Informe usuário e senha.');
    await backend.login(username, password);
    await _enterSession();
  });

  /// Sair nunca depende do estado "ocupado" nem da rede: o rastreamento para e a sessão local é
  /// apagada mesmo que o servidor não responda.
  Future<void> logout() async {
    try {
      await tracking.stopAll();
    } catch (_) {
      // já parado
    }
    try {
      await backend.logout();
    } catch (_) {
      // a sessão local é encerrada pela própria implementação
    }
    await _signedOut();
  }

  /// Apaga do aparelho os dados de cliente em cache desta conta (a fila de envio, que ainda
  /// não foi entregue ao servidor, é preservada).
  Future<void> _purgeCaches(String? uid) async {
    if (uid != null) {
      await local.deletePrefix('access_$uid');
      await local.deletePrefix('snapshot_${uid}_');
      await local.deletePrefix('history_${uid}_');
      await local.deletePrefix('history_detail_${uid}_');
    }
    await labels.prune(const {});
  }

  bool _stale(int session, String uid) => _disposed || session != _session || backend.userId != uid;

  Future<void> _signedOut([String? notice]) async {
    final uid = backend.userId ?? engine.userId;
    _session++;
    _debounce?.cancel();
    _poll?.cancel();
    _retry?.cancel();
    tracking.unwatch();
    _unlisten?.call();
    _unlisten = null;
    _listeningShift = '';
    await tracking.stopAll();
    await engine.unload();
    await _purgeCaches(uid);
    _access = {};
    _server = null;
    _confirmed = false;
    history = [];
    phase = AppPhase.signedOut;
    message = notice ?? '';
    notifyListeners();
  }

  // ── Atualização dos dados ─────────────────────────────────────────────────────────────
  /// `light`: só a jornada (usado pelo tempo real e pelo intervalo); sem consulta de acesso.
  Future<void> refresh({bool light = false}) async {
    if (_refreshing || backend.userId == null) return;
    _refreshing = true;
    final uid = backend.userId!;
    final session = _session;
    try {
      if (!light || _access.isEmpty) {
        final ok = await _loadAccess(uid, session);
        if (!ok || _stale(session, uid)) return;
      }
      await _loadSnapshot(uid, session);
      if (_stale(session, uid)) return;
      phase = AppPhase.ready;
      notifyListeners();
      _bindRealtime();
      await _reconcileTracking();
      if (online && engine.hasWork) {
        final changed = await _drain();
        if (changed) await _loadSnapshot(uid, session);
      }
      unawaited(_cacheLabels(session, uid).catchError((Object _) {}));
    } finally {
      _refreshing = false;
      // Saiu da conta durante a consulta: apaga o que essa consulta possa ter gravado.
      if (session != _session) unawaited(_purgeCaches(uid));
      notifyListeners();
    }
  }

  /// Consulta empresa, permissões, termos e horário. Devolve `false` quando o fluxo para aqui.
  Future<bool> _loadAccess(String uid, int session) async {
    try {
      final access = await backend.access(_preferredOrg);
      if (_stale(session, uid)) return false;
      _access = access;
      online = true;
      await local.write('access_$uid', access);
    } on StateError catch (e) {
      // Acesso negado de forma definitiva: nada de rastreamento nem de dados em tela.
      await tracking.stopAll();
      _server = null;
      await _purgeCaches(uid);
      blockedMessage = e.message;
      phase = AppPhase.blocked;
      notifyListeners();
      return false;
    } catch (e) {
      final kind = classifyError(e);
      if (kind == ErrorClass.auth) {
        await _signedOut('Sessão expirada. Entre novamente.');
        return false;
      }
      online = false;
      final cached = await local.read('access_$uid');
      if (cached == null) {
        blockedMessage = kind == ErrorClass.network
            ? 'Sem conexão. Conecte-se à internet para carregar seus dados pela primeira vez.'
            : friendlyMessage(e);
        phase = AppPhase.blocked;
        notifyListeners();
        return false;
      }
      _access = cached;
    }
    if (online && pendingTerms.isNotEmpty) {
      await tracking.stopAll();
      _server = null;
      phase = AppPhase.terms;
      notifyListeners();
      return false;
    }
    return true;
  }

  Future<void> _loadSnapshot(String uid, int session) async {
    final key = 'snapshot_${uid}_$org';
    if (online) {
      try {
        final snap = await backend.snapshot(org);
        if (_stale(session, uid)) return;
        _server = snap == null ? null : Journey.fromSnapshot(org, snap);
        _confirmed = true;
        lastSyncAt = _clock();
        message = '';
        await local.write(key, {'journey': snap, 'saved_at': lastSyncAt!.toUtc().toIso8601String()});
        return;
      } catch (e) {
        final kind = classifyError(e);
        if (kind == ErrorClass.auth) {
          await _signedOut('Sessão expirada. Entre novamente.');
          return;
        }
        if (kind == ErrorClass.rejected) {
          message = friendlyMessage(e);
        } else {
          online = false;
        }
      }
    }
    _confirmed = false;
    final cached = await local.read(key);
    final snap = cached?['journey'];
    _server = snap == null ? null : Journey.fromSnapshot(org, asJson(snap));
    lastSyncAt = parseDate(cached?['saved_at']);
  }

  void _bindRealtime() {
    final shift = _server?.id ?? '';
    if (shift == _listeningShift) return;
    _unlisten?.call();
    _unlisten = null;
    _listeningShift = shift;
    if (shift.isEmpty || !online) return;
    try {
      _unlisten = backend.listenChanges(org, shift, () {
        _debounce?.cancel();
        _debounce = Timer(const Duration(milliseconds: 700), () => unawaited(refresh(light: true)));
      });
    } catch (_) {
      // Sem tempo real, o intervalo de atualização cobre.
    }
  }

  Future<void> _reconcileTracking() async {
    final uid = backend.userId;
    if (uid == null) return;
    await tracking.reconcile(
      journey: _server,
      serverConfirmed: _confirmed,
      userId: uid,
      finishing: finishing,
      verify: backend.verifyTracker,
      enroll: backend.enrollTracker,
    );
  }

  Future<void> refreshPermissions() async {
    permissionReport = await permissions.check();
    notifyListeners();
  }

  Future<void> _cacheLabels(int session, String uid) async {
    final current = _server;
    if (current == null || !online) return;
    final keep = <String>{};
    for (final stop in current.stops) {
      final path = stop.labelPath;
      if (path == null) continue;
      keep.add(path);
      if (labels.cached(path) != null) continue;
      if (_stale(session, uid)) return;
      try {
        final url = await backend.signedLabelUrl(path);
        if (url == null || _stale(session, uid)) continue;
        final client = HttpClient();
        try {
          final request = await client.getUrl(Uri.parse(url)).timeout(const Duration(seconds: 20));
          final response = await request.close().timeout(const Duration(seconds: 20));
          if (response.statusCode == 200) {
            final bytes = await response.fold<List<int>>([], (all, chunk) => all..addAll(chunk));
            if (bytes.isNotEmpty && bytes.length < 8 * 1024 * 1024 && !_stale(session, uid)) {
              await labels.save(path, bytes);
            }
          }
        } finally {
          client.close();
        }
      } catch (_) {
        // A etiqueta é um apoio; a falha não atrapalha a jornada.
      }
    }
    if (_stale(session, uid)) {
      await labels.prune(const {});
      return;
    }
    await labels.prune(keep);
    if (!_disposed) notifyListeners();
  }

  // ── Fila de envio ─────────────────────────────────────────────────────────────────────
  Future<void> drainOutbox() async {
    final uid = backend.userId;
    if (uid == null) return;
    final changed = await _drain();
    if (changed) await _loadSnapshot(uid, _session);
    notifyListeners();
  }

  /// Devolve `true` se algo foi enviado (o servidor mudou).
  Future<bool> _drain() async {
    final before = engine.ops.length;
    final outcome = await engine.drain();
    switch (outcome) {
      case DrainOutcome.offline:
        online = false;
      case DrainOutcome.authRequired:
        await _signedOut('Sessão expirada. Entre novamente para enviar os registros guardados.');
        return false;
      case DrainOutcome.completed:
        online = true;
      case DrainOutcome.idle:
        break;
    }
    return before != engine.ops.length || outcome == DrainOutcome.completed;
  }

  Future<void> retryFailed(String opId) async {
    await engine.retry(opId);
    await drainOutbox();
  }

  Future<void> discardFailed(String opId) async {
    await engine.discard(opId);
    notifyListeners();
  }

  // ── Jornada ───────────────────────────────────────────────────────────────────────────
  Future<void> startJourney() => _action(() async {
    final current = _server;
    if (current == null || current.started) return;
    if (!online) throw StateError('Conecte-se à internet para iniciar a jornada.');
    await refreshPermissions();
    if (!permissionReport.canStart) throw StateError(permissionReport.guidance.first);
    await tracking.preflight(
      user: backend.userId!,
      org: org,
      shift: current.id,
      verify: backend.verifyTracker,
      enroll: backend.enrollTracker,
    );
    await backend.beginJourney(org, current.id);
    await refresh();
  });

  Future<void> finishJourney(String notes) => _action(() async {
    final current = _server;
    if (current == null) return;
    if (!online) throw StateError('Conecte-se à internet para encerrar a jornada.');
    await _drain();
    if (engine.ops.any((o) => !o.failed && o.kind != OpKind.syncEvidence)) {
      throw StateError('Aguarde o envio dos registros pendentes antes de encerrar.');
    }
    if (engine.failed.isNotEmpty) {
      throw StateError('Há registros recusados pelo servidor. Resolva-os antes de encerrar.');
    }
    if (!canFinishJourney(current.activeStops)) {
      throw StateError('Conclua todas as operações e aguarde o recebimento das coletas na assistência.');
    }
    finishing = true;
    try {
      await backend.finishJourney(org, current.id, notes);
      await tracking.stopAll();
      _server = null;
    } finally {
      finishing = false;
    }
    await refresh();
    await loadHistory(reset: true);
  });

  // ── Operações (funcionam sem internet) ────────────────────────────────────────────────
  PendingOp _op(OpKind kind, Stop? stop, {Json? payload, String? id}) => PendingOp(
    id: id ?? engine.newId(),
    kind: kind,
    userId: backend.userId!,
    organizationId: org,
    createdAt: _clock(),
    jobId: stop?.id,
    shiftId: _server?.id,
    payload: payload,
  );

  Future<void> startDisplacement(Stop stop) => _action(() async {
    final current = journey;
    if (current == null || !canStartDisplacement(stop, journeyStarted: current.started)) return;
    await engine.enqueue(_op(OpKind.displacement, stop, payload: {'at': _clock().toUtc().toIso8601String()}));
    notifyListeners();
    unawaited(drainOutbox());
  });

  /// Etapa 1: chegada ao endereço (vale para todas as paradas do grupo informadas).
  Future<void> confirmArrival(List<Stop> stops) => _action(() async {
    final current = journey;
    if (current == null) return;
    final ready = stops.where((s) => stepFor(s, journeyStarted: current.started) == StopStep.confirmArrival).toList();
    if (ready.isEmpty) return;
    final fix = await _requireFix();
    for (final stop in ready) {
      await engine.enqueue(_op(OpKind.arrive, stop, payload: fix.toPayload()));
    }
    notifyListeners();
    unawaited(drainOutbox());
  });

  /// Etapa 2: coleta/entrega confirmada com evidência fotográfica.
  Future<void> confirmOperations(List<StopConfirmation> items, List<String> photoPaths) => _action(() async {
    final current = journey;
    if (current == null || items.isEmpty) return;
    if (photoPaths.isEmpty) throw StateError('Tire ao menos uma foto de evidência.');
    for (final item in items) {
      if (stepFor(item.stop, journeyStarted: current.started) != StopStep.confirmOperation) {
        throw StateError('Confirme a chegada ao endereço antes de registrar a operação.');
      }
      if (item.recipient.trim().length < 2) {
        throw StateError('Informe quem entregou ou recebeu o equipamento.');
      }
    }
    final fix = await _requireFix();
    for (final item in items) {
      final id = engine.newId();
      final saved = await _keepPhotos(id, photoPaths);
      await engine.enqueue(
        _op(
          OpKind.confirm,
          item.stop,
          id: id,
          payload: {
            ...fix.toPayload(),
            'target': item.stop.isPickup ? 'collected' : 'delivered',
            'recipient': item.recipient.trim(),
            'notes': item.notes.trim(),
            'photos': saved,
          },
        ),
      );
    }
    await discardTemporaryPhotos(photoPaths);
    notifyListeners();
    unawaited(drainOutbox());
  });

  Future<void> addExpense({
    required String category,
    required double amount,
    required String description,
    double? liters,
  }) => _action(() async {
    final current = _server;
    if (current == null || !current.started) throw StateError('A jornada precisa estar iniciada.');
    if (amount <= 0 || amount > 100000) throw StateError('Informe um valor válido.');
    if (description.trim().isEmpty) throw StateError('Informe a descrição.');
    if (category == 'fuel' && (liters == null || liters <= 0)) throw StateError('Informe os litros abastecidos.');
    await engine.enqueue(
      _op(
        OpKind.expense,
        null,
        payload: {
          'category': category,
          'amount': amount,
          'description': description.trim(),
          'liters': category == 'fuel' ? liters : null,
        },
      ),
    );
    notifyListeners();
    unawaited(drainOutbox());
  });

  Future<LocationFix> _requireFix() async {
    final fix = await location.current();
    if (fix == null) {
      throw StateError('Não foi possível obter a localização. Ative o GPS e tente em local aberto.');
    }
    return fix;
  }

  // ── Fotos ─────────────────────────────────────────────────────────────────────────────
  Future<String?> capturePhoto() async {
    try {
      final path = await photos.capture();
      if (path == null) return null;
      final size = await File(path).length();
      if (size <= 0 || size > 8 * 1024 * 1024) {
        message = 'Foto inválida ou maior que 8 MB. Tire outra.';
        notifyListeners();
        return null;
      }
      return path;
    } catch (e) {
      message = 'Não foi possível abrir a câmera. Verifique a permissão do aplicativo.';
      notifyListeners();
      return null;
    }
  }

  Future<List<String>> _keepPhotos(String opId, List<String> temp) async {
    final dir = engine.store.photoDir(opId);
    await dir.create(recursive: true);
    final saved = <String>[];
    for (final (index, path) in temp.indexed) {
      final target = '${dir.path}${Platform.pathSeparator}$index.jpg';
      await File(path).copy(target);
      saved.add(target);
    }
    return saved;
  }

  Future<void> discardTemporaryPhotos(List<String> paths) async {
    for (final path in paths) {
      try {
        await File(path).delete();
      } on FileSystemException {
        // já removida
      }
    }
  }

  // ── Histórico ─────────────────────────────────────────────────────────────────────────
  Future<void> loadHistory({bool reset = false}) async {
    final uid = backend.userId;
    if (uid == null || historyLoading || org.isEmpty) return;
    historyLoading = true;
    notifyListeners();
    final key = 'history_${uid}_$org';
    final session = _session;
    try {
      final page = reset ? 0 : history.length ~/ 10;
      final data = await backend.history(org, page);
      if (_stale(session, uid)) return;
      final items = rows(data['rows']);
      history = reset || page == 0 ? items : [...history, ...items];
      historyTotal = (data['total'] as num?)?.toInt() ?? history.length;
      if (page == 0) await local.write(key, {'rows': items, 'total': historyTotal});
    } catch (_) {
      if (history.isEmpty) {
        final cached = await local.read(key);
        history = rows(cached?['rows']);
        historyTotal = (cached?['total'] as num?)?.toInt() ?? history.length;
      }
    } finally {
      historyLoading = false;
      if (session != _session) unawaited(_purgeCaches(uid));
      notifyListeners();
    }
  }

  // ── Termos, empresa, atualização ──────────────────────────────────────────────────────
  Future<void> acceptTerm() => _action(() async {
    final term = pendingTerms.firstOrNull;
    if (term == null) return;
    await backend.acceptTerm(org, term);
    await refresh();
  });

  Future<void> switchOrganization(String organizationId) async {
    if (journey != null && journey!.started) return;
    if (hasUnsynced) return;
    _preferredOrg = organizationId;
    await _savePrefs();
    _server = null;
    _access = {};
    await refresh();
  }

  Future<void> checkForUpdate() async {
    update = await updates.latest();
    notifyListeners();
  }

  // ── Infraestrutura ────────────────────────────────────────────────────────────────────
  Future<void> _action(Future<void> Function() run) async {
    if (busy) return;
    busy = true;
    message = '';
    notifyListeners();
    try {
      await run();
    } on StateError catch (e) {
      message = e.message;
    } catch (e) {
      final kind = classifyError(e);
      if (kind == ErrorClass.network) online = false;
      message = friendlyMessage(e);
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  void clearMessage() {
    message = '';
    notifyListeners();
  }

  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _poll?.cancel();
    _retry?.cancel();
    _debounce?.cancel();
    _unlisten?.call();
    unawaited(_authSub?.cancel());
    unawaited(_netSub?.cancel());
    tracking.dispose();
    engine.dispose();
    super.dispose();
  }
}
