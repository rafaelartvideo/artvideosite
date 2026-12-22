import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/modules/motorista/domain/stop.dart';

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

String stopTitle(Stop stop) => '${stop.operationLabel} · ${stop.orderLabel}';
