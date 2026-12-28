import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/shared/theme/theme.dart';

/// Toque fora de um campo de texto fecha o teclado também em dispositivos móveis.
void dismissInputOnTapOutside(Object event) => FocusManager.instance.primaryFocus?.unfocus();

/// Rótulo acima do campo: mesma posição em todo o aplicativo.
class UwLabeled extends StatelessWidget {
  const UwLabeled({super.key, required this.label, required this.child});
  final String label;
  final Widget child;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(label, style: context.text.labelLarge?.copyWith(fontWeight: FontWeight.w700)),
      const SizedBox(height: UwSpace.xs),
      Semantics(label: label, child: child),
    ],
  );
}

class UwTextField extends StatelessWidget {
  const UwTextField({
    super.key,
    required this.label,
    required this.controller,
    this.hint,
    this.maxLines = 1,
    this.maxLength,
    this.keyboardType,
    this.inputFormatters,
    this.textCapitalization = TextCapitalization.none,
    this.textInputAction,
    this.prefixIcon,
    this.suffixIcon,
    this.prefixText,
    this.obscureText = false,
    this.enabled = true,
    this.autofillHints,
    this.onChanged,
    this.onSubmitted,
  });

  final String label;
  final TextEditingController controller;
  final String? hint;
  final int maxLines;
  final int? maxLength;
  final TextInputType? keyboardType;
  final List<TextInputFormatter>? inputFormatters;
  final TextCapitalization textCapitalization;
  final TextInputAction? textInputAction;
  final Widget? prefixIcon;
  final Widget? suffixIcon;
  final String? prefixText;
  final bool obscureText;
  final bool enabled;
  final Iterable<String>? autofillHints;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) => UwLabeled(
    label: label,
    child: TextField(
      onTapOutside: dismissInputOnTapOutside,
      controller: controller,
      textAlignVertical: TextAlignVertical.center,
      maxLines: maxLines,
      minLines: 1,
      maxLength: maxLength,
      keyboardType: keyboardType,
      inputFormatters: inputFormatters,
      textCapitalization: textCapitalization,
      textInputAction: textInputAction,
      obscureText: obscureText,
      enabled: enabled,
      autofillHints: autofillHints,
      onChanged: onChanged,
      onSubmitted: onSubmitted,
      decoration: InputDecoration(
        hintText: hint,
        prefixIcon: prefixIcon,
        suffixIcon: suffixIcon,
        prefixText: prefixText,
        // Sem isto o prefixo ("R$") só apareceria com o campo em foco ou preenchido.
        floatingLabelBehavior: prefixText == null ? null : FloatingLabelBehavior.always,
        counterText: '',
      ),
    ),
  );
}

class UwDropdown<T> extends StatelessWidget {
  const UwDropdown({super.key, required this.label, required this.value, required this.options, required this.onChanged});
  final String label;
  final T value;
  final Map<T, String> options;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) => UwLabeled(
    label: label,
    child: DropdownButtonFormField<T>(
      key: ValueKey(value),
      initialValue: value,
      isExpanded: true,
      alignment: Alignment.centerLeft,
      borderRadius: BorderRadius.circular(uwRadius),
      dropdownColor: context.scheme.surface,
      selectedItemBuilder: (context) => [
        for (final e in options.entries)
          Align(alignment: Alignment.center, child: Text(e.value, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis)),
      ],
      items: [
        for (final e in options.entries) DropdownMenuItem(value: e.key, child: Text(e.value, overflow: TextOverflow.ellipsis)),
      ],
      onChanged: (v) {
        if (v != null) onChanged(v);
      },
    ),
  );
}
