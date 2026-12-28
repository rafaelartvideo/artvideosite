import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/shared/theme/theme.dart';

/// Peças do design system usadas por qualquer módulo (Motorista hoje; Técnico, Atendimento e
/// Gestão depois). Tela nova compõe com estas peças em vez de criar variantes próprias.

/// Telas estreitas ou fonte grande: o que iria lado a lado passa a ficar empilhado.
bool uwIsNarrow(BuildContext context, double width, {double min = 300}) =>
    width < min || MediaQuery.textScalerOf(context).scale(1) > 1.3;

/// Número com rótulo, para resumos na mesma linha (paradas, pendentes, concluídas).
class UwStatTile extends StatelessWidget {
  const UwStatTile({super.key, required this.icon, required this.value, required this.label, required this.color});
  final IconData icon;
  final String value;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    label: '$label: $value',
    excludeSemantics: true,
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: UwSpace.sm, vertical: UwSpace.sm),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.10), borderRadius: BorderRadius.circular(uwRadius)),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(icon, size: 16, color: color),
                const SizedBox(width: UwSpace.xs),
                Text(value, style: context.text.titleLarge?.copyWith(color: color, fontWeight: FontWeight.w800)),
              ],
            ),
          ),
          FittedBox(fit: BoxFit.scaleDown, child: Text(label, style: context.text.bodySmall)),
        ],
      ),
    ),
  );
}

/// Colunas de mesma largura e altura; empilha quando não cabem.
class UwEqualRow extends StatelessWidget {
  const UwEqualRow({super.key, required this.children, this.minWidth = 0});
  final List<Widget> children;

  /// Abaixo desta largura (ou com fonte grande) os itens ficam um sob o outro; 0 nunca empilha.
  final double minWidth;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) => minWidth > 0 && uwIsNarrow(context, box.maxWidth, min: minWidth)
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (i, child) in children.indexed) ...[if (i > 0) const SizedBox(height: UwSpace.sm), child],
            ],
          )
        : IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final (i, child) in children.indexed) ...[
                  if (i > 0) const SizedBox(width: UwSpace.sm),
                  Expanded(child: child),
                ],
              ],
            ),
          ),
  );
}

/// Informações identificadas: nenhum valor aparece sem o rótulo. Duas colunas quando cabem.
class UwInfoGrid extends StatelessWidget {
  const UwInfoGrid(this.items, {super.key});
  final List<(String, String)> items;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final single = uwIsNarrow(context, box.maxWidth, min: 260);
      final width = single ? box.maxWidth : (box.maxWidth - UwSpace.md) / 2;
      return Wrap(
        spacing: UwSpace.md,
        runSpacing: UwSpace.sm,
        children: [for (final (label, value) in items) SizedBox(width: width, child: UwInfo(label, value))],
      );
    },
  );
}

/// Rótulo pequeno sobre o valor.
class UwInfo extends StatelessWidget {
  const UwInfo(this.label, this.value, {super.key});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(label, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
        Text(value.isEmpty ? 'Não informado' : value, style: const TextStyle(fontWeight: FontWeight.w600)),
      ],
    ),
  );
}

/// Linha "rótulo ... valor" de resumos (financeiro, veículo).
class UwValueRow extends StatelessWidget {
  const UwValueRow(this.label, this.value, {super.key, this.icon, this.muted = false});
  final String label;
  final String value;
  final IconData? icon;

