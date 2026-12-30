import 'dart:io';

import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/domain/confirm_draft.dart';

/// Rascunhos de confirmação no armazenamento privado do aplicativo, um por usuário, empresa e
/// operação. Os arquivos ficam na pasta do rascunho até a confirmação ou o descarte.
class ConfirmDrafts {
  ConfirmDrafts(this.local, {DateTime Function()? clock}) : _clock = clock ?? DateTime.now;
  final LocalStore local;
  final DateTime Function() _clock;

  // As gravações são feitas uma por vez: duas ao mesmo tempo disputariam o arquivo temporário.
  Future<void> _queue = Future<void>.value();

  Future<T> _locked<T>(Future<T> Function() run) {
    final result = _queue.then((_) => run());
    _queue = result.then((_) {}, onError: (Object _) {});
    return result;
  }

  static String _key(String uid, String org, String stop) => 'draft_${uid}_${org}_$stop';

  Directory _dir(String stop) =>
      Directory('${local.filesDir.path}${Platform.pathSeparator}drafts${Platform.pathSeparator}${stop.replaceAll(RegExp(r'[^A-Za-z0-9_-]'), '_')}');

  /// O rascunho guardado, sem os arquivos que já não existem. Vencido é apagado.
  Future<ConfirmDraft?> read(String uid, String org, String stop) => _locked(() async {
    final json = await local.read(_key(uid, org, stop));
    if (json == null) return null;
    final draft = ConfirmDraft.fromJson(json);
    final saved = draft.savedAt;
    if (saved == null || _clock().difference(saved) > draftMaxAge) {
      await _remove(uid, org, stop);
      return null;
    }
    bool exists(DraftFile f) => File(f.path).existsSync();
    return ConfirmDraft(
      recipient: draft.recipient,
      notes: draft.notes,
      evidences: draft.evidences.where(exists).toList(),
      payment: draft.payment.where(exists).toList(),
      savedAt: saved,
      methodId: draft.methodId, condition: draft.condition, installments: draft.installments, amountText: draft.amountText,
      requestConfirmation: draft.requestConfirmation, confirmationReason: draft.confirmationReason, confirmationDetail: draft.confirmationDetail,
    );
  });

  Future<void> save(String uid, String org, String stop, ConfirmDraft draft) => _locked(
    () => local.write(_key(uid, org, stop), {
      ...draft.toJson(),
      'saved_at': _clock().toUtc().toIso8601String(),
    }),
  );

  /// Passa um arquivo temporário para a pasta do rascunho e devolve o novo caminho. Na falha,
  /// devolve o próprio caminho: o anexo continua valendo nesta tela.
  String keep(String stop, String path) {
    final dir = _dir(stop);
    final name = File(path).uri.pathSegments.last;
    final target = '${dir.path}${Platform.pathSeparator}$name';
    if (path == target) return path;
    try {
      dir.createSync(recursive: true);
      // Mesma área privada do aplicativo: renomear é imediato e não duplica o arquivo.
      File(path).renameSync(target);
      return target;
    } on FileSystemException {
      try {
        File(path).copySync(target);
        File(path).deleteSync();
        return target;
      } on FileSystemException {
        return path;
      }
    }
  }

  Future<void> discard(String uid, String org, String stop) => _locked(() => _remove(uid, org, stop));

  Future<void> _remove(String uid, String org, String stop) async {
    await local.delete(_key(uid, org, stop));
    final dir = _dir(stop);
    try {
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    } on FileSystemException {
      // já removida
    }
  }
}
