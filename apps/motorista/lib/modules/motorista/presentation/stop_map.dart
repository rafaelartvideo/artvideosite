import 'dart:io';

import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/journey_route.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_card.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/uw_sheet.dart';

/// Quanto aparece em cada marcador: longe, só o número; perto, foto, nome e OS.
enum MarkerDetail { dot, photo, full }

MarkerDetail markerDetail(double zoom) => zoom >= 14
    ? MarkerDetail.full
    : zoom >= 12
    ? MarkerDetail.photo
    : MarkerDetail.dot;

const _dotSize = 30.0;

/// Largura, altura e distância mínima entre marcadores de cada nível.
({double width, double height, double spacing}) _metrics(MarkerDetail detail) => switch (detail) {
  MarkerDetail.dot => (width: 36, height: 36, spacing: 34),
  MarkerDetail.photo => (width: 52, height: 90, spacing: 52),
  MarkerDetail.full => (width: 120, height: 130, spacing: 110),
};

/// Cor do indicador pela situação: pendente cinza, em andamento azul, parcial amarelo,
/// concluída verde e cancelada vermelho. O tipo (coleta ou entrega) fica na etiqueta ao lado.
({Color fill, Color ink}) stopStatusColors(BuildContext context, StopProgress progress) => switch (progress) {
  StopProgress.pending => (fill: const Color(0xFF6B7280), ink: Colors.white),
  StopProgress.inProgress => (fill: context.uw.pickupFill, ink: Colors.white),
  StopProgress.partial => (fill: const Color(0xFFEAB308), ink: const Color(0xFF3B2F00)),
  StopProgress.done => (fill: context.uw.deliveryFill, ink: Colors.white),
  StopProgress.cancelled => (fill: const Color(0xFFDC2626), ink: Colors.white),
};

/// Conteúdo da bolinha: check quando concluída, X quando cancelada, senão o número da parada.
Widget stopStatusMark(StopProgress progress, String number, Color ink, {double size = 18, double? fontSize}) => switch (progress) {
  StopProgress.done => Icon(Icons.check_rounded, size: size, color: ink),
  StopProgress.cancelled => Icon(Icons.close_rounded, size: size, color: ink),
  _ => Text(number, style: TextStyle(color: ink, fontSize: fontSize, fontWeight: FontWeight.w800)),
};

/// Mapa das paradas, usado na aba Mapa e na rota da jornada.
class StopMap extends StatefulWidget {
  const StopMap({
    super.key,
    required this.controller,
    required this.stops,
    required this.map,
    this.me,
    this.tileProvider,
    this.onReady,
  });
  final MotoristaController controller;
  final List<RouteStop> stops;
  final MapController map;
  final LatLng? me;
  final TileProvider? tileProvider;
  final VoidCallback? onReady;

  @override
  State<StopMap> createState() => _StopMapState();
}

class _StopMapState extends State<StopMap> {
  double _zoom = 15;

  /// Só reconstrói os marcadores quando o zoom muda o bastante para mudar o agrupamento.
  void _onPosition(MapCamera camera, bool gesture) {
    final zoom = (camera.zoom * 2).round() / 2;
    if (zoom == _zoom) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) setState(() => _zoom = zoom);
    });
  }

  List<Marker> _markers(BuildContext context) {
    final placed = [for (final s in widget.stops) if (s.position != null) s];
    final detail = markerDetail(_zoom);
    final size = _metrics(detail);
    final clusters = clusterPoints([for (final s in placed) s.position!], _zoom, size.spacing);
    return [
      for (final cluster in clusters)
        () {
          final members = [for (final i in cluster) placed[i]];
          final position = members.first.position!;
          return Marker(
            point: LatLng(position.$1, position.$2),
            width: size.width,
            height: size.height,
            // O ponto geográfico fica na base do marcador.
            alignment: detail == MarkerDetail.dot ? Alignment.center : Alignment.topCenter,
            child: StopMarker(
              controller: widget.controller,
              stops: members,
              detail: detail,
              onTap: () => showStopSheet(context, widget.controller, members),
            ),
          );
        }(),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final points = [
      ?widget.me,
      for (final s in widget.stops)
        if (s.position != null) LatLng(s.position!.$1, s.position!.$2),
    ];
    return FlutterMap(
      mapController: widget.map,
      options: MapOptions(
        onMapReady: () {
          widget.onReady?.call();
          _onPosition(widget.map.camera, false);
        },
        onPositionChanged: _onPosition,
        initialCenter: points.first,
        initialZoom: 15,
        initialCameraFit: points.length < 2
            ? null
            : CameraFit.coordinates(coordinates: points, padding: const EdgeInsets.fromLTRB(56, 96, 56, 40), maxZoom: 16),
        interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
      ),
      children: [
        TileLayer(
          urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          userAgentPackageName: appPackage,
          tileProvider: widget.tileProvider,
        ),
        MarkerLayer(
          markers: [
            ..._markers(context),
            if (widget.me != null) Marker(point: widget.me!, width: 34, height: 34, child: const _Me()),
          ],
        ),
        // A licença do OpenStreetMap pede o crédito sempre visível.
        SimpleAttributionLayer.singleLink(
          text: '© OpenStreetMap contributors',
          onTap: () => launchUrl(Uri.https('www.openstreetmap.org', '/copyright')),
        ),
      ],
    );
  }
}