  /// Valor ausente ou ainda não calculado.
  final bool muted;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: UwSpace.xs),
    child: MergeSemantics(
      child: Row(
        children: [
          if (icon != null) ...[Icon(icon, size: 16, color: context.uw.muted), const SizedBox(width: UwSpace.sm)],
          Expanded(child: Text(label)),
          const SizedBox(width: UwSpace.sm),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: muted ? TextStyle(color: context.uw.muted) : const TextStyle(fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    ),
  );
}

/// Ação secundária compacta: ícone sobre o texto, para três caberem na mesma linha.
class UwTileButton extends StatelessWidget {
  const UwTileButton({super.key, required this.icon, required this.label, required this.onPressed, this.tooltip});
  final IconData icon;
  final String label;
  final VoidCallback? onPressed;
  final String? tooltip;

  @override
  Widget build(BuildContext context) => tooltip == null ? _button() : Tooltip(message: tooltip!, child: _button());

  Widget _button() => OutlinedButton(
    onPressed: onPressed,
    style: OutlinedButton.styleFrom(
      minimumSize: const Size(48, 56),
      padding: const EdgeInsets.symmetric(horizontal: UwSpace.xs, vertical: UwSpace.sm),
    ),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Icon(icon, size: 20),
        const SizedBox(height: UwSpace.xs),
        FittedBox(fit: BoxFit.scaleDown, child: Text(label, maxLines: 1)),
      ],
    ),
  );
}

/// Filtro compacto de escolha única, com ícone: ocupa a linha inteira em partes iguais.
class UwFilterRow<T> extends StatelessWidget {
  const UwFilterRow({super.key, required this.values, required this.selected, required this.label, required this.icon, required this.onSelected});
  final List<T> values;
  final T selected;
  final String Function(T) label;
  final IconData Function(T) icon;
  final ValueChanged<T> onSelected;

  @override
  Widget build(BuildContext context) => Container(
    decoration: BoxDecoration(
      color: context.scheme.surface,
      borderRadius: BorderRadius.circular(uwRadius),
      border: Border.all(color: context.scheme.outlineVariant),
    ),
    padding: const EdgeInsets.all(2),
    child: IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final value in values) Expanded(child: _segment(context, value, value == selected)),
        ],
      ),
    ),
  );

  Widget _segment(BuildContext context, T value, bool on) {
    final color = on ? context.scheme.primary : context.uw.muted;
    return Semantics(
      button: true,
      selected: on,
      label: label(value),
      excludeSemantics: true,
      child: Material(
        color: on ? context.scheme.primary.withValues(alpha: 0.14) : Colors.transparent,
        borderRadius: BorderRadius.circular(uwRadius - 2),
        child: InkWell(
          borderRadius: BorderRadius.circular(uwRadius - 2),
          onTap: () => onSelected(value),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 2, vertical: UwSpace.xs),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(icon(value), size: 18, color: color),
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      label(value),
                      style: context.text.bodySmall?.copyWith(color: color, fontWeight: on ? FontWeight.w800 : FontWeight.w500),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Lista sem itens: diz o que falta e, quando houver, o que fazer.
class UwEmptyState extends StatelessWidget {
  const UwEmptyState({super.key, required this.icon, required this.title, this.message = '', this.action});
  final IconData icon;
  final String title;
  final String message;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(UwSpace.xl),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 36, color: context.uw.muted),
        const SizedBox(height: UwSpace.sm),
        Text(title, style: const TextStyle(fontWeight: FontWeight.w700), textAlign: TextAlign.center),
        if (message.isNotEmpty) ...[
          const SizedBox(height: UwSpace.xs),
          Text(message, textAlign: TextAlign.center, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
        ],
        if (action != null) ...[const SizedBox(height: UwSpace.md), action!],
      ],
    ),
  );
}

/// Espaço reservado enquanto a lista carrega (parado, para não gastar bateria).
class UwSkeleton extends StatelessWidget {
  const UwSkeleton({super.key, this.count = 3, this.height = 72});
  final int count;
  final double height;

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Carregando',
    child: Column(
      children: [
        for (var i = 0; i < count; i++)
          Container(
            height: height,
            margin: const EdgeInsets.only(bottom: UwSpace.sm),
            decoration: BoxDecoration(color: context.scheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(uwRadius)),
          ),
      ],
    ),
  );
}

/// Título de seção.
class UwSectionTitle extends StatelessWidget {
  const UwSectionTitle(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: UwSpace.lg, bottom: UwSpace.sm),
    child: Semantics(header: true, child: Text(text, style: context.text.titleMedium?.copyWith(fontWeight: FontWeight.w800))),
  );
}
