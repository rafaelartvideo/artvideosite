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

  Future<void> save(String userId, List<PendingOp> ops) =>
      store.write(_name(userId), {'ops': ops.map((o) => o.toJson()).toList()});

  /// Pasta das fotos pendentes de uma operação.
  Directory photoDir(String opId) => Directory('${store.filesDir.path}${Platform.pathSeparator}evidence${Platform.pathSeparator}$opId');
}
