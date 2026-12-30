import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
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

/// Coleta (azul), entrega ou serviço (verde), sempre com o nome escrito: nunca só a cor.
class OperationTag extends StatelessWidget {
  const OperationTag({super.key, required this.pickup, this.service = false});
  final bool pickup;
  final bool service;

  @override
  Widget build(BuildContext context) => Text(
    service
        ? 'Serviço'
        : pickup
        ? 'Coleta'
        : 'Entrega',
    style: context.text.titleSmall,
  );
}

/// Cor de cada situação do endereço, igual na lista, na rota e no mapa. São cores de
/// preenchimento: o número e o ícone continuam legíveis nos temas claro e escuro.
Color addressColor(BuildContext context, AddressState state) => switch (state) {
  AddressState.done => context.uw.deliveryFill,
  AddressState.inProgress => context.uw.pickupFill,
  AddressState.partial => const Color(0xFFEAB308),
  AddressState.cancelled => const Color(0xFFC62828),
  AddressState.pending => const Color(0xFF6B7280),
};

/// Cor do número sobre a bolinha: escuro no amarelo, branco nas demais.
Color addressForeground(AddressState state) =>
    state == AddressState.partial ? const Color(0xFF111827) : Colors.white;

/// Bolinha da parada: número na sequência, check quando concluída e X quando cancelada.
class AddressDot extends StatelessWidget {
  const AddressDot({super.key, required this.state, required this.number, this.radius = 16});
  final AddressState state;
  final int number;
  final double radius;

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Parada $number: ${state.label}',
    excludeSemantics: true,
    child: CircleAvatar(
      radius: radius,
      backgroundColor: addressColor(context, state),
      child: switch (state) {
        AddressState.done => const Icon(Icons.check_rounded, size: 18, color: Colors.white),
        AddressState.cancelled => const Icon(Icons.close_rounded, size: 18, color: Colors.white),
        _ => Text('$number', style: TextStyle(color: addressForeground(state), fontWeight: FontWeight.w800)),
      },
    ),
  );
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
  if (!ok) showFeedback(messenger, 'Não foi possível abrir o Google Maps.', FeedbackTone.error);
}

String stopTitle(Stop stop) => '${stop.operationLabel} · ${stop.orderLabel}';
