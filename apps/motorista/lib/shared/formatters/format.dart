import 'package:intl/intl.dart';

import 'package:motorista_union/shared/utils/json.dart';

String formatDateTime(Object? value) {
  final date = parseDate(value);
  return date == null ? '—' : DateFormat('dd/MM/yyyy • HH:mm').format(date.toLocal());
}

String formatHour(Object? value) {
  final date = parseDate(value);
  return date == null ? '—' : DateFormat('HH:mm').format(date.toLocal());
}

String formatMoney(Object? value) =>
    NumberFormat.currency(locale: 'pt_BR', symbol: r'R$').format(num.tryParse(str(value)) ?? 0);

/// Duração curta em português: "2 h 15 min"; acima de um dia, "4 d 5 h 19 min".
String formatDuration(Duration d) {
  final days = d.inDays;
  final hours = d.inHours.remainder(24);
  final minutes = d.inMinutes.remainder(60).toString().padLeft(2, '0');
  if (days > 0) return '$days d $hours h $minutes min';
  if (hours == 0) return '${d.inMinutes} min';
  return '$hours h $minutes min';
}

/// Tempo de uma jornada aberta: "02h 35min"; acima de um dia, "2d 05h 10min".
String formatElapsed(Duration d) {
  final elapsed = d.isNegative ? Duration.zero : d;
  String two(int v) => v.toString().padLeft(2, '0');
  final text = '${two(elapsed.inHours.remainder(24))}h ${two(elapsed.inMinutes.remainder(60))}min';
  return elapsed.inDays > 0 ? '${elapsed.inDays}d $text' : text;
}

/// Início e término de um período. O término mostra a data quando cai em outro dia, para um
/// período de vários dias não parecer de algumas horas.
String formatPeriod(DateTime? start, DateTime? end) {
  if (start == null || end == null) return '${formatDateTime(start)} – ${formatDateTime(end)}';
  final a = start.toLocal();
  final b = end.toLocal();
  final sameDay = a.year == b.year && a.month == b.month && a.day == b.day;
  return '${formatDateTime(start)} – ${sameDay ? formatHour(end) : formatDateTime(end)}';
}

/// Duração de um vídeo: "0:12".
String formatClip(Duration d) => '${d.inMinutes}:${d.inSeconds.remainder(60).toString().padLeft(2, '0')}';

/// Tamanho de arquivo legível: "42,3 MB".
String formatBytes(int bytes) {
  if (bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  var value = bytes.toDouble();
  var unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  final text = unit == 0 ? value.toStringAsFixed(0) : NumberFormat('0.0', 'pt_BR').format(value);
  return '$text ${units[unit]}';
}

/// Data curta: "22/12/2026".
String formatDate(Object? value) {
  final date = parseDate(value);
  return date == null ? '—' : DateFormat('dd/MM/yyyy').format(date.toLocal());
}

/// "1 parada", "2 paradas".
String plural(int count, String one, String many) => '$count ${count == 1 ? one : many}';

/// Apenas dígitos, para discar.
String digitsOnly(String value) => value.replaceAll(RegExp(r'[^0-9+]'), '');
