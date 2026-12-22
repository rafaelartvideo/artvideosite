import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/shared/theme/theme.dart';

/// Etiqueta de situação (cor semântica + texto: nunca só cor).
class StatusPill extends StatelessWidget {
  const StatusPill(this.label, {super.key, this.color});
  final String label;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final tone = color ?? context.scheme.primary;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: tone.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(99)),
      child: Text(label, style: TextStyle(color: tone, fontSize: 12, fontWeight: FontWeight.w700)),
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
          Expanded(child: Text(text, style: context.text.bodySmall?.copyWith(fontWeight: FontWeight.w600))),
          ?action,
        ],
      ),
    );
  }
}

/// Faixa que resume conexão e sincronização no topo das telas.
class SyncBanners extends StatelessWidget {
  const SyncBanners({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final children = <Widget>[
      if (!c.online)
        const InfoBanner(
          icon: Icons.cloud_off_rounded,
          text: 'Sem internet. Você pode continuar: os registros ficam guardados e são enviados depois.',
        ),
      if (c.pendingCount > 0)
        InfoBanner(
          icon: Icons.sync_rounded,
          text: c.pendingCount == 1 ? '1 registro aguardando envio.' : '${c.pendingCount} registros aguardando envio.',
          action: c.online
              ? TextButton(onPressed: c.drainOutbox, child: const Text('Enviar agora'))
              : null,
        ),
      if (c.failedOps.isNotEmpty)
        InfoBanner(
          icon: Icons.error_outline_rounded,
          color: context.uw.danger,
          text: '${c.failedOps.length} registro(s) recusado(s) pelo servidor. Veja em Ajustes.',
        ),
    ];
    if (children.isEmpty) return const SizedBox.shrink();
    return Column(
      children: [for (final child in children) Padding(padding: const EdgeInsets.only(bottom: 8), child: child)],
    );
  }
}

class SyncChip extends StatelessWidget {
  const SyncChip({super.key, required this.pending});
  final bool pending;

  @override
  Widget build(BuildContext context) => pending
      ? StatusPill('Pendente de envio', color: context.uw.warning)
      : StatusPill('Sincronizado', color: context.uw.success);
}

/// Foto da etiqueta guardada no aparelho (funciona sem internet).
class LabelThumb extends StatelessWidget {
  const LabelThumb({super.key, required this.file, this.size = 56});
  final File? file;
  final double size;

  @override
  Widget build(BuildContext context) {
    final f = file;
    if (f == null) return const SizedBox.shrink();
    return GestureDetector(
      onTap: () => showDialog<void>(
        context: context,
        builder: (_) => Dialog(
          child: InteractiveViewer(child: Image.file(f, fit: BoxFit.contain)),
        ),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: Image.file(
          f,
          width: size,
          height: size,
          fit: BoxFit.cover,
          cacheWidth: 200,
          errorBuilder: (_, _, _) => const SizedBox.shrink(),
        ),
      ),
    );
  }
}

Future<void> openMaps(BuildContext context, String address) async {
  final uri = Uri.https('www.google.com', '/maps/dir/', {
    'api': '1',
    'destination': address,
    'travelmode': 'driving',
  });
  final messenger = ScaffoldMessenger.of(context);
  final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!ok) messenger.showSnackBar(const SnackBar(content: Text('Não foi possível abrir o Google Maps.')));
}

Future<void> callPhone(BuildContext context, String phone) async {
  final messenger = ScaffoldMessenger.of(context);
  final ok = await launchUrl(Uri(scheme: 'tel', path: digitsOnly(phone)));
  if (!ok) messenger.showSnackBar(const SnackBar(content: Text('Não foi possível abrir o discador.')));
}

String stopTitle(Stop stop) => '${stop.operationLabel} · ${stop.orderLabel}';

void showMessage(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}

/// Mostra a mensagem de erro/aviso do controlador uma única vez.
class MessageListener extends StatefulWidget {
  const MessageListener({super.key, required this.controller, required this.child});
  final MotoristaController controller;
  final Widget child;

  @override
  State<MessageListener> createState() => _MessageListenerState();
}

class _MessageListenerState extends State<MessageListener> {
  String _last = '';

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_check);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_check);
    super.dispose();
  }

  void _check() {
    final text = widget.controller.message;
    if (text.isNotEmpty && text != _last && mounted) {
      _last = text;
      showMessage(context, text);
      widget.controller.clearMessage();
    } else if (text.isEmpty) {
      _last = '';
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
