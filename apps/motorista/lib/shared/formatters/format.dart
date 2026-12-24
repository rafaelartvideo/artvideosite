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

/// Duração curta em português: "2 h 15 min".
String formatDuration(Duration d) {
  final hours = d.inHours;
  final minutes = d.inMinutes.remainder(60);
  if (hours == 0) return '$minutes min';
  return '$hours h ${minutes.toString().padLeft(2, '0')} min';
}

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
