import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';

import 'package:motorista_union/core/network/error_class.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/application/outbox_store.dart';

typedef OpRunner = Future<void> Function(PendingOp op);

enum DrainOutcome { idle, completed, offline, authRequired }

/// Fila de envio: guarda as operações do motorista e as entrega ao servidor, em ordem, sem
/// duplicar (cada operação carrega a própria chave de idempotência).
class SyncEngine extends ChangeNotifier {
  SyncEngine({required this.store, required this.runner, DateTime Function()? clock})
    : _clock = clock ?? DateTime.now;

  final OutboxStore store;
  final OpRunner runner;
  final DateTime Function() _clock;
  static const _uuid = Uuid();

  String? _userId;
  List<PendingOp> _ops = [];
  bool _draining = false;
  String _lastError = '';

  String? get userId => _userId;
  List<PendingOp> get ops => List.unmodifiable(_ops);
  List<PendingOp> get pending => _ops.where((o) => !o.failed && o.kind != OpKind.syncEvidence).toList();
  List<PendingOp> get failed => _ops.where((o) => o.failed).toList();
  bool get draining => _draining;
  String get lastError => _lastError;

  /// Erro que interrompeu o último envio, para distinguir falta de internet de outra falha.
  Object? lastFailure;
  bool get hasWork => _ops.any((o) => !o.failed);
  String newId() => _uuid.v4();

  Future<void> load(String userId) async {
    _userId = userId;
    _ops = await store.load(userId);
    notifyListeners();
  }

  Future<void> unload() async {
    _userId = null;
    _ops = [];
    notifyListeners();
  }

  Future<void> enqueue(PendingOp op) async {
    final user = _userId;
    if (user == null || op.userId != user) throw StateError('Sessão indisponível.');
    _ops = [..._ops, op];
    await store.save(user, _ops);
    notifyListeners();
  }

  /// Operações já enviadas e aplicadas deixam de ser exibidas como pendentes.
  Future<void> _remove(PendingOp op) async {
    _ops = _ops.where((o) => o.id != op.id).toList();
    for (final path in op.photoPaths) {
      try {
        await File(path).delete();
      } on FileSystemException {
        // arquivo já removido
      }
    }
    final user = _userId;
    if (user != null) await store.save(user, _ops);
  }

  /// Grava a fila no aparelho.
  Future<void> persist() async {
    final user = _userId;
    if (user != null) await store.save(user, _ops);
  }

  /// Reenvia uma operação recusada (por exemplo, depois da gestão corrigir a OS).
  Future<void> retry(String opId) async {
    for (final op in _ops.where((o) => o.id == opId)) {
      op.state = OpState.pending;
      op.error = null;
    }
    await persist();
    notifyListeners();
  }

  /// Descarta uma operação recusada e as que dependiam dela.
  Future<void> discard(String opId) async {
    final target = _ops.where((o) => o.id == opId).firstOrNull;
    if (target == null) return;
    final doomed = _ops.where((o) => o.id == opId || (o.jobId != null && o.jobId == target.jobId && o.state == OpState.pending && o.createdAt.isAfter(target.createdAt))).toList();
    for (final op in doomed) {
      await _remove(op);
    }
    notifyListeners();
  }

  /// Envia o que for possível, em ordem. Para ao primeiro erro de rede ou de sessão.
  Future<DrainOutcome> drain() async {
    if (_draining || _userId == null) return DrainOutcome.idle;
    _draining = true;
    notifyListeners();
    try {
      var guard = 0;
      while (guard++ < 500) {
        final op = nextRunnable(_ops);
        if (op == null) return DrainOutcome.completed;
        op.attempts += 1;
        try {
          await runner(op);
          await _remove(op);
          _lastError = '';
          if (op.kind == OpKind.confirm && op.jobId != null) {
            // Evidências do motorista passam a valer também na OS (não bloqueia a fila).
            _ops = [
              ..._ops,
              PendingOp(
                id: newId(),
                kind: OpKind.syncEvidence,
                userId: op.userId,
                organizationId: op.organizationId,
                createdAt: _clock(),
                jobId: op.jobId,
                shiftId: op.shiftId,
              ),
            ];
            await persist();
          }
        } catch (error) {
          if (isDuplicate(error)) {
            await _remove(op);
            continue;
          }
          switch (classifyError(error)) {
            case ErrorClass.network:
              lastFailure = error;
              _lastError = friendlyMessage(error);
              await persist();
              return DrainOutcome.offline;
            case ErrorClass.auth:
              _lastError = friendlyMessage(error);
              await persist();
              return DrainOutcome.authRequired;
            case ErrorClass.rejected:
              if (op.kind == OpKind.syncEvidence) {
                await _remove(op); // melhoria opcional: a gestão ainda pode anexar manualmente
              } else {
                op.state = OpState.failed;
                op.error = friendlyMessage(error);
                _lastError = op.error!;
                await persist();
              }
          }
        } finally {
          notifyListeners();
        }
      }
      return DrainOutcome.completed;
    } finally {
      _draining = false;
      notifyListeners();
    }
  }
}
