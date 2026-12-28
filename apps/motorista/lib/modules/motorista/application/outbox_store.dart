import 'dart:io';

import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';

/// Persistência da fila de envio, separada por usuário (trocar de conta não mistura registros).
class OutboxStore {
  OutboxStore(this.store);
  final LocalStore store;

  String _name(String userId) => 'outbox_$userId';

  Future<List<PendingOp>> load(String userId) async {
    final data = await store.read(_name(userId));
    return rows(data?['ops']).map(PendingOp.fromJson).toList();
  }

  Future<void>? _writing;

  /// Gravações em sequência: quem espera a última sabe que as anteriores já estão no aparelho.
  Future<void> save(String userId, List<PendingOp> ops) {
    final data = {'ops': ops.map((o) => o.toJson()).toList()};
    Future<void> write() => store.write(_name(userId), data);
    final previous = _writing;
    final next = previous == null ? write() : previous.then((_) => write());
    _writing = next.then((_) {}, onError: (_) {});
    return next;
  }

  /// Pasta das fotos pendentes de uma operação.
  Directory photoDir(String opId) => Directory('${store.filesDir.path}${Platform.pathSeparator}evidence${Platform.pathSeparator}$opId');
}
