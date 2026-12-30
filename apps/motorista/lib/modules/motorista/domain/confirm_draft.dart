import 'package:motorista_union/shared/utils/json.dart';

/// Rascunho de uma confirmação de coleta ou entrega: o que o motorista já preencheu, guardado no
/// aparelho para não se perder se o aplicativo fechar ou for atualizado. Restaurar um rascunho
/// nunca confirma nada.
class ConfirmDraft {
  const ConfirmDraft({this.recipient = '', this.notes = '', this.evidences = const [], this.payment = const [], this.savedAt,
      this.methodId = '', this.condition = 'normal', this.installments = 1, this.amountText, this.requestConfirmation = false, this.confirmationReason = '', this.confirmationDetail = ''});

  factory ConfirmDraft.fromJson(Json json) => ConfirmDraft(
    recipient: str(json['recipient']),
    notes: str(json['notes']),
    evidences: [for (final row in rows(json['evidences'])) DraftFile.fromJson(row)],
    payment: [for (final row in rows(json['payment'])) DraftFile.fromJson(row)],
    savedAt: parseDate(json['saved_at']),
    methodId: str(json['method_id']),
    condition: str(json['condition'], 'normal'),
    installments: (toDouble(json['installments']) ?? 1).round(),
    requestConfirmation: json['request_confirmation'] == true,
    confirmationReason: str(json['confirmation_reason']),
    confirmationDetail: str(json['confirmation_detail']),
    amountText: json['amount_text'] == null ? null : str(json['amount_text']),
  );

  final String recipient;
  final String notes;
  final List<DraftFile> evidences;
  final List<DraftFile> payment;
  final DateTime? savedAt;

  /// Recebimento em preenchimento. `amountText` nulo: o motorista não mexeu no valor sugerido.
  final String methodId;
  final String condition;
  final int installments;
  final String? amountText;
  final bool requestConfirmation;
  final String confirmationReason;
  final String confirmationDetail;

  /// Há algo que valha a pena guardar. O nome já vem preenchido com o do cliente.
  bool hasContent(String customerName) =>
      evidences.isNotEmpty ||
      payment.isNotEmpty ||
      methodId.isNotEmpty ||
      condition != 'normal' ||
      requestConfirmation ||
      amountText != null ||
      notes.trim().isNotEmpty ||
      recipient.trim() != customerName.trim();

  Json toJson() => {
    'recipient': recipient,
    'notes': notes,
    'evidences': [for (final f in evidences) f.toJson()],
    'payment': [for (final f in payment) f.toJson()],
    'method_id': methodId,
    'condition': condition,
    'installments': installments,
    'amount_text': amountText,
    'request_confirmation': requestConfirmation,
    'confirmation_reason': confirmationReason,
    'confirmation_detail': confirmationDetail,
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
