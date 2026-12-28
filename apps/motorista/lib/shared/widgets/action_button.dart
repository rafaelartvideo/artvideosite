import 'package:material_ui/material_ui.dart';


enum ActionStyle { filled, outlined, text }

/// Botão de ação padrão: texto e, à direita dele, o ícone. Durante [loading] o ícone vira um
/// indicador, o rótulo pode mudar e o toque fica bloqueado (sem acionamento duplicado).
class ActionButton extends StatelessWidget {
  const ActionButton({
    super.key,
    required this.label,
    this.icon,
    required this.onPressed,
    this.loading = false,
    this.loadingLabel,
    this.style = ActionStyle.filled,
    this.buttonStyle,
    this.tone,
  });

  final String label;
  /// Sem ícone quando o rótulo sozinho já diz a ação.
  final IconData? icon;
  final VoidCallback? onPressed;
  final bool loading;
  final String? loadingLabel;
  final ActionStyle style;
  final ButtonStyle? buttonStyle;

  /// Preenchimento com significado (entrega verde, coleta azul); o texto fica branco.
  final Color? tone;

  @override
  Widget build(BuildContext context) {
    final child = Row(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Flexible(
          child: Text(
            loading ? loadingLabel ?? label : label,
            textAlign: TextAlign.center,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
        ),
        if (loading) ...[
          const SizedBox(width: 8),
          const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
        ] else if (icon != null) ...[
          const SizedBox(width: 8),
          Icon(icon, size: 18),
        ],
      ],
    );
    final tap = loading ? null : onPressed;
    return switch (style) {
      ActionStyle.filled => FilledButton(
        onPressed: tap,
        style: tone == null
            ? buttonStyle
            : FilledButton.styleFrom(backgroundColor: tone, foregroundColor: Colors.white),
        child: child,
      ),
      ActionStyle.outlined => OutlinedButton(onPressed: tap, style: buttonStyle, child: child),
      ActionStyle.text => TextButton(onPressed: tap, style: buttonStyle, child: child),
    };
  }
}
