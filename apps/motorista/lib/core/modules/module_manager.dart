import 'dart:async';

import 'package:flutter/foundation.dart';

import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/modules/app_module.dart';
import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/core/storage/local_store.dart';

/// Cria e encerra os módulos conforme a sessão e a empresa.
///
/// - Um módulo só nasce se o usuário puder abri-lo, e só quando é necessário: os de segundo
///   plano (ex.: Motorista, que mantém o rastreamento da jornada) logo após o login; os demais
///   na primeira vez que são abertos.
/// - Ao sair, trocar de empresa ou perder o acesso, todos são encerrados e seus dados em cache
///   apagados antes de qualquer outra coisa.
class ModuleManager extends ChangeNotifier {
  ModuleManager({required this.session, required this.registry, required this.local, this.connectivity}) {
    session
      ..teardown = shutdownAll
      ..switchBlocker = _switchBlocker
      ..logoutWarning = _logoutWarning
      ..addListener(_onSession);
  }

  final SessionController session;
  final ModuleRegistry registry;
  final LocalStore local;
  final Stream<bool>? connectivity;

  final Map<String, ModuleRuntime> _runtimes = {};
  String? _identity;
  Future<void> _queue = Future.value();
  bool _foreground = true;
  bool _disposed = false;

  Iterable<String> get activeModuleIds => _runtimes.keys;

  /// Instância do módulo, criada na primeira chamada. `null` se o usuário não pode abri-lo.
  ModuleRuntime? runtimeFor(String id) {
    if (session.phase != SessionPhase.ready) return null;
    final module = session.modules.where((m) => m.id == id).firstOrNull;
    return module == null ? null : _ensure(module);
  }

  void _onSession() {
    if (_disposed) return;
    _queue = _queue.then((_) => _reconcile()).catchError((Object _) {});
  }

  Future<void> _reconcile() async {
    final access = session.access;
    final uid = session.userId;
    if (session.phase != SessionPhase.ready || access == null || uid == null) return;
    final identity = '$uid:${access.organizationId}';
    if (_identity != null && _identity != identity) await shutdownAll();
    _identity = identity;
    final allowed = {for (final m in session.modules) m.id};
    for (final id in _runtimes.keys.where((id) => !allowed.contains(id)).toList()) {
      await _shutdown(id);
    }
    for (final module in session.modules.where((m) => m.background)) {
      _ensure(module);
    }
  }

  ModuleRuntime _ensure(AppModule module) {
    final existing = _runtimes[module.id];
    if (existing != null) return existing;
    final access = session.access!;
    final runtime = module.create!(
      ModuleContext(
        userId: session.userId!,
        access: access,
        local: local,
        connectivity: connectivity,
        sessionExpired: session.expire,
      ),
    );
    _runtimes[module.id] = runtime;
    runtime.setForeground(_foreground);
    unawaited(runtime.start());
    return runtime;
  }

  Future<void> _shutdown(String id) async {
    final runtime = _runtimes.remove(id);
    if (runtime == null) return;
    try {
      await runtime.shutdown();
    } catch (_) {
      // falha ao encerrar um módulo não impede os demais
    }
  }

  Future<void> shutdownAll() async {
    for (final id in _runtimes.keys.toList()) {
      await _shutdown(id);
    }
    _identity = null;
    if (!_disposed) notifyListeners();
  }

  void setForeground(bool value) {
    _foreground = value;
    for (final runtime in _runtimes.values) {
      runtime.setForeground(value);
    }
    session.setForeground(value);
  }

  String? _switchBlocker() {
    for (final runtime in _runtimes.values) {
      final reason = runtime.switchBlocker();
      if (reason != null) return reason;
    }
    return null;
  }

  /// Aviso dos módulos a mostrar antes de atualizar, ou `null`.
  String? updateNotice() {
    for (final runtime in _runtimes.values) {
      final notice = runtime.updateNotice();
      if (notice != null) return notice;
    }
    return null;
  }

  /// Todos os módulos ativos gravam o que falta antes de o instalador abrir.
  Future<void> prepareForUpdate() async {
    for (final runtime in _runtimes.values.toList()) {
      await runtime.prepareForUpdate();
    }
  }

  String? _logoutWarning() {
    final warnings = [for (final r in _runtimes.values) r.logoutWarning()].whereType<String>();
    return warnings.isEmpty ? null : warnings.join('\n');
  }

  @override
  void dispose() {
    _disposed = true;
    session
      ..removeListener(_onSession)
      ..teardown = null
      ..switchBlocker = null
      ..logoutWarning = null;
    super.dispose();
  }
}
