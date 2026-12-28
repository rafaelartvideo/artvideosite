import 'dart:async';

import 'package:flutter/foundation.dart';

import 'package:motorista_union/core/auth/access.dart';
import 'package:motorista_union/core/auth/auth_backend.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/modules/app_module.dart';
import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/core/network/error_class.dart';
import 'package:motorista_union/core/organization/organization_branding.dart';
import 'package:motorista_union/core/notifications/message_source.dart';
import 'package:motorista_union/core/storage/app_preferences.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/shared/utils/json.dart';

enum SessionPhase { booting, signedOut, loading, blocked, terms, ready }

/// Sessão única do aplicativo: login com as credenciais do CRM, empresa ativa, módulos liberados,
/// permissões e horário de acesso. Todos os módulos dependem desta sessão e de mais nada para
/// saber quem é o usuário e o que ele pode abrir.
class SessionController extends ChangeNotifier implements MessageSource {
  SessionController({
    required this.backend,
    required this.local,
    required this.registry,
    required this.prefs,
    this.branding,
    this._connectivity,
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  final AuthBackend backend;
  final LocalStore local;
  final ModuleRegistry registry;
  final AppPreferences prefs;

  /// Logos das empresas (opcional: os testes de sessão não precisam dele).
  final OrganizationBranding? branding;
  final Stream<bool>? _connectivity;
  final DateTime Function() _clock;

  SessionPhase phase = SessionPhase.booting;
  @override
  String message = '';
  @override
  FeedbackTone messageTone = FeedbackTone.info;
  String blockedMessage = '';
  bool busy = false;
  bool online = true;
  AccessSnapshot? access;

  /// Módulos que o usuário pode abrir na empresa ativa (permissão, empresa e servidor confirmados).
  List<AppModule> modules = const [];

  // Ganchos do gerenciador de módulos.
  Future<void> Function()? teardown;

  /// Último passo com a sessão ainda válida (ex.: desregistrar o aparelho das notificações).
  Future<void> Function()? beforeLogout;

  /// Uma conta entrou (login ou sessão salva).
  VoidCallback? onEnter;
  String? Function()? switchBlocker;
  String? Function()? logoutWarning;

  /// Último usuário conhecido: depois de sair no servidor `backend.userId` já é nulo, mas os
  /// dados guardados desta conta ainda precisam ser apagados.
  String? _lastUid;
  int _generation = 0;
  bool _refreshing = false;
  bool _refreshAgain = false;
  bool _foreground = true;
  bool _disposed = false;
  DateTime? _lastLoadAt;
  Timer? _recheck;
  Timer? _deadline;
  Timer? _debounce;
  VoidCallback? _unlisten;
  StreamSubscription<bool>? _authSub;
  StreamSubscription<bool>? _netSub;

  String? get userId => backend.userId;
  String get organizationName => access?.organizationName ?? appName;
  String get employeeName => access?.employeeName ?? '';
  List<OrganizationRef> get organizations => access?.organizations ?? const [];
  List<Json> get pendingTerms => access?.pendingTerms ?? const [];
  bool get canChooseOrganization => organizations.length > 1;

  // ── Ciclo de vida ─────────────────────────────────────────────────────────────────────
  Future<void> start() async {
    await prefs.load();
    _authSub = backend.signedInChanges.listen((signedIn) {
      if (!signedIn && phase != SessionPhase.signedOut) unawaited(_signedOut());
    });
    _netSub = _connectivity?.listen((isOnline) {
      final regained = isOnline && !online;
      online = isOnline;
      notifyListeners();
      if (regained && phase != SessionPhase.signedOut) unawaited(refresh(background: true));
    });
    if (!backend.signedIn) {
      phase = SessionPhase.signedOut;
      notifyListeners();
      return;
    }
    await _enter();
  }

  Future<void> _enter() async {
    final uid = backend.userId;
    if (uid == null) return;
    _lastUid = uid;
    onEnter?.call();
    phase = SessionPhase.loading;
    notifyListeners();
    _recheck?.cancel();
    _recheck = Timer.periodic(accessRecheckInterval, (_) {
      if (_foreground && phase != SessionPhase.signedOut) unawaited(refresh(background: true));
    });
    _unlisten?.call();
    _unlisten = backend.listenAccessChanges(uid, () {
      // Rajada de alterações do gestor vira uma única consulta.
      _debounce?.cancel();
      _debounce = Timer(const Duration(seconds: 1), () => unawaited(refresh(background: true)));
    });
    await refresh();
  }

  void setForeground(bool value) {
    _foreground = value;
    if (!value || phase == SessionPhase.signedOut || phase == SessionPhase.booting) return;
    final last = _lastLoadAt;
    if (last == null || _clock().difference(last) >= accessResumeThrottle) unawaited(refresh(background: true));
  }

  // ── Entrar e sair ─────────────────────────────────────────────────────────────────────
  Future<void> login(String username, String password) async {
    if (busy) return;
    busy = true;
    message = '';
    messageTone = FeedbackTone.info;
    notifyListeners();
    try {
      if (username.trim().isEmpty || password.isEmpty) throw StateError('Informe usuário e senha.');
      await backend.login(username, password);
      await _enter();
    } on StateError catch (e) {
      message = e.message;
      messageTone = FeedbackTone.error;
    } catch (e) {
      message = friendlyMessage(e);
      messageTone = FeedbackTone.error;
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  /// Sair nunca depende da rede nem do estado "ocupado": os módulos param (rastreamento incluído)
  /// e a sessão local é apagada mesmo que o servidor não responda.
  Future<void> logout() async {
    await _runTeardown();
    try {
      await beforeLogout?.call();
    } catch (_) {
      // nunca impede a saída
    }
    try {
      await backend.logout();
    } catch (_) {
      // a sessão local é encerrada pela própria implementação
    }
    await _signedOut(null, true);
  }

  /// O servidor recusou a sessão (token inválido ou expirado) durante o uso de um módulo.
  Future<void> expire(String notice) => _signedOut(notice);

  Future<void> _runTeardown() async {
    try {
      await teardown?.call();
    } catch (_) {
      // um módulo que falha ao encerrar não impede os demais nem a saída
    }
  }

  Future<void> _signedOut([String? notice, bool tornDown = false]) async {
    final uid = backend.userId ?? _lastUid;
    _lastUid = null;
    _generation++;
    _recheck?.cancel();
    _deadline?.cancel();
    _debounce?.cancel();
    _unlisten?.call();
    _unlisten = null;
    if (!tornDown) {
      await _runTeardown();
      // Sessão recusada ou expirada: o aparelho também deixa de receber avisos da conta.
      try {
        await beforeLogout?.call();
      } catch (_) {
        // nunca impede a saída
      }
    }
    if (uid != null) {
      await local.deletePrefix('access_$uid');
      await prefs.forgetUser(uid);
    }
    await branding?.clear();
    access = null;
    modules = const [];
    blockedMessage = '';
    phase = SessionPhase.signedOut;
    message = notice ?? '';
    messageTone = FeedbackTone.warning;
    notifyListeners();
  }

  // ── Acesso ────────────────────────────────────────────────────────────────────────────
  /// Recarrega empresa, módulos, permissões, termos e horário. `background`: sem tela de
  /// carregamento (verificação periódica durante o uso).
  Future<void> refresh({bool background = false}) async {
    if (backend.userId == null) return;
    if (_refreshing) {
      _refreshAgain = true;
      return;
    }
    _refreshing = true;
    final uid = backend.userId!;
    final generation = _generation;
    try {
      await _loadAccess(uid, generation, background: background);
    } finally {
      _refreshing = false;
      if (_refreshAgain && generation == _generation && !_disposed) {
        _refreshAgain = false;
        unawaited(refresh(background: true));
      }
      _refreshAgain = false;
      notifyListeners();
    }
  }

  bool _stale(int generation, String uid) => _disposed || generation != _generation || backend.userId != uid;

  Future<void> _loadAccess(String uid, int generation, {required bool background}) async {
    AccessSnapshot next;
    Set<String>? cachedModules;
    var fresh = false;
    try {
      final raw = await backend.loadAccess(prefs.organizationFor(uid));
      if (_stale(generation, uid)) return;
      next = AccessSnapshot.fromJson(raw);
      online = true;
      fresh = true;
    } catch (e) {
      if (_stale(generation, uid)) return;
      final kind = classifyError(e);
      if (kind == ErrorClass.auth) {
        await _signedOut('Sessão expirada. Entre novamente.');
        return;
      }
      online = false;
      final cached = await local.read('access_$uid');
      if (cached == null) {
        if (background) return;
        await _block(kind == ErrorClass.network
            ? 'Sem conexão. Conecte-se à internet para carregar seus dados pela primeira vez.'
            : friendlyMessage(e));
        return;
      }
      if (background && phase == SessionPhase.ready) return; // mantém o que já está liberado
      next = AccessSnapshot.fromJson(asJson(cached['access']));
      final saved = cached['modules'];
      cachedModules = saved is List ? {for (final v in saved) v.toString()} : null;
    }

    if (!next.hasOrganization) {
      access = next;
      await _block('Sua conta não está vinculada a nenhuma empresa ativa.');
      return;
    }

    // A empresa ativa mudou (ex.: o servidor não reconheceu a escolhida): nada da anterior fica.
    final previous = access;
    if (previous != null && previous.organizationId != next.organizationId && phase == SessionPhase.ready) {
      await _runTeardown();
      if (_stale(generation, uid)) return;
    }
    access = next;
    if (fresh) _scheduleDeadline(next.window);

    if (!next.window.allowed) {
      await _block('Fora do horário de acesso autorizado.');
      return;
    }
    if (online && next.pendingTerms.isNotEmpty) {
      await _runTeardown();
      modules = const [];
      phase = SessionPhase.terms;
      notifyListeners();
      return;
    }

    final verified = await _resolveModules(next, cachedModules);
    if (_stale(generation, uid)) return;
    if (verified.modules.isEmpty) {
      await _block(verified.reason.isEmpty ? 'Seu acesso não tem módulos disponíveis neste aplicativo.' : verified.reason);
      return;
    }
    if (fresh) {
      await local.write('access_$uid', {'access': next.raw, 'modules': [for (final m in verified.modules) m.id]});
    }
    modules = verified.modules;
    phase = SessionPhase.ready;
    _lastLoadAt = _clock();
    notifyListeners();
    if (fresh) unawaited(branding?.load(uid, backend.organizationLogos));
  }

  Future<({List<AppModule> modules, String reason})> _resolveModules(AccessSnapshot next, Set<String>? cached) async {
    final reasons = <String>[];
    final allowed = <AppModule>[];
    for (final module in registry.implemented) {
      final basic = module.check(next);
      if (!basic.allowed) {
        reasons.add(basic.reason);
        continue;
      }
      if (module.verify == null) {
        allowed.add(module);
        continue;
      }
      if (!online) {
        if (cached?.contains(module.id) ?? false) allowed.add(module);
        continue;
      }
      try {
        final verdict = await module.verify!(next);
        if (verdict.allowed) {
          allowed.add(module);
        } else {
          reasons.add(verdict.reason);
        }
      } catch (e) {
        if (classifyError(e) == ErrorClass.network) {
          online = false;
          if (cached?.contains(module.id) ?? modules.any((m) => m.id == module.id)) allowed.add(module);
        } else {
          reasons.add(friendlyMessage(e));
        }
      }
    }
    return (modules: allowed, reason: reasons.toSet().join('\n'));
  }

  /// Fim do horário de acesso: reconsulta no instante em que o intervalo acaba.
  void _scheduleDeadline(AccessWindow window) {
    _deadline?.cancel();
    final left = window.untilEnd();
    if (left == null) return;
    _deadline = Timer(left + const Duration(seconds: 2), () => unawaited(refresh(background: true)));
  }

  /// Acesso negado de forma definitiva: nenhum módulo fica ativo nem guarda dados em tela.
  Future<void> _block(String text) async {
    await _runTeardown();
    modules = const [];
    blockedMessage = text;
    phase = SessionPhase.blocked;
    notifyListeners();
  }

  // ── Empresa e termos ──────────────────────────────────────────────────────────────────
  /// Troca a empresa ativa. Devolve o motivo quando não é possível agora; `null` se trocou.
  Future<String?> switchOrganization(String organizationId) async {
    final uid = backend.userId;
    final current = access;
    if (uid == null || current == null || organizationId == current.organizationId) return null;
    if (!current.organizations.any((o) => o.id == organizationId)) return 'Você não tem acesso a essa empresa.';
    final reason = switchBlocker?.call();
    if (reason != null) {
      message = reason;
      messageTone = FeedbackTone.warning;
      notifyListeners();
      return reason;
    }
    busy = true;
    notifyListeners();
    try {
      // Nada da empresa anterior continua em memória nem em cache de clientes.
      await _runTeardown();
      modules = const [];
      await prefs.setOrganization(uid, organizationId);
      phase = SessionPhase.loading;
      notifyListeners();
      await refresh();
    } finally {
      busy = false;
      notifyListeners();
    }
    return null;
  }

  Future<void> acceptTerm() async {
    final term = pendingTerms.firstOrNull;
    final org = access?.organizationId;
    if (term == null || org == null || busy) return;
    busy = true;
    message = '';
    messageTone = FeedbackTone.info;
    notifyListeners();
    try {
      await backend.acceptTerm(org, term);
      await refresh();
    } catch (e) {
      message = friendlyMessage(e);
      messageTone = FeedbackTone.error;
    } finally {
      busy = false;
      notifyListeners();
    }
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
    _disposed = true;
    _recheck?.cancel();
    _deadline?.cancel();
    _debounce?.cancel();
    _unlisten?.call();
    unawaited(_authSub?.cancel());
    unawaited(_netSub?.cancel());
    super.dispose();
  }
}
