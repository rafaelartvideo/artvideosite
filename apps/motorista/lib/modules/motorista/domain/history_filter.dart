import 'package:motorista_union/shared/utils/json.dart';

enum HistoryPeriod {
  all('Tudo', null),
  week('7 dias', 7),
  month('30 dias', 30),
  quarter('90 dias', 90);

  const HistoryPeriod(this.label, this.days);
  final String label;
  final int? days;
}

enum HistoryStatus {
  all('Todas'),
  finished('Concluídas'),
  cancelled('Canceladas');

  const HistoryStatus(this.label);
  final String label;
}

bool isCancelledJourney(Json row) => str(row['cancel_reason']).isNotEmpty;

/// Jornadas encerradas que entram no filtro (o período considera o encerramento).
List<Json> filterHistory(List<Json> rows, HistoryPeriod period, HistoryStatus status, DateTime now) {
  final days = period.days;
  final cutoff = days == null ? null : now.subtract(Duration(days: days));
  return [
    for (final row in rows)
      if ((cutoff == null || (parseDate(row['ended_at'])?.isAfter(cutoff) ?? false)) &&
          (status == HistoryStatus.all || isCancelledJourney(row) == (status == HistoryStatus.cancelled)))
        row,
  ];
}

/// Com um período escolhido, ainda há páginas do servidor que podem entrar no filtro
/// (a lista vem da mais recente para a mais antiga).
bool periodNeedsMore(List<Json> rows, int total, HistoryPeriod period, DateTime now) {
  final days = period.days;
  if (days == null || rows.length >= total) return false;
  final oldest = rows.isEmpty ? null : parseDate(rows.last['ended_at']);
  return oldest == null || oldest.isAfter(now.subtract(Duration(days: days)));
}

/// Coletas, entregas e despesas de uma jornada encerrada (só operações não canceladas).
class HistoryTotals {
  const HistoryTotals({this.pickups = 0, this.deliveries = 0, this.expenses = 0});

  factory HistoryTotals.of(Json detail) {
    var pickups = 0, deliveries = 0;
    for (final job in rows(detail['jobs'])) {
      if (str(job['status']) == 'cancelled') continue;
      str(job['kind']) == 'delivery' ? deliveries++ : pickups++;
    }
    return HistoryTotals(pickups: pickups, deliveries: deliveries, expenses: toDouble(detail['expenses_total']) ?? 0);
  }

  final int pickups;
  final int deliveries;
  final double expenses;
}
