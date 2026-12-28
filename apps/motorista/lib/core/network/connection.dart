import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:supabase_flutter/supabase_flutter.dart';

/// Por que o servidor não está acessível. Erro de autenticação não entra aqui: a sessão
/// central cuida dele.
enum LinkProblem { noInternet, timeout, server }

/// Sinais de que o aparelho não tem rota até a internet (e não que o servidor falhou).
const _noRoute = [
  'failed host lookup',
  'no address associated',
  'network is unreachable',
  'software caused connection abort',
  'errno = 101',
  'errno = 7,',
];

/// `null` quando a falha não é de comunicação: o servidor respondeu (recusa, permissão) ou o
/// erro é do próprio aplicativo. Nesses casos a tela não pode dizer "Sem internet".
LinkProblem? linkProblemOf(Object error) {
  if (error is TimeoutException) return LinkProblem.timeout;
  final text = error.toString().toLowerCase();
  LinkProblem transport() => _noRoute.any(text.contains) ? LinkProblem.noInternet : LinkProblem.server;
  if (error is SocketException || error is HandshakeException || error is http.ClientException) return transport();
  if (error is AuthRetryableFetchException) return transport();
  bool unavailable(String status) => status.startsWith('5') || status == '408' || status == '429';
  if (error is PostgrestException) {
    final code = error.code ?? '';
    if (code == '57014') return LinkProblem.timeout;
    if (code.startsWith('5') || code.startsWith('08')) return LinkProblem.server;
    return code.isEmpty && error.message.isEmpty ? LinkProblem.server : null;
  }
  if (error is StorageException) return unavailable(error.statusCode ?? '') ? LinkProblem.server : null;
  if (error is FunctionException) return unavailable('${error.status}') ? LinkProblem.server : null;
  if (error is AuthException) return unavailable(error.statusCode ?? '') ? LinkProblem.server : null;
  return null;
}

/// Estado da comunicação com o servidor, decidido pelo resultado real das requisições. A
/// interface de rede (Wi-Fi ou dados) é só um indício para reavaliar: conectado ao Wi-Fi não
/// significa servidor acessível, e um aviso errado do sistema não pode prender o aplicativo
/// em "sem internet".
class ConnectionMonitor extends ChangeNotifier {
  ConnectionMonitor({required this.retry, this.delays = defaultDelays});

  static const defaultDelays = [
    Duration(seconds: 2),
    Duration(seconds: 4),
    Duration(seconds: 8),
    Duration(seconds: 16),
    Duration(seconds: 30),
    Duration(seconds: 60),
  ];

  /// Nova tentativa: uma requisição real, que chama [succeeded] ou [failed].
  final Future<void> Function() retry;

  /// Espera crescente entre as tentativas; a última se repete.
  final List<Duration> delays;

  LinkProblem? _problem;
  Timer? _timer;
  int _attempt = 0;
  bool _foreground = true;
  bool _interfaceUp = true;
  bool _disposed = false;

  LinkProblem? get problem => _problem;
  bool get reachable => _problem == null;

  /// Próxima espera, ou `null` quando não há tentativa agendada.
  Duration? get scheduled => _timer == null ? null : delays[min(_attempt - 1, delays.length - 1)];

  void succeeded() {
    _timer?.cancel();
    _timer = null;
    _attempt = 0;
    _set(null);
  }

  void failed(LinkProblem problem) {
    if (_disposed) return;
    _set(_interfaceUp ? problem : LinkProblem.noInternet);
    _schedule();
  }

  /// Mudança de rede informada pelo sistema (inclusive troca entre Wi-Fi e dados móveis).
  void networkChanged(bool up) {
    if (_disposed) return;
    _interfaceUp = up;
    _attempt = 0;
    _timer?.cancel();
    _timer = null;
    if (up) {
      unawaited(retry());
    } else {
      failed(LinkProblem.noInternet);
    }
  }

  /// Em segundo plano não há temporizador (bateria); ao voltar, tenta na hora.
  void setForeground(bool value) {
    if (_disposed) return;
    _foreground = value;
    _timer?.cancel();
    _timer = null;
    _attempt = 0;
    if (value && !reachable) unawaited(retry());
  }

  void _schedule() {
    if (!_foreground || _timer != null) return;
    final delay = delays[min(_attempt, delays.length - 1)];
    _attempt++;
    _timer = Timer(delay, () {
      _timer = null;
      unawaited(retry());
    });
  }

  void _set(LinkProblem? value) {
    if (_disposed || _problem == value) return;
    _problem = value;
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    _timer = null;
    super.dispose();
  }
}

/// O que o indicador do cabeçalho mostra.
enum SyncState { synced, syncing, pending, noInternet, failure }

SyncState syncStateOf({
  required LinkProblem? problem,
  required bool loadFailed,
  required bool sending,
  required int pending,
  required int rejected,
}) {
  if (problem == LinkProblem.noInternet) return SyncState.noInternet;
  if (problem != null || loadFailed || rejected > 0) return SyncState.failure;
  if (sending) return SyncState.syncing;
  return pending > 0 ? SyncState.pending : SyncState.synced;
}
