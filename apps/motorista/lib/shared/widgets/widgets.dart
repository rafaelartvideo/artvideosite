import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/notifications/message_source.dart';
import 'package:motorista_union/shared/theme/theme.dart';

/// Etiqueta de situação (cor semântica + ícone e texto: nunca só cor).
class StatusPill extends StatelessWidget {
  const StatusPill(this.label, {super.key, this.color, this.icon, this.leading});
  final String label;
  final Color? color;
  final IconData? icon;

  /// Substitui o ícone (ex.: ícone animado).
  final Widget? leading;

  @override
  Widget build(BuildContext context) {
    final tone = color ?? context.scheme.primary;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: UwSpace.sm, vertical: UwSpace.xs),
      decoration: BoxDecoration(color: tone.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(99)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (leading != null) ...[leading!, const SizedBox(width: UwSpace.xs)]
          else if (icon != null) ...[Icon(icon, size: 14, color: tone), const SizedBox(width: UwSpace.xs)],
          Flexible(child: Text(label, style: TextStyle(color: tone, fontSize: 12, fontWeight: FontWeight.w700))),
        ],
      ),
    );
  }
}

/// Aviso de estado: sem internet, itens pendentes de envio, jornada rastreando.
class InfoBanner extends StatelessWidget {
  const InfoBanner({super.key, required this.icon, required this.text, this.color, this.action});
  final IconData icon;
  final String text;
  final Color? color;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final tone = color ?? context.uw.warning;
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: tone.withValues(alpha: 0.35)),
      ),
      child: Row(
        children: [
          Icon(icon, color: tone, size: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(text, style: context.text.bodySmall?.copyWith(fontWeight: FontWeight.w600)),
                // A ação fica abaixo do texto: não estoura em telas pequenas ou com fonte grande.
                ?action,
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class SyncChip extends StatelessWidget {
  const SyncChip({super.key, required this.pending});
  final bool pending;

  @override
  Widget build(BuildContext context) => pending
      ? StatusPill('Pendente de envio', color: context.uw.warning, icon: Icons.cloud_upload_outlined)
      : StatusPill('Sincronizado', color: context.uw.success, icon: Icons.cloud_done_outlined);
}

void showMessage(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}

/// Mostra a mensagem de erro/aviso da fonte uma única vez.
class MessageListener extends StatefulWidget {
  const MessageListener({super.key, required this.source, required this.child});
  final MessageSource source;
  final Widget child;

  @override
  State<MessageListener> createState() => _MessageListenerState();
}

class _MessageListenerState extends State<MessageListener> {
  String _last = '';

  @override
  void initState() {
    super.initState();
    widget.source.addListener(_check);
  }

  @override
  void dispose() {
    widget.source.removeListener(_check);
    super.dispose();
  }

  void _check() {
    final text = widget.source.message;
    if (text.isNotEmpty && text != _last && mounted) {
      _last = text;
      showMessage(context, text);
      widget.source.clearMessage();
    } else if (text.isEmpty) {
      _last = '';
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
