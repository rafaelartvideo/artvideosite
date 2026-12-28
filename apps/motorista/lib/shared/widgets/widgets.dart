import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/notifications/message_source.dart';
import 'package:motorista_union/shared/theme/theme.dart';

export 'package:motorista_union/core/notifications/message_source.dart' show FeedbackTone;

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

SnackBar feedbackSnackBar(String text, FeedbackTone tone) {
  final (background, icon) = switch (tone) {
    FeedbackTone.success => (const Color(0xFF166534), Icons.check_circle_outline_rounded),
    FeedbackTone.error => (const Color(0xFFB91C1C), Icons.error_outline_rounded),
    FeedbackTone.warning => (const Color(0xFF92400E), Icons.warning_amber_rounded),
    FeedbackTone.info => (const Color(0xFF1E40AF), Icons.info_outline_rounded),
  };
  return SnackBar(
    backgroundColor: background,
    behavior: SnackBarBehavior.floating,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(uwRadius)),
    content: Row(children: [
      Icon(icon, color: Colors.white),
      const SizedBox(width: UwSpace.sm),
      Expanded(child: Text(text, style: const TextStyle(color: Colors.white))),
    ]),
  );
}

void showFeedback(ScaffoldMessengerState messenger, String text, FeedbackTone tone) {
  if (!messenger.mounted) return;
  messenger..hideCurrentSnackBar()..showSnackBar(feedbackSnackBar(text, tone));
}

void showMessage(BuildContext context, String text, {FeedbackTone tone = FeedbackTone.info}) {
  showFeedback(ScaffoldMessenger.of(context), text, tone);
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
      showMessage(context, text, tone: widget.source.messageTone);
      widget.source.clearMessage();
    } else if (text.isEmpty) {
      _last = '';
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
