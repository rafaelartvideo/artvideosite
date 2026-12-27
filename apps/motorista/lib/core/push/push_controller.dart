import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';

import 'package:motorista_union/core/push/push.dart';
import 'package:motorista_union/core/storage/local_store.dart';

/// Mantém o aparelho registrado para a conta atual e entrega toques e mensagens ao aplicativo.
/// Nada aqui interrompe o uso: sem Firebase, sem rede ou com falha, o app segue igual.
class PushController extends ChangeNotifier {
  PushController({
    required this.transport,
    required this.backend,
    required this.local,
    required this.userId,
    this.appVersion = '',
  });

  final PushTransport transport;
  final PushBackend backend;
  final LocalStore local;
  final String? Function() userId;
  final String appVersion;

  static const _file = 'push_installation';

  bool _available = false;
  bool get available => _available;

  /// Toque em notificação ainda não tratado pela interface.
  PushMessage? _pending;
  PushMessage? get pendingLink => _pending;

  final _received = StreamController<PushMessage>.broadcast();
  Stream<PushMessage> get received => _received.stream;

  final List<StreamSubscription<Object?>> _subs = [];
  String _registered = '';
  Future<void>? _registering;

  /// Entre a saída da conta e a próxima entrada nada é registrado: apagar o token faz o Firebase
  /// emitir outro, que não pode voltar a ficar ligado à conta que está saindo.
  bool _paused = false;

  /// O aparelho está de fato registrado no servidor para a conta atual.
  bool get registered => _registered.isNotEmpty;
  bool _askedPermission = false;

  Future<void> start() async {
    try {
      _available = await transport.initialize();
      if (!_available) return;
      await _dropOrphanToken();
      _subs
        ..add(transport.tokenRefresh.listen((_) => unawaited(register())))
        ..add(transport.received.listen(_received.add))
        ..add(transport.opened.listen(_open));
      final launch = await transport.launched();
      if (launch != null) _open(launch);
      notifyListeners();
      await register();
    } catch (_) {
      _available = false;
    }
  }

  /// A sessão expirou com o aplicativo fechado: o token da conta anterior é invalidado.
  Future<void> _dropOrphanToken() async {
    if (userId() != null) return;
    final saved = await local.read(_file);
    if (saved?['bound'] != true) return;
    try {
      await transport.forget().timeout(const Duration(seconds: 5));
      await local.write(_file, {'id': saved!['id'], 'bound': false});
    } catch (_) {
      // Sem rede: tenta na próxima abertura.
    }
  }

  void _open(PushMessage message) {
    _pending = message;
    notifyListeners();
  }

  void consumeLink() => _pending = null;

  Future<String> _installationId() async {
    final saved = '${(await local.read(_file))?['id'] ?? ''}';
    if (saved.isNotEmpty) return saved;
    final id = const Uuid().v4();
    await local.write(_file, {'id': id});
    return id;
  }

  /// Uma conta entrou: volta a registrar.
  void resume() => _paused = false;

  /// Registra o token da conta atual. Chamar quando a sessão estiver pronta.
  Future<void> register() {
    if (!_available || _paused || userId() == null) return Future.value();
    return _registering ??= _register().whenComplete(() => _registering = null);
  }

  Future<void> _register() async {
    try {
      final uid = userId();
      final token = await transport.token();
      if (uid == null || token == null || token.isEmpty) return;
      final key = '$uid|$token';
      if (key == _registered) return;
      final installation = await _installationId();
      await backend.register(installation, token, appVersion);
      await local.write(_file, {'id': installation, 'bound': true});
      _registered = key;
    } catch (_) {
      // Sem rede: a próxima abertura ou verificação de acesso tenta de novo.
    }
  }

  /// Pede a permissão uma vez por abertura, para módulos que não têm tela própria de permissões.
  Future<void> requestPermission() async {
    if (!_available || _askedPermission) return;
    _askedPermission = true;
    try {
      await transport.requestPermission();
    } catch (_) {}
  }

  /// Saída da conta ou sessão recusada: o aparelho deixa de receber. Sem rede (ou já sem
  /// sessão), o token é invalidado mesmo assim.
  Future<void> signOut() async {
    _paused = true;
    _registered = '';
    _pending = null;
    if (!_available) return;
    try {
      await backend.unregister(await _installationId()).timeout(const Duration(seconds: 5));
    } catch (_) {}
    try {
      await transport.forget().timeout(const Duration(seconds: 5));
      await local.write(_file, {'id': await _installationId(), 'bound': false});
    } catch (_) {}
  }

  @override
  void dispose() {
    for (final s in _subs) {
      unawaited(s.cancel());
    }
    unawaited(_received.close());
    super.dispose();
  }
}