/// Posição do motorista: seta branca em um disco com halo, diferente das paradas.
class _Me extends StatelessWidget {
  const _Me();

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Sua posição',
    child: DecoratedBox(
      decoration: BoxDecoration(color: context.scheme.primary.withValues(alpha: 0.25), shape: BoxShape.circle),
      child: Padding(
        padding: const EdgeInsets.all(4),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: context.scheme.primary,
            shape: BoxShape.circle,
            border: Border.all(color: Colors.white, width: 2.5),
          ),
          child: const Icon(Icons.navigation_rounded, size: 14, color: Colors.white),
        ),
      ),
    ),
  );
}

/// Marcador de uma parada (ou de várias próximas): foto da etiqueta, nome e OS sobre o ponto.
class StopMarker extends StatelessWidget {
  const StopMarker({super.key, required this.controller, required this.stops, required this.detail, required this.onTap});
  final MotoristaController controller;
  final List<RouteStop> stops;
  final MarkerDetail detail;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final equipments = [for (final s in stops) ...s.group.stops];
    final lead = equipments.first;
    final count = equipments.length;
    final progress = stopProgress(equipments);
    final (fill: color, :ink) = stopStatusColors(context, progress);
    final number = stops.length == 1 ? '${stops.first.number}' : '${stops.first.number}+';
    final File? photo = equipments.map(controller.labelFile).nonNulls.firstOrNull;
    return Semantics(
      button: true,
      label:
          'Parada $number, ${progress.label}, ${lead.equipment.label}, ${lead.orderLabel}${count > 1 ? ', $count equipamentos' : ''}',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Column(
          mainAxisAlignment: detail == MarkerDetail.dot ? MainAxisAlignment.center : MainAxisAlignment.end,
          children: [
            if (detail != MarkerDetail.dot) ...[
              _Photo(photo: photo, color: color, count: count),
              if (detail == MarkerDetail.full) ...[
                const SizedBox(height: 2),
                _Caption(
                  title: lead.equipment.type.isEmpty ? 'Equipamento' : lead.equipment.type,
                  subtitle: lead.orderLabel,
                ),
              ],
              const SizedBox(height: 2),
            ],
            Badge(
              isLabelVisible: detail == MarkerDetail.dot && count > 1,
              label: Text('$count'),
              child: Container(
                width: _dotSize,
                height: _dotSize,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: color, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2)),
                child: stopStatusMark(progress, number, ink, size: 16, fontSize: 12),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Photo extends StatelessWidget {
  const _Photo({required this.photo, required this.color, required this.count});
  final File? photo;
  final Color color;
  final int count;

  @override
  Widget build(BuildContext context) {
    final placeholder = Icon(Icons.devices_other_rounded, color: color, size: 22);
    return Badge(
      isLabelVisible: count > 1,
      label: Text('$count'),
      child: Container(
        width: 46,
        height: 46,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(color: context.scheme.surface, borderRadius: BorderRadius.circular(10)),
        foregroundDecoration: BoxDecoration(borderRadius: BorderRadius.circular(10), border: Border.all(color: color, width: 2)),
        child: photo == null
            ? placeholder
            // Miniatura decodificada no tamanho em que aparece.
            : Image.file(photo!, fit: BoxFit.cover, cacheWidth: 140, errorBuilder: (_, _, _) => placeholder),
      ),
    );
  }
}

class _Caption extends StatelessWidget {
  const _Caption({required this.title, required this.subtitle});
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: context.scheme.surface,
      borderRadius: BorderRadius.circular(6),
      border: Border.all(color: context.scheme.outlineVariant),
    ),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      // O marcador tem tamanho fixo no mapa: o texto não cresce com a fonte do sistema.
      child: MediaQuery.withNoTextScaling(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
            Text(subtitle, maxLines: 1, style: TextStyle(fontSize: 10, color: context.uw.muted)),
          ],
        ),
      ),
    ),
  );
}

/// Parada tocada no mapa: os mesmos cartões da jornada, com as ações de cada equipamento.
Future<void> showStopSheet(BuildContext context, MotoristaController controller, List<RouteStop> stops) => showUwSheet<void>(
  context,
  builder: (_) => ListenableBuilder(
    listenable: controller,
    builder: (context, _) {
      final journey = controller.journey;
      final keys = {for (final s in stops) s.group.key};
      final current = journey == null ? const <RouteStop>[] : routeStops(journey).where((s) => keys.contains(s.group.key)).toList();
      return UwSheetBody(
        title: current.length == 1 ? 'Parada ${current.first.number}' : '${current.length} paradas próximas',
        children: [
          if (current.isEmpty) const Text('Esta parada não está mais na jornada.'),
          for (final stop in current)
            Padding(
              padding: const EdgeInsets.only(bottom: UwSpace.md),
              child: StopGroupCard(controller: controller, journey: journey!, group: stop.group),
            ),
        ],
      );
    },
  ),
);
