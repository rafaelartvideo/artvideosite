/// Auxiliares para os dados JSON devolvidos pelo Supabase (tipagem frouxa, valores nulos).
typedef Json = Map<String, dynamic>;

Json asJson(Object? value) =>
    value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};

List<Json> rows(Object? value) => value is List
    ? value.whereType<Map>().map((v) => Map<String, dynamic>.from(v)).toList()
    : <Json>[];

String str(Object? value, [String fallback = '']) =>
    value == null || value.toString().trim().isEmpty
    ? fallback
    : value.toString();

DateTime? parseDate(Object? value) {
  final text = str(value);
  return text.isEmpty ? null : DateTime.tryParse(text);
}

double? toDouble(Object? value) =>
    value is num ? value.toDouble() : double.tryParse(str(value));
