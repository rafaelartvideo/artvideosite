import 'package:flutter/services.dart';
import 'package:intl/intl.dart';

/// Máscara de moeda brasileira: os dígitos entram pelos centavos ("1234" vira "12,34").
class BrlInputFormatter extends TextInputFormatter {
  const BrlInputFormatter();

  /// Até R$ 999.999,99; o limite de negócio é conferido no registro.
  static const _maxDigits = 8;

  @override
  TextEditingValue formatEditUpdate(TextEditingValue oldValue, TextEditingValue newValue) {
    var digits = newValue.text.replaceAll(RegExp(r'\D'), '').replaceFirst(RegExp(r'^0+'), '');
    if (digits.length > _maxDigits) return oldValue;
    if (digits.isEmpty) return TextEditingValue.empty;
    final text = NumberFormat('#,##0.00', 'pt_BR').format(int.parse(digits) / 100);
    return TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length));
  }
}

/// Valor digitado com a máscara ("1.234,56"); `null` quando vazio.
double? parseBrl(String text) {
  final digits = text.replaceAll(RegExp(r'\D'), '');
  return digits.isEmpty ? null : int.parse(digits) / 100;
}

/// Quantidade decimal com vírgula ou ponto ("40,5" ou "40.5").
double? parseDecimal(String text) => double.tryParse(text.trim().replaceAll(',', '.'));
