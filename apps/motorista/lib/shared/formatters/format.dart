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

/// Apenas dígitos, para discar.
String digitsOnly(String value) => value.replaceAll(RegExp(r'[^0-9+]'), '');
