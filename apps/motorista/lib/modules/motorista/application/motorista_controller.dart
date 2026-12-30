import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/core/network/connection.dart';
import 'package:motorista_union/core/notifications/message_source.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/infrastructure/driver_api.dart';
import 'package:motorista_union/core/network/error_class.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/domain/earnings.dart';
import 'package:motorista_union/modules/motorista/domain/file_signature.dart';
import 'package:motorista_union/modules/motorista/domain/incident.dart';
import 'package:motorista_union/modules/motorista/domain/job_media.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/journey_changes.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';
import 'package:motorista_union/modules/motorista/application/confirm_drafts.dart';
import 'package:motorista_union/modules/motorista/domain/confirm_draft.dart';
import 'package:motorista_union/modules/motorista/domain/delivery_payment.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/domain/profile.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';

/// Uma operação dentro da confirmação em grupo.
class StopConfirmation {
  const StopConfirmation(this.stop, {required this.recipient, this.notes = '', this.payment});
  final Stop stop;
  final String recipient;
  final String notes;

  /// Obrigatório quando o CRM definiu o valor a receber na entrega.
  final DeliveryPayment? payment;
}

/// Etapa do início da jornada, para o botão mostrar o que está acontecendo.
enum StartPhase { idle, locating, starting }

/// Estado e ações do aplicativo. A tela só lê daqui; toda regra de negócio e toda chamada de
/// rede passam por este controlador (e pelo servidor, que é a autoridade).
class MotoristaController extends ChangeNotifier implements MessageSource {
  MotoristaController({
    required this.backend,
    required this.local,
    required this.engine,
    required this.tracking,
    required this.permissions,
    required this.location,
    required this.photos,
    required this.labels,
    required this.userId,
    required this.org,
    required this.sessionExpired,
    this._connectivity,
    this.notifier = const SilentNotifier(),
    this.pushActive,
    this.appVersion = '',
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  final DriverBackend backend;
  final LocalStore local;
  final SyncEngine engine;
  final TrackingController tracking;
  final PermissionPort permissions;
  final LocationPort location;
  final PhotoPort photos;
  final LabelCache labels;
  final NotifierPort notifier;

  /// Com o push ligado, o aviso em segundo plano vem do servidor (evita notificação repetida).
  final bool Function()? pushActive;

  /// Jornada pedida por uma notificação tocada; a tela inicial abre e limpa.
  String? linkedShift;
  final String appVersion;

  /// Usuário e empresa deste módulo: fixos durante toda a vida do controlador. Trocar de
  /// empresa descarta este controlador e cria outro.
  final String userId;
  final String org;

  /// Avisa a sessão central que o servidor recusou as credenciais.
  final Future<void> Function(String notice) sessionExpired;
  final Stream<bool>? _connectivity;
  final DateTime Function() _clock;

  /// `true` depois da primeira leitura da jornada (do servidor ou do cache).
  bool loaded = false;
  @override
  String message = '';
  @override
  FeedbackTone messageTone = FeedbackTone.info;
  bool busy = false;

  /// Comunicação com o servidor; sozinho tenta de novo com espera crescente.
  late final ConnectionMonitor link = ConnectionMonitor(retry: () => refresh(light: true))..addListener(notifyListeners);
  bool get online => link.reachable;

  /// O servidor respondeu, mas a leitura da jornada ou o envio falhou.
  bool loadFailed = false;

  SyncState get syncState => syncStateOf(
    problem: link.problem,
    loadFailed: loadFailed,
    sending: engine.draining,
    pending: pendingCount,
    rejected: failedOps.length,
  );

  /// Tentativa pedida pelo motorista no aviso de falha.
  Future<void> retrySync() async {
    await refresh();
    if (engine.hasWork) await drainOutbox();
  }
  bool finishing = false;
  DateTime? lastSyncAt;
  PermissionReport permissionReport = const PermissionReport.unknown();
  StartPhase startPhase = StartPhase.idle;
  DateTime? _settingsAt;
  DateTime? _statusAt;
  String _statusKey = '';

  Journey? _server;
  bool _confirmed = false;
  List<Json> history = [];
  int historyTotal = 0;
  bool historyLoading = false;

  Future<void>? _inflight;
  bool _again = false;
  bool _foreground = true;
  bool _disposed = false;

  /// Geração da sessão: sobe ao sair da conta. Respostas de rede que chegam depois disso não
  /// gravam nem exibem dados da conta anterior.
  int _session = 0;
  Timer? _poll;
  Timer? _retry;
  Timer? _debounce;
  Timer? _signal;
  StreamSubscription<bool>? _netSub;
  VoidCallback? _unlisten;
  String _listeningShift = '';

  // ── Leitura ───────────────────────────────────────────────────────────────────────────
  /// Jornada do servidor com as confirmações locais ainda não enviadas por cima.
  Journey? get journey => _server == null ? null : applyPending(_server!, engine.ops);
  bool get hasJourney => _server != null;
  int get pendingCount => engine.pending.length;
  List<PendingOp> get failedOps => engine.failed;
  bool get hasUnsynced => engine.ops.any((o) => !o.failed && o.kind != OpKind.syncEvidence);

  /// Motivo pelo qual a empresa não pode ser trocada agora; `null` quando pode.
  String? get switchBlocker {
    if (journey?.started ?? false) return 'Encerre a jornada em andamento antes de trocar de empresa.';
    if (hasUnsynced) return 'Aguarde o envio dos registros pendentes antes de trocar de empresa.';
    return null;
  }

  /// Aviso da tela de atualização; a jornada nunca impede instalar.
  String? get updateNotice => (journey?.started ?? false)
      ? 'O rastreamento pode ser interrompido brevemente durante a instalação. Abra o aplicativo ao terminar.'
      : null;

  /// Antes de o instalador substituir o aplicativo: espera a ação em andamento terminar de
  /// gravar e confirma a fila no aparelho. A jornada, o GPS e a sessão não são tocados.
  Future<void> prepareForUpdate() async {
    for (var i = 0; busy && i < 100; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    await engine.persist();
  }

  /// O que o usuário perde ao sair da conta agora; `null` quando nada.
  String? get logoutWarning {
    if (journey?.started ?? false) return 'Há uma jornada em andamento. Ao sair, o rastreamento será interrompido.';
    if (hasUnsynced) return 'Há registros ainda não enviados. Eles ficam guardados neste aparelho até você entrar de novo.';
    return null;
  }

  TrackingSettings get trackingSettings => tracking.settings;

  /// Situação do GPS para o cabeçalho da jornada.
  GpsState get gpsState => gpsStateOf(
    tracked: (journey?.started ?? false) || tracking.running,
    permitted: permissionReport.location && permissionReport.precise,
    serviceEnabled: permissionReport.serviceEnabled,
    running: tracking.running,
    searching: tracking.searching,
    fixAt: tracking.lastFix?.at,
    accuracy: tracking.lastFix?.accuracy,
    now: _clock(),
    staleAfterSeconds: tracking.settings.staleAfterSeconds,
  );

  /// O SDK só religa sem abrir telas de permissão quando tudo já foi concedido.
  bool get _canRestartTracker =>
      _foreground &&
      permissionReport.canStart &&
      permissionReport.background &&
      permissionReport.notifications &&
      permissionReport.activity;

  /// Confere o sinal no aparelho e o que o servidor recebeu; religa o GPS se algo parou.
  Future<void> checkSignal() async {
    if (_disposed || !_foreground || !(journey?.started ?? false)) return;
    await tracking.probe(location);
    if (_disposed || !tracking.running) return;
    final stale = Duration(seconds: tracking.settings.staleAfterSeconds);
    final fix = tracking.lastFix;
    final server = _server;
    final recorded = server?.trackerLastRecorded;
    final serverTime = server?.serverTime;
    final String? reason = fix == null || _clock().difference(fix.at) > stale
        ? 'sem posição no aparelho'
        : online && _confirmed && serverTime != null && (recorded == null || serverTime.difference(recorded) > stale)
        ? 'servidor sem posições recentes'
        : null;
    if (reason != null) await tracking.recover(canRestart: _canRestartTracker, reason: reason);
  }

  /// Foto real do equipamento da parada: a etiqueta; sem etiqueta, a foto do cadastro na OS.
  File? labelFile(Stop stop) =>
      (stop.labelPath == null ? null : labels.cached(stop.labelPath!)) ??
      labels.cached(_photoKey(stop, MediaGroup.label)) ??
      labels.cached(_photoKey(stop, MediaGroup.equipment));

  String _photoKey(Stop stop, MediaGroup group) => 'stop:${stop.id}:${group.code}';

  /// Paradas cujas fotos já foram consultadas há pouco, para não repetir a cada atualização.
  final Map<String, DateTime> _photoChecked = {};

  final Map<String, (Future<String?>, DateTime)> _mediaUrls = {};

  /// Fotos e vídeos da parada, lidos só quando o motorista abre a tela.
  Future<List<JobMedia>> stopMedia(Stop stop) async {
    final rows = await backend.jobMedia(org, stop.id);
    final seen = <String>{};
    return rows.map(JobMedia.fromJson).nonNulls.where((m) => seen.add(m.key)).toList()..sort((a, b) => a.group.index.compareTo(b.group.index));
  }

  /// URL temporária do arquivo, reaproveitada enquanto vale: rolar a tela ou reabrir a foto
  /// não pede outra URL nem baixa de novo a imagem que ainda está na memória.
  Future<String?> mediaUrl(JobMedia media) {
    final cached = _mediaUrls[media.key];
    if (cached != null && _clock().difference(cached.$2) < const Duration(minutes: 8)) return cached.$1;
    final request = backend.signedMediaUrl(media.bucket, media.path);
    _mediaUrls[media.key] = (request, _clock());
    // Falha ou arquivo indisponível não fica guardado: a próxima tentativa pede de novo.
    unawaited(request.then((url) {
      if (url == null) _mediaUrls.remove(media.key);
    }, onError: (_) {
      _mediaUrls.remove(media.key);
    }));
    return request;
  }

  // ── Despesas ───────────────────────────────────────────────────────────────────────────
  /// Despesas já enviadas da jornada; sem internet, as da última leitura.
  Future<List<Json>> shiftExpenses(String shift) async {
    final uid = userId;
    final session = _session;
    final key = 'expenses_${uid}_$shift';
    try {
      final data = await backend.expenses(org, shift);
      if (_stale(session, uid)) return const [];
      await local.write(key, {'rows': data});
      return data;
    } catch (_) {
      return rows((await local.read(key))?['rows']);
    }
  }

  // ── Ocorrências ───────────────────────────────────────────────────────────────────────
  Map<String, List<Incident>> _incidents = {};

  List<Incident> incidentsOf(String jobId) => _incidents[jobId] ?? const [];

  /// Motivo da última recusa de foto, vídeo ou anexo, para a tela mostrar no próprio modal.
  String mediaError = '';

  void _mediaProblem(String text) {
    mediaError = message = text;
    messageTone = FeedbackTone.error;
    notifyListeners();
  }

  /// Registros recusados pelo servidor nesta operação (aparecem no cartão dela).
  List<PendingOp> failedFor(String jobId) =>
      [for (final op in engine.failed) if (op.jobId == jobId && op.kind != OpKind.syncEvidence) op];

  Future<void> loadIncidents() async {
    final current = _server;
    if (current == null || !online) return;
    final uid = userId;
    final session = _session;
    try {
      final data = await backend.incidents(org, [for (final s in current.stops) s.id]);
      if (_stale(session, uid)) return;
      final next = <String, List<Incident>>{};
      for (final row in data) {
        final incident = Incident.fromJson(row);
        next.putIfAbsent(incident.jobId, () => []).add(incident);
      }
      _incidents = next;
      notifyListeners();
    } catch (_) {
      // Ocorrências são um apoio: a falha não atrapalha a jornada.
    }
  }

  /// Registro imediato (exige internet). Devolve a mensagem de erro, ou `null` se registrou.
  Future<String?> reportIncident(Stop stop, String category, String description) async {
    final error = await _action(() async {
      final text = description.trim();
      if (!incidentCategories.containsKey(category)) throw StateError('Escolha o tipo da ocorrência.');
      if (text.isEmpty) throw StateError('Descreva o que aconteceu.');
      await _requireServer('Conecte-se à internet para registrar a ocorrência.');
      await backend.reportIncident(org, stop.id, category, text);
    });
    if (error == null) await loadIncidents();
    return error;
  }

  // ── Ciclo de vida ─────────────────────────────────────────────────────────────────────
  Future<void> start() async {
    await engine.load(userId);
    final cached = await local.read('tracking_settings_$org');
    if (cached != null) tracking.settings = TrackingSettings.fromJson(cached);
    // O aviso do sistema só dispara uma nova avaliação; quem decide é a resposta do servidor.
    _netSub = _connectivity?.listen(link.networkChanged);
    _startTimers();
    try {
      await refreshPermissions();
    } catch (_) {
      // a tela de permissões volta a conferir
    }
    await refresh();
    unawaited(checkSignal());
  }

  void _startTimers() {
    _poll?.cancel();
    _poll = Timer.periodic(snapshotPollInterval, (_) {
      if (_foreground && loaded) unawaited(refresh(light: true));
    });
    _retry?.cancel();
    _retry = Timer.periodic(outboxRetryInterval, (_) {
      if (engine.hasWork && !engine.draining && online) unawaited(drainOutbox());
    });
    _signal?.cancel();
    _signal = Timer.periodic(const Duration(seconds: 20), (_) => unawaited(checkSignal()));
    // Vale também em segundo plano: percebe cancelamento pela gestão e religa o GPS.
    tracking.watch(() async {
      if (!loaded) return;
      await refreshPermissions();
      await refresh(light: true);
    });
  }

  /// Toque numa notificação: atualiza antes de abrir a jornada indicada.
  Future<void> openLink(Map<String, String> data) async {
    _showNotice(data);
    if (loaded) await refresh();
    if (_disposed) return;
    linkedShift = data['shift_id'];
    notifyListeners();
  }

  /// Notificação recebida com o aplicativo aberto: a tela se atualiza (e anuncia a mudança).
  void onPush(Map<String, String> data) {
    _showNotice(data);
    if (loaded) unawaited(refresh(light: true));
  }

  void _showNotice(Map<String, String> data) {
    if (data['event'] != 'notice') return;
    messageTone = FeedbackTone.info;
    message = '${data['title'] ?? 'Aviso'}: ${data['body'] ?? ''}';
    notifyListeners();
  }

  void setForeground(bool value) {
    _foreground = value;
    link.setForeground(value);
    if (value && loaded) unawaited(_resume());
  }

  /// Volta do segundo plano: não supõe que o serviço sobreviveu. Atualiza, pede uma posição e
  /// religa o GPS se ela não chegar.
  Future<void> _resume() async {
    await refreshPermissions();
    await refresh();
    if (_disposed || !(journey?.started ?? false)) return;
    await tracking.sendFix();
    await checkSignal();
  }

  /// Encerra o módulo (saída da conta, troca de empresa, acesso revogado): o rastreamento para
  /// por completo, as assinaturas fecham e os dados de clientes em cache são apagados. A fila de
  /// registros ainda não enviados é preservada no aparelho.
  Future<void> shutdown() async {
    if (_disposed) return;
    _session++;
    _debounce?.cancel();
    _poll?.cancel();
    _retry?.cancel();
    _signal?.cancel();
    tracking.unwatch();
    _unlisten?.call();
    _unlisten = null;
    _listeningShift = '';
    try {
      await tracking.stopAll();
    } catch (_) {
      // já parado
    }
    await engine.unload();
    await _purgeCaches(userId);
    _server = null;
    _confirmed = false;
    loaded = false;
    history = [];
    _summaries.clear();
    _incidents = {};
    message = '';
    messageTone = FeedbackTone.info;
    notifyListeners();
    dispose();
  }

  /// Apaga do aparelho os dados de cliente em cache desta conta (a fila de envio, que ainda
  /// não foi entregue ao servidor, é preservada).
  Future<void> _purgeCaches(String? uid) async {
    if (uid != null) {
      await local.deletePrefix('snapshot_${uid}_');
      await local.deletePrefix('history_${uid}_');
      await local.deletePrefix('history_detail_${uid}_');
      await local.deletePrefix('expenses_${uid}_');
      await local.deletePrefix('profile_${uid}_');
      await local.deletePrefix('earnings_${uid}_');
    }
    await labels.prune(const {});
  }

  bool _stale(int session, String uid) => _disposed || session != _session || backend.userId != uid;

  Future<void> _expire(String notice) => sessionExpired(notice);

  // ── Atualização dos dados ─────────────────────────────────────────────────────────────
  /// `light`: só a jornada (usado pelo tempo real e pelo intervalo). Pedidos feitos durante uma
  /// leitura em andamento geram uma nova rodada: quem espera recebe o estado já atualizado.
  Future<void> refresh({bool light = false}) {
    if (backend.userId == null) return Future<void>.value();
    final running = _inflight;
    if (running != null) {
      _again = true;
      return running;
    }
    return _inflight = _refreshLoop().whenComplete(() => _inflight = null);
  }

  Future<void> _refreshLoop() async {
    do {
      _again = false;
      await _refreshOnce();
    } while (_again && !_disposed);
  }

  Future<void> _refreshOnce() async {
    if (backend.userId == null) return;
    final uid = userId;
    final session = _session;
    try {
      await _loadSettings(session, uid);
      await _loadSnapshot(uid, session);
      if (_stale(session, uid)) return;
      loaded = true;
      notifyListeners();
      _bindRealtime();
      await _reconcileTracking();
      if (online && engine.hasWork) {
        final changed = await _drain();
        if (changed) await _loadSnapshot(uid, session);
      }
      unawaited(_cacheLabels(session, uid).catchError((Object _) {}));
      unawaited(loadIncidents());
    } finally {
      // Encerrou durante a consulta: apaga o que essa consulta possa ter gravado.
      if (session != _session) unawaited(_purgeCaches(uid));
      notifyListeners();
    }
  }

  /// Parâmetros de GPS da empresa, no máximo a cada 10 minutos. Falha mantém os atuais.
  Future<void> _loadSettings(int session, String uid) async {
    final last = _settingsAt;
    if (!online || (last != null && _clock().difference(last) < const Duration(minutes: 10))) return;
    try {
      final value = TrackingSettings.fromJson(await backend.trackingSettings(org));
      if (_stale(session, uid)) return;
      _settingsAt = _clock();
      tracking.settings = value;
      await local.write('tracking_settings_$org', value.toJson());
    } catch (_) {
      // sem rede ou sem a configuração: segue com o que já tem
    }
  }

  /// Sempre tenta o servidor: é a própria tentativa que diz se a conexão voltou.
  Future<void> _loadSnapshot(String uid, int session) async {
    final key = 'snapshot_${uid}_$org';
    try {
      final snap = await backend.snapshot(org);
      if (_stale(session, uid)) return;
      link.succeeded();
      loadFailed = false;
      final previous = _server;
      _server = snap == null ? null : Journey.fromSnapshot(org, snap);
      _confirmed = true;
      lastSyncAt = _clock();
      message = '';
      if (loaded) _announce(journeyChanges(previous, _server));
      await local.write(key, {'journey': snap, 'saved_at': lastSyncAt!.toUtc().toIso8601String()});
      return;
    } catch (e) {
      if (_stale(session, uid)) return;
      final kind = classifyError(e);
      if (kind == ErrorClass.auth) {
        await _expire('Sessão expirada. Entre novamente.');
        return;
      }
      if (kind == ErrorClass.rejected) {
        link.succeeded();
        loadFailed = true;
        message = friendlyMessage(e);
        messageTone = FeedbackTone.error;
      } else {
        _communicationFailed(e);
      }
    }
    _confirmed = false;
    final cached = await local.read(key);
    final snap = cached?['journey'];
    _server = snap == null ? null : Journey.fromSnapshot(org, asJson(snap));
    lastSyncAt = parseDate(cached?['saved_at']);
  }

  /// Mudanças da gestão: notificação com o aplicativo em segundo plano, aviso na tela se aberto.
  void _announce(List<JourneyNotice> changes) {
    if (changes.isEmpty) return;
    if (_foreground) {
      final first = changes.first;
      messageTone = FeedbackTone.info;
      message = changes.length == 1 ? '${first.title}: ${first.body}' : '${changes.length} mudanças na sua jornada.';
    } else if (pushActive?.call() != true) {
      for (final change in changes.take(3)) {
        unawaited(notifier.show(change.title, change.body));
      }
    }
  }

  void _bindRealtime() {
    final shift = _server?.id ?? '';
    if (shift == _listeningShift) return;
    _unlisten?.call();
    _unlisten = null;
    _listeningShift = '';
    // Sem servidor a assinatura fica para a próxima leitura que der certo.
    if (shift.isEmpty || !online) return;
    try {
      _unlisten = backend.listenChanges(org, shift, () {
        _debounce?.cancel();
        _debounce = Timer(const Duration(milliseconds: 700), () => unawaited(refresh(light: true)));
      });
      _listeningShift = shift;
    } catch (_) {
      // Sem tempo real, o intervalo de atualização cobre.
    }
  }

  Future<void> _reconcileTracking() async {
    final uid = backend.userId;
    if (uid == null || uid != userId) return;
    final wasRunning = tracking.running;
    await tracking.reconcile(
      journey: _server,
      serverConfirmed: _confirmed,
      userId: uid,
      finishing: finishing,
      verify: backend.verifyTracker,
      enroll: backend.enrollTracker,
      canRestart: _canRestartTracker,
    );
    if (!wasRunning && tracking.running) unawaited(checkSignal());
    await _reportStatus();
  }

  /// Diagnóstico do aparelho para a gestão: só com jornada iniciada, ao mudar ou a cada minuto.
  Future<void> _reportStatus() async {
    final shift = _server;
    if (!online || !_confirmed || shift == null || !shift.started || tracking.transferRequired) return;
    final r = permissionReport;
    final status = <String, dynamic>{
      'gps_enabled': r.serviceEnabled,
      'location_permission': r.location && r.precise,
      'background_permission': r.background,
      'battery_unrestricted': r.batteryUnrestricted,
      'notifications': r.notifications,
      'tracking_running': tracking.running,
      'pending_count': pendingCount,
      'app_version': appVersion,
    };
    final key = '${shift.id}|${status.values.join('|')}';
    final last = _statusAt;
    if (key == _statusKey && last != null && _clock().difference(last) < const Duration(seconds: 60)) return;
    try {
      await backend.reportDeviceStatus(org, shift.id, status);
      _statusKey = key;
      _statusAt = _clock();
    } catch (_) {
      // diagnóstico é opcional
    }
  }

  Future<void> refreshPermissions() async {
    final report = await permissions.check();
    if (_disposed) return;
    permissionReport = report;
    notifyListeners();
  }

  /// Baixa a foto de cada parada. A jornada só informa a etiqueta de entrega pendente; coleta,
  /// parada concluída e jornada aberta antes da atualização usam a lista de mídias da parada.
  Future<void> _cacheLabels(int session, String uid) async {
    final current = _server;
    if (current == null || !online) return;
    final keep = <String>{};
    for (final stop in current.stops.where((s) => !s.isCancelled)) {
      final path = stop.labelPath;
      final labelKey = _photoKey(stop, MediaGroup.label);
      final equipmentKey = _photoKey(stop, MediaGroup.equipment);
      keep.addAll([?path, labelKey, equipmentKey]);
      if (_stale(session, uid)) return;
      try {
        if (path != null) {
          if (labels.cached(path) == null) await _downloadPhoto(session, uid, path, await backend.signedLabelUrl(path));
          if (labels.cached(path) != null) continue;
        }
        if (labels.cached(labelKey) != null) continue;
        final checked = _photoChecked[stop.id];
        if (checked != null && _clock().difference(checked) < const Duration(minutes: 10)) continue;
        final photos = (await stopMedia(stop)).where((m) => !m.isVideo);
        final label = photos.where((m) => m.group == MediaGroup.label).firstOrNull;
        final media = label ?? photos.where((m) => m.group == MediaGroup.equipment).firstOrNull;
        if (media != null) {
          final key = label != null ? labelKey : equipmentKey;
          if (labels.cached(key) == null) {
            await _downloadPhoto(session, uid, key, await backend.signedMediaUrl(media.bucket, media.path));
            if (labels.cached(key) == null) continue;
          }
        }
        _photoChecked[stop.id] = _clock();
      } catch (_) {
        // A foto é um apoio; a falha não atrapalha a jornada.
      }
    }
    if (_stale(session, uid)) {
      await labels.prune(const {});
      return;
    }
    await labels.prune(keep);
    if (!_disposed) notifyListeners();
  }

  Future<void> _downloadPhoto(int session, String uid, String key, String? url) async {
    if (url == null || _stale(session, uid)) return;
    final client = HttpClient();
    try {
      final request = await client.getUrl(Uri.parse(url)).timeout(const Duration(seconds: 20));
      final response = await request.close().timeout(const Duration(seconds: 20));
      if (response.statusCode != 200) return;
      final bytes = await response.fold<List<int>>([], (all, chunk) => all..addAll(chunk));
      if (bytes.isNotEmpty && bytes.length < 8 * 1024 * 1024 && !_stale(session, uid)) await labels.save(key, bytes);
    } finally {
      client.close();
    }
  }

  // ── Fila de envio ─────────────────────────────────────────────────────────────────────
  Future<void> drainOutbox() async {
    final uid = backend.userId;
    if (uid == null || uid != userId) return;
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
        _communicationFailed(engine.lastFailure);
      case DrainOutcome.authRequired:
        await _expire('Sessão expirada. Entre novamente para enviar os registros guardados.');
        return false;
      case DrainOutcome.completed:
        // Só um envio de verdade prova que o servidor respondeu.
        if (engine.ops.length != before) link.succeeded();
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
  /// Permissões, GPS, posição atual, início no servidor e só então o rastreamento contínuo.
  Future<void> startJourney() => _action(() async {
    final current = _server;
    if (current == null || current.started) return;
    await _requireServer('Sem comunicação com o servidor. Confira a internet e tente novamente.');
    await refreshPermissions();
    if (!permissionReport.canStart) throw StateError(permissionReport.guidance.first);
    try {
      _phase(StartPhase.locating);
      final fix = await location.fresh(maxAccuracyMeters: tracking.settings.maxFixAccuracyMeters);
      _phase(StartPhase.starting);
      tracking.authorizeEnrollment(current.id);
      try {
        await backend.startJourney(org, current.id, fix);
      } catch (e) {
        // A resposta pode ter se perdido com a jornada já iniciada: confere antes de falhar.
        await refresh();
        if (!(_server?.started ?? false)) {
          if (classifyError(e) == ErrorClass.network) {
            throw StateError('Falha de conexão ao iniciar a jornada. Tente novamente.');
          }
          rethrow;
        }
      }
      await refresh();
      await tracking.sendFix();
      messageTone = tracking.running ? FeedbackTone.success : FeedbackTone.warning;
      message = tracking.running
          ? 'Jornada iniciada.'
          : 'Jornada iniciada, mas o GPS não ligou. ${tracking.error}'.trim();
    } finally {
      _phase(StartPhase.idle);
    }
  });

  /// Troca excepcional, solicitada expressamente pelo motorista após o aviso da interface.
  Future<void> transferGpsHere() => _action(() async {
    final current = _server;
    if (current == null || !current.started || !tracking.transferRequired) return;
    await _requireServer('Conecte-se à internet para transferir o GPS.');
    await refreshPermissions();
    if (!permissionReport.canStart) throw StateError(permissionReport.guidance.first);
    tracking.authorizeEnrollment(current.id);
    await refresh();
    if (!tracking.running) throw StateError(tracking.error);
    messageTone = FeedbackTone.success;
    message = 'GPS vinculado a este aparelho.';
  });

  void _phase(StartPhase value) {
    startPhase = value;
    notifyListeners();
  }

  Future<String?> finishJourney(String notes) => _action(() async {
    final current = _server;
    if (current == null) return;
    await _requireServer('Conecte-se à internet para encerrar a jornada.');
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
    // Posição final enquanto a jornada ainda está aberta.
    await tracking.sendFix();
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
    userId: userId,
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
    unawaited(tracking.sendFix());
    notifyListeners();
    unawaited(drainOutbox());
  });

  /// Confirmação única de coleta/entrega com evidência fotográfica. Devolve a mensagem de
  /// erro, ou `null` quando o registro foi guardado para envio.
  Future<String?> confirmOperations(List<StopConfirmation> items, List<String> photoPaths, {String? paymentPhoto, List<String> paymentPhotos = const []}) => _action(() async {
    final current = journey;
    if (current == null || items.isEmpty) return;
    if (photoPaths.isEmpty && items.any((i) => i.stop.requiresEvidence)) {
      throw StateError('Tire ao menos uma foto ou grave um vídeo de evidência.');
    }
    for (final item in items) {
      if (stepFor(item.stop, journeyStarted: current.started) != StopStep.confirmOperation) {
        throw StateError('Esta operação não está disponível para confirmação.');
      }
      if (item.recipient.trim().length < 2) {
        throw StateError('Informe quem entregou ou recebeu o equipamento.');
      }
      if (!item.stop.isPickup && item.stop.collectPayment) {
        final problem = paymentError(item.stop, item.payment);
        if (problem != null) throw StateError(problem);
      }
    }
    bool needsPayment(StopConfirmation item) => !item.stop.isPickup && item.stop.collectPayment;
    final proofs = [...paymentPhotos, if (paymentPhoto != null) paymentPhoto];
    if (proofs.isEmpty && items.any((item) => needsPayment(item) && !(item.payment?.requestConfirmation ?? false))) {
      throw StateError('Fotografe o comprovante de pagamento.');
    }
    final fix = await _requireFix();
    for (final item in items) {
      final id = engine.newId();
      final saved = await _keepPhotos(id, photoPaths);
      final payments = needsPayment(item) ? [for (final (index, path) in proofs.indexed) await _keepPayment(id, path, index: index)] : <String>[];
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
            if (payments.isNotEmpty) 'payment': payments.first,
            if (payments.isNotEmpty) 'payments': payments,
            if (needsPayment(item) && item.stop.paymentAmount != null) 'payment_info': item.payment!.toPayload(item.stop),
          },
        ),
      );
    }
    await discardTemporaryPhotos([...photoPaths, ...proofs]);
    // Registrado na fila: o rascunho não tem mais o que recuperar.
    for (final item in items) {
      await discardDraft(item.stop);
    }
    unawaited(tracking.sendFix());
    notifyListeners();
    unawaited(drainOutbox());
  });

  Future<String?> addExpense({
    required String category,
    required double amount,
    required String description,
    double? liters,
    String? receipt,
  }) => _action(() async {
    final current = _server;
    if (current == null || !current.started) throw StateError('A jornada precisa estar iniciada.');
    if (amount <= 0 || amount > 100000) throw StateError('Informe um valor válido.');
    if (description.trim().isEmpty) throw StateError('Informe a descrição.');
    if (category == 'fuel' && (liters == null || liters <= 0)) throw StateError('Informe os litros abastecidos.');
    final id = engine.newId();
    String? saved;
    if (receipt != null) {
      final dir = engine.store.photoDir(id);
      await dir.create(recursive: true);
      saved = '${dir.path}${Platform.pathSeparator}receipt.${photoExtension(receipt)}';
      await File(receipt).copy(saved);
    }
    await engine.enqueue(
      _op(
        OpKind.expense,
        null,
        id: id,
        payload: {
          'category': category,
          'amount': amount,
          'description': description.trim(),
          'liters': category == 'fuel' ? liters : null,
          'receipt': ?saved,
        },
      ),
    );
    if (receipt != null) await discardTemporaryPhotos([receipt]);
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

  // ── Rascunhos de confirmação ──────────────────────────────────────────────────────────
  late final ConfirmDrafts drafts = ConfirmDrafts(local, clock: _clock);

  Future<ConfirmDraft?> readDraft(Stop stop) => drafts.read(userId, org, stop.id);

  Future<void> saveDraft(Stop stop, ConfirmDraft draft) =>
      draft.hasContent(stop.customerName) ? drafts.save(userId, org, stop.id, draft) : drafts.discard(userId, org, stop.id);

  Future<void> discardDraft(Stop stop) => drafts.discard(userId, org, stop.id);

  /// Devolve ao rascunho uma confirmação recusada por falta do recebimento, para o motorista
  /// informar o pagamento sem refazer as fotos.
  Future<String?> reopenForPayment(Stop stop, PendingOp op) => _action(() async {
    final payments = op.paymentPaths;
    await drafts.save(
      userId,
      org,
      stop.id,
      ConfirmDraft(
        recipient: str(op.payload['recipient']),
        notes: str(op.payload['notes']),
        evidences: [for (final path in op.evidencePaths) DraftFile(drafts.keep(stop.id, path))],
        payment: [for (final payment in payments) DraftFile(drafts.keep(stop.id, payment))],
      ),
    );
    await engine.discard(op.id);
    notifyListeners();
  });

  // ── Fotos ─────────────────────────────────────────────────────────────────────────────
  static const _maxPhotoBytes = 8 * 1024 * 1024;
  static const _maxVideoBytes = 50 * 1024 * 1024;

  Future<String?> capturePhoto() async {
    mediaError = '';
    try {
      final path = await photos.capture();
      if (path == null) return null;
      final size = await File(path).length();
      if (size <= 0 || size > _maxPhotoBytes) {
        _mediaProblem('Foto inválida ou maior que 8 MB. Tire outra.');
        return null;
      }
      if ((await _format(path))?.isPhoto != true) {
        _mediaProblem('O arquivo não é uma foto válida. Tire outra.');
        return null;
      }
      return path;
    } catch (e) {
      _mediaProblem('Não foi possível abrir a câmera. Verifique a permissão do aplicativo.');
      return null;
    }
  }

  Future<MediaFormat?> _format(String path) async {
    final reader = await File(path).open();
    try {
      return sniffMediaFormat(await reader.read(32));
    } finally {
      await reader.close();
    }
  }

  /// Grava um vídeo de evidência (até [maxVideoSeconds] s, 50 MB). Devolve `null` se cancelado ou inválido.
  Future<String?> captureVideo() async {
    mediaError = '';
    try {
      final path = await photos.captureVideo();
      if (path == null) return null;
      final size = await File(path).length();
      if (size <= 0 || size > _maxVideoBytes) {
        _mediaProblem('Vídeo inválido ou maior que 50 MB. Grave outro, de até $maxVideoSeconds segundos.');
        return null;
      }
      if ((await _format(path))?.isVideo != true || videoExtension(path) == null) {
        _mediaProblem('Formato de vídeo não suportado. Grave pelo aplicativo.');
        return null;
      }
      return path;
    } catch (e) {
      _mediaProblem('Não foi possível abrir a câmera. Verifique a permissão do aplicativo.');
      return null;
    }
  }

  Future<List<String>> _keepPhotos(String opId, List<String> temp) async {
    final dir = engine.store.photoDir(opId);
    await dir.create(recursive: true);
    final saved = <String>[];
    for (final (index, path) in temp.indexed) {
      final optimized = videoExtension(path) != null ? await optimizeVideoForUpload(path) : null;
      final source = optimized ?? path;
      final target = '${dir.path}${Platform.pathSeparator}$index.${videoExtension(source) ?? photoExtension(source)}';
      try {
        await File(source).copy(target);
        saved.add(target);
      } finally {
        if (optimized != null && optimized != path) {
          try {
            await File(optimized).delete();
          } on FileSystemException {
            // A cópia temporária pode já ter sido removida pelo sistema.
          }
        }
      }
    }
    return saved;
  }

  Future<String> _keepPayment(String opId, String temp, {int index = 0}) async {
    final dir = engine.store.photoDir(opId);
    await dir.create(recursive: true);
    final target = '${dir.path}${Platform.pathSeparator}payment${index == 0 ? '' : '-$index'}.${photoExtension(temp)}';
    await File(temp).copy(target);
    return target;
  }

  /// Arquivos escolhidos na galeria ou no gerenciador, com os mesmos limites da câmera.
  /// Cada aceito é copiado para uma pasta temporária do aplicativo: o que for apagado depois é
  /// sempre a cópia, nunca o original do usuário.
  Future<List<Attachment>> pickAttachments({required bool fromFiles, required bool videos, required int limit}) async {
    mediaError = '';
    final List<String> picked;
    try {
      picked = fromFiles ? await photos.pickFromFiles(videos: videos) : await photos.pickFromGallery(videos: videos);
    } catch (_) {
      return _reject('Não foi possível abrir ${fromFiles ? 'os arquivos' : 'a galeria'}.');
    }
    final accepted = <Attachment>[];
    var problem = picked.length > limit ? 'Só é possível anexar mais $limit arquivo(s).' : '';
    for (final path in picked.take(limit)) {
      try {
        final size = await File(path).length();
        final format = await _format(path);
        if (format == null || (format.isVideo && !videos)) {
          problem = videos ? 'Use fotos JPG, PNG ou WEBP, ou vídeos MP4, MOV ou WEBM.' : 'Use fotos JPG, PNG ou WEBP.';
          continue;
        }
        if (size <= 0 || size > (format.isVideo ? _maxVideoBytes : _maxPhotoBytes)) {
          problem = format.isVideo ? 'Vídeo maior que 50 MB.' : 'Foto maior que 8 MB.';
          continue;
        }
        Duration? duration;
        if (format.isVideo) {
          duration = await photos.videoDuration(path);
          // Um segundo de folga: a câmera pode encerrar um pouco depois do limite.
          if (duration == null || duration > const Duration(seconds: maxVideoSeconds + 1)) {
            problem = 'Vídeo com mais de $maxVideoSeconds segundos.';
            continue;
          }
        }
        accepted.add(Attachment(await _stage(path, format), duration: duration));
      } on FileSystemException {
        problem = 'Não foi possível ler o arquivo escolhido.';
      }
    }
    if (problem.isNotEmpty) _mediaProblem(problem);
    return accepted;
  }

  List<Attachment> _reject(String text) {
    _mediaProblem(text);
    return const [];
  }

  Future<String> _stage(String path, MediaFormat format) async {
    final dir = Directory('${Directory.systemTemp.path}${Platform.pathSeparator}union_anexos');
    await dir.create(recursive: true);
    final ext = switch (format) {
      MediaFormat.jpeg => 'jpg',
      _ => format.name,
    };
    final target = '${dir.path}${Platform.pathSeparator}${engine.newId()}.$ext';
    await File(path).copy(target);
    return target;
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

  // ── Perfil ────────────────────────────────────────────────────────────────────────────
  /// Totais e dados do perfil. Sem a consulta do servidor, o início da atividade vem da
  /// jornada mais antiga do histórico (uma única leitura) e os totais ficam sem valor.
  Future<ProfileSummary> profileSummary() async {
    final uid = userId;
    final session = _session;
    final key = 'profile_${uid}_$org';
    try {
      final data = await backend.profileSummary(org);
      if (data != null) {
        if (!_stale(session, uid)) await local.write(key, data);
        return ProfileSummary.fromJson(data);
      }
      return ProfileSummary(activeSince: await _oldestJourney());
    } catch (_) {
      final cached = await local.read(key);
      return cached != null ? ProfileSummary.fromJson(cached) : ProfileSummary(activeSince: _server?.startedAt);
    }
  }

  // ── Ganhos ────────────────────────────────────────────────────────────────────────────
  Future<Saved<Earnings>> earnings() =>
      _savedRead('earnings_${userId}_$org', () => backend.earnings(org), Earnings.fromJson);

  Future<Saved<JourneyEarnings>> journeyEarnings(String shift) => _savedRead(
    'earnings_${userId}_${org}_$shift',
    () => backend.journeyEarnings(org, shift),
    JourneyEarnings.fromJson,
  );

  /// Muda quando algo que altera os ganhos muda: paradas da jornada, fila de envio e conexão.
  String get earningsStamp =>
      '${journey?.id}|${journey?.stops.map((s) => s.status).join(',')}|${engine.pending.length}|$online';

  Future<Saved<T>> _savedRead<T>(String key, Future<Json?> Function() read, T Function(Json) parse) async {
    final uid = userId;
    final session = _session;
    try {
      final data = await read();
      if (data == null || _stale(session, uid)) return Saved<T>();
      await local.write(key, {'data': data, 'saved_at': _clock().toUtc().toIso8601String()});
      return Saved<T>(data: parse(data));
    } catch (_) {
      final cached = await local.read(key);
      if (cached == null || _stale(session, uid)) return Saved<T>(failed: true);
      return Saved<T>(data: parse(asJson(cached['data'])), savedAt: parseDate(cached['saved_at']));
    }
  }

  Future<DateTime?> _oldestJourney() async {
    var data = await backend.history(org, 0);
    final total = (data['total'] as num?)?.toInt() ?? 0;
    if (total > 10) data = await backend.history(org, (total - 1) ~/ 10);
    final list = rows(data['rows']);
    return (list.isEmpty ? null : parseDate(list.last['started_at'] ?? list.last['ended_at'])) ?? _server?.startedAt;
  }

  // ── Histórico ─────────────────────────────────────────────────────────────────────────
  Future<void> loadHistory({bool reset = false}) async {
    final uid = backend.userId;
    if (uid == null || uid != userId || historyLoading || org.isEmpty) return;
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

  final Map<String, Future<Json?>> _summaries = {};

  /// Detalhe de uma jornada encerrada (não muda mais): do aparelho quando já foi lido.
  Future<Json?> historySummary(String shift) => _summaries[shift] ??= _readSummary(shift);

  Future<Json?> _readSummary(String shift) async {
    final uid = userId;
    final session = _session;
    final key = 'history_detail_${uid}_$shift';
    try {
      final cached = await local.read(key);
      if (cached != null) return cached;
      final data = await backend.historyDetail(org, shift);
      if (_stale(session, uid)) return null;
      await local.write(key, data);
      return data;
    } catch (_) {
      unawaited(_summaries.remove(shift));
      return null;
    }
  }

  // ── Infraestrutura ────────────────────────────────────────────────────────────────────
  void _communicationFailed(Object? error) {
    final problem = error == null ? null : linkProblemOf(error);
    if (problem == null) {
      loadFailed = true;
    } else {
      link.failed(problem);
    }
  }

  /// Antes de recusar uma ação por falta de conexão, confere de novo com o servidor.
  Future<void> _requireServer(String otherwise) async {
    if (!online) await refresh(light: true);
    if (!online) throw StateError(otherwise);
  }

  /// Executa uma ação por vez. Devolve a mensagem de erro, ou `null` se ela terminou bem.
  Future<String?> _action(Future<void> Function() run) async {
    if (busy) return 'Aguarde a ação em andamento terminar.';
    busy = true;
    message = '';
    messageTone = FeedbackTone.info;
    notifyListeners();
    String? error;
    try {
      await run();
    } on StateError catch (e) {
      error = message = e.message;
      messageTone = FeedbackTone.error;
    } catch (e) {
      final problem = linkProblemOf(e);
      if (problem != null) link.failed(problem);
      error = message = friendlyMessage(e);
      messageTone = FeedbackTone.error;
    } finally {
      busy = false;
      notifyListeners();
    }
    return error;
  }

  @override
  void clearMessage() {
    message = '';
    messageTone = FeedbackTone.info;
    notifyListeners();
  }

  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _poll?.cancel();
    _retry?.cancel();
    _signal?.cancel();
    _debounce?.cancel();
    _unlisten?.call();
    unawaited(_netSub?.cancel());
    link.dispose();
    tracking.dispose();
    engine.dispose();
    super.dispose();
  }
}

