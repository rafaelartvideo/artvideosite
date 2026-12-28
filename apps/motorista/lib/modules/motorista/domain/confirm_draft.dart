import 'package:motorista_union/shared/utils/json.dart';

/// Rascunho de uma confirmação de coleta ou entrega: o que o motorista já preencheu, guardado no
/// aparelho para não se perder se o aplicativo fechar ou for atualizado. Restaurar um rascunho
/// nunca confirma nada.
class ConfirmDraft {
  const ConfirmDraft({this.recipient = '', this.notes = '', this.evidences = const [], this.payment = const [], this.savedAt});

  factory ConfirmDraft.fromJson(Json json) => ConfirmDraft(
    recipient: str(json['recipient']),
    notes: str(json['notes']),
    evidences: [for (final row in rows(json['evidences'])) DraftFile.fromJson(row)],
    payment: [for (final row in rows(json['payment'])) DraftFile.fromJson(row)],
    savedAt: parseDate(json['saved_at']),
  );

  final String recipient;
  final String notes;
  final List<DraftFile> evidences;
  final List<DraftFile> payment;
  final DateTime? savedAt;

  /// Há algo que valha a pena guardar. O nome já vem preenchido com o do cliente.
  bool hasContent(String customerName) =>
      evidences.isNotEmpty || payment.isNotEmpty || notes.trim().isNotEmpty || recipient.trim() != customerName.trim();

  Json toJson() => {
    'recipient': recipient,
    'notes': notes,
    'evidences': [for (final f in evidences) f.toJson()],
    'payment': [for (final f in payment) f.toJson()],
    'saved_at': savedAt?.toUtc().toIso8601String(),
  };
}

class DraftFile {
  const DraftFile(this.path, {this.duration});

  factory DraftFile.fromJson(Json json) {
    final ms = toDouble(json['duration_ms']);
    return DraftFile(str(json['path']), duration: ms == null ? null : Duration(milliseconds: ms.round()));
  }

  final String path;

  /// Só em vídeos.
  final Duration? duration;

  Json toJson() => {'path': path, 'duration_ms': duration?.inMilliseconds};
}

/// Rascunhos mais antigos que isto são apagados.
const draftMaxAge = Duration(days: 7);
