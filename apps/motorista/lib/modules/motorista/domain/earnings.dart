import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/utils/json.dart';

/// Remuneração do próprio motorista. Tudo é calculado no servidor: o aplicativo só agrupa e
/// mostra. Nenhum custo interno da empresa chega aqui.
const payStatusLabels = {'predicted': 'Previsto', 'computed': 'Aguardando aprovação', 'approved': 'Aprovado'};

const _kindLabels = {
  'pickup': 'Coletas',
  'delivery': 'Entregas',
  'service': 'Serviços',
  'journey': 'Fixo da jornada',
  'km': 'Quilometragem',
  'hour': 'Horas',
  'adjustment': 'Ajuste',
};

class PayLine {
  const PayLine({required this.kind, this.quantity = 1, this.unitAmount = 0, this.amount = 0, this.reason = ''});

  factory PayLine.fromJson(Json json) => PayLine(
    kind: str(json['kind']),
    quantity: toDouble(json['quantity']) ?? 1,
    unitAmount: toDouble(json['unit_amount'] ?? json['unitAmount']) ?? 0,
    amount: toDouble(json['amount']) ?? 0,
    reason: str(json['reason']),
  );

  final String kind;
  final double quantity;
  final double unitAmount;
  final double amount;

  /// Motivo de um ajuste manual.
  final String reason;
}

class PayGroup {
  const PayGroup({required this.label, required this.amount, this.detail = ''});
  final String label;
  final String detail;
  final double amount;
}

String _number(double value) =>
    (value == value.roundToDouble() ? value.toStringAsFixed(0) : value.toStringAsFixed(1)).replaceAll('.', ',');

/// Uma linha por tipo (coletas, entregas, km…), com quantidade e valor unitário quando são
/// iguais. Ajustes ficam um a um, com o motivo.
List<PayGroup> groupPayLines(List<PayLine> lines) {
  final groups = <PayGroup>[];
  for (final entry in _kindLabels.entries) {
    final mine = lines.where((l) => l.kind == entry.key).toList();
    if (mine.isEmpty) continue;
    if (entry.key == 'adjustment') {
      groups.addAll([for (final l in mine) PayGroup(label: entry.value, detail: l.reason, amount: l.amount)]);
      continue;
    }
    final quantity = mine.fold(0.0, (sum, l) => sum + l.quantity);
    final amount = mine.fold(0.0, (sum, l) => sum + (l.amount * 100).round()) / 100;
    final unit = mine.first.unitAmount;
    final same = unit > 0 && mine.every((l) => l.unitAmount == unit);
    final counted = switch (entry.key) {
      'km' => '${_number(quantity)} km',
      'hour' => '${_number(quantity)} h',
      'journey' => '',
      _ => _number(quantity),
    };
    groups.add(
      PayGroup(
        label: entry.value,
        detail: counted.isEmpty || !same ? counted : '$counted × ${formatMoney(unit)}',
        amount: amount,
      ),
    );
  }
  return groups;
}

class JourneyEarnings {
  const JourneyEarnings({
    this.shiftId = '',
    this.open = false,
    this.configured = true,
    this.total = 0,
    this.status = '',
    this.lines = const [],
    this.endedAt,
    this.km,
    this.minutes,
  });

  factory JourneyEarnings.fromJson(Json json) => JourneyEarnings(
    shiftId: str(json['shift_id']),
    open: json['open'] == true,
    configured: json['configured'] != false,
    total: toDouble(json['total']) ?? 0,
    status: str(json['status']),
    lines: [for (final row in rows(json['lines'])) PayLine.fromJson(row)],
    endedAt: parseDate(json['ended_at']),
    km: toDouble(json['km']),
    minutes: toDouble(json['minutes'])?.round(),
  );

  final String shiftId;
  final bool open;

  /// `false` quando a empresa não cadastrou remuneração para o motorista.
  final bool configured;
  final double total;

  /// `predicted`, `computed`, `approved` ou vazio quando nada foi apurado.
  final String status;
  final List<PayLine> lines;
  final DateTime? endedAt;
  final double? km;
  final int? minutes;

  bool get hasValue => configured && status.isNotEmpty;
  String get statusLabel => payStatusLabels[status] ?? '';
}

class PayRecord {
  const PayRecord({this.occurredAt, this.amount = 0, this.method = '', this.reversed = false});

  factory PayRecord.fromJson(Json json) => PayRecord(
    occurredAt: parseDate(json['occurred_at']),
    amount: toDouble(json['amount']) ?? 0,
    method: str(json['method']),
    reversed: json['reversed'] == true,
  );

  final DateTime? occurredAt;
  final double amount;
  final String method;
  final bool reversed;
}

class Earnings {
  const Earnings({
    this.configured = false,
    this.today = 0,
    this.week = 0,
    this.month = 0,
    this.total = 0,
    this.awaiting = 0,
    this.toReceive = 0,
    this.received = 0,
    this.current,
    this.journeys = const [],
    this.payments = const [],
  });

  factory Earnings.fromJson(Json json) {
    final totals = asJson(json['totals']);
    double value(Object? raw) => toDouble(raw) ?? 0;
    return Earnings(
      configured: json['configured'] == true,
      today: value(totals['today']),
      week: value(totals['week']),
      month: value(totals['month']),
      total: value(totals['total']),
      awaiting: value(json['awaiting']),
      toReceive: value(json['to_receive']),
      received: value(json['received']),
      current: json['current'] == null ? null : JourneyEarnings.fromJson(asJson(json['current'])),
      journeys: [for (final row in rows(json['journeys'])) JourneyEarnings.fromJson(row)],
      payments: [for (final row in rows(json['payments'])) PayRecord.fromJson(row)],
    );
  }

  final bool configured;
  final double today;
  final double week;
  final double month;
  final double total;
  final double awaiting;
  final double toReceive;
  final double received;
  final JourneyEarnings? current;
  final List<JourneyEarnings> journeys;
  final List<PayRecord> payments;

  /// Sem remuneração cadastrada e sem nada apurado ou pago no passado.
  bool get isEmpty => !configured && total == 0 && journeys.isEmpty && payments.isEmpty;
}

/// Leitura com cópia no aparelho.
class Saved<T> {
  const Saved({this.data, this.savedAt, this.failed = false});

  /// `null` quando o servidor não oferece a consulta ou não há o que mostrar.
  final T? data;

  /// Preenchido quando o dado veio do aparelho, sem conexão.
  final DateTime? savedAt;

  /// Não foi possível ler nem havia cópia.
  final bool failed;
}
