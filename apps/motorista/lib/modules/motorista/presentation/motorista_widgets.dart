import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';

/// Miniatura do equipamento: a foto da etiqueta guardada no aparelho (funciona sem internet),
/// com toque para abrir; sem foto, um ícone no mesmo espaço.
class LabelThumb extends StatelessWidget {
  const LabelThumb({super.key, required this.file, this.size = 56, this.title = ''});
  final File? file;
  final double size;
  final String title;

  @override
  Widget build(BuildContext context) {
    final f = file;
    final placeholder = Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: context.scheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(uwRadius)),
      child: Icon(Icons.devices_other_rounded, color: context.uw.muted, semanticLabel: 'Sem foto do equipamento'),
    );
    if (f == null) return placeholder;
    return GestureDetector(
      onTap: () => openMediaViewer(context, [MediaItem.image(FileImage(f), title: title)]),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(uwRadius),
        child: Image.file(
          f,
          width: size,
          height: size,
          fit: BoxFit.cover,
          cacheWidth: 200,
          errorBuilder: (_, _, _) => placeholder,
        ),
      ),
    );
  }
}

/// Coleta (azul, seta para baixo à esquerda) ou entrega (verde, seta para cima à direita).
class OperationTag extends StatelessWidget {
  const OperationTag({super.key, required this.pickup});
  final bool pickup;

  @override
  Widget build(BuildContext context) {
    final color = pickup ? context.uw.pickup : context.uw.delivery;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: UwSpace.sm, vertical: UwSpace.xs),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(uwRadius)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(pickup ? Icons.south_west_rounded : Icons.north_east_rounded, size: 13, color: color),
          const SizedBox(width: 3),
          Text(pickup ? 'Coleta' : 'Entrega', style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }
}

/// Coordenadas da parada quando a rota tem; senão o endereço. O GPS da jornada segue ativo.
Uri mapsUri(String address, {double? latitude, double? longitude}) => Uri.https('www.google.com', '/maps/dir/', {
  'api': '1',
  'destination': latitude != null && longitude != null ? '$latitude,$longitude' : address,
  'travelmode': 'driving',
});

Future<void> openMaps(BuildContext context, String address, {double? latitude, double? longitude}) async {
  final messenger = ScaffoldMessenger.of(context);
  final ok = await launchUrl(mapsUri(address, latitude: latitude, longitude: longitude), mode: LaunchMode.externalApplication);
  if (!ok) messenger.showSnackBar(const SnackBar(content: Text('Não foi possível abrir o Google Maps.')));
}

String stopTitle(Stop stop) => '${stop.operationLabel} · ${stop.orderLabel}';
