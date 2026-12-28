import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey_route.dart';
import 'package:motorista_union/modules/motorista/domain/job_media.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_media.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_map.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';

Future<void> openJourneyRoute(BuildContext context, MotoristaController controller, {TileProvider? tileProvider}) =>
    Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => JourneyRoutePage(controller: controller, tileProvider: tileProvider)),
    );

/// Rota da jornada: todas as paradas pendentes na ordem definida pelo CRM, no mapa e em lista.
/// Não reordena nem otimiza; a navegação é feita no Google Maps, em trechos quando necessário.
class JourneyRoutePage extends StatefulWidget {
  const JourneyRoutePage({super.key, required this.controller, this.tileProvider});
  final MotoristaController controller;
  final TileProvider? tileProvider;

  @override
  State<JourneyRoutePage> createState() => _JourneyRoutePageState();
}

class _JourneyRoutePageState extends State<JourneyRoutePage> {
  final MapController _map = MapController();
  LocationFix? _me;

  @override
  void initState() {
    super.initState();
    widget.controller.location.current().then((fix) {
      if (mounted) setState(() => _me = fix);
    });
  }

  @override
  void dispose() {
    _map.dispose();
    super.dispose();
  }

  Future<void> _navigate(List<RouteStop> stops) async {
    final messenger = ScaffoldMessenger.of(context);
    final ok = await launchUrl(routeUri([for (final s in stops) s.destination!]), mode: LaunchMode.externalApplication);
    if (!ok) showFeedback(messenger, 'Não foi possível abrir o Google Maps.', FeedbackTone.error);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Rota da jornada')),
    body: SafeArea(
      top: false,
      child: ListenableBuilder(
        listenable: widget.controller,
        builder: (context, _) {
          final journey = widget.controller.journey;
          final all = journey == null ? const <RouteStop>[] : routeStops(journey);
          final pending = [for (final s in all) if (s.pending) s];
          final done = [for (final s in all) if (!s.pending) s];
          final routable = [for (final s in pending) if (s.destination != null) s];
          final segments = routeSegments(routable);
          final me = _me == null ? null : LatLng(_me!.latitude, _me!.longitude);
          final onMap = pending.any((s) => s.position != null);
          return Column(
            children: [
              if (onMap)
                Expanded(
                  flex: 3,
                  child: StopMap(
                    controller: widget.controller,
                    stops: pending,
                    map: _map,
                    me: me,
                    tileProvider: widget.tileProvider,
                  ),
                ),
              Expanded(
                flex: 4,
                child: ListView(
                  padding: const EdgeInsets.all(UwSpace.lg),
                  children: [
                    if (pending.isEmpty) const Text('Não há paradas pendentes nesta jornada.'),
                    if (segments.length > 1)
                      Padding(
                        padding: const EdgeInsets.only(bottom: UwSpace.sm),
                        child: Text(
                          'O Google Maps recebe até $mapsStopsPerSegment paradas por vez: a rota foi dividida em ${segments.length} trechos.',
                          style: context.text.bodySmall?.copyWith(color: context.uw.muted),
                        ),
                      ),
                    for (final (i, segment) in segments.indexed)
                      Padding(
                        padding: const EdgeInsets.only(bottom: UwSpace.sm),
                        child: ActionButton(
                          style: i == 0 ? ActionStyle.filled : ActionStyle.outlined,
                          label: segments.length == 1
                              ? 'Navegar (${plural(segment.length, 'parada', 'paradas')})'
                              : segment.length == 1
                              ? 'Trecho ${i + 1}: parada ${segment.first.number}'
                              : 'Trecho ${i + 1}: paradas ${segment.first.number} a ${segment.last.number}',
                          icon: Icons.navigation_rounded,
                          onPressed: () => _navigate(segment),
                        ),
                      ),
                    if (routable.length > 1)
                      Padding(
                        padding: const EdgeInsets.only(bottom: UwSpace.sm),
                        child: ActionButton(
                          style: ActionStyle.text,
                          label: 'Navegar só até a próxima parada',
                          icon: Icons.near_me_outlined,
                          onPressed: () => _navigate([routable.first]),
                        ),
                      ),
                    for (final stop in pending) _RouteRow(controller: widget.controller, stop: stop),
                    if (done.isNotEmpty) ...[
                      const SizedBox(height: UwSpace.md),
                      Text('Concluídas', style: context.text.titleSmall),
                      const SizedBox(height: UwSpace.sm),
                      for (final stop in done) _RouteRow(controller: widget.controller, stop: stop),
                    ],
                  ],
                ),
              ),
            ],
          );
        },
      ),
    ),
  );
}

/// Uma parada da rota: número na sequência, endereço, o que há nela e o Google Maps dela.
class _RouteRow extends StatelessWidget {
  const _RouteRow({required this.controller, required this.stop});
  final MotoristaController controller;
  final RouteStop stop;

  @override
  Widget build(BuildContext context) {
    final group = stop.group;
    final cancelled = group.stops.every((s) => s.isCancelled);
    final color = stop.pending ? stopColor(context, group.stops) : cancelled ? context.uw.muted : context.uw.deliveryFill;
    final position = stop.position;
    return Padding(
      padding: const EdgeInsets.only(bottom: UwSpace.sm),
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: ListTile(
          leading: CircleAvatar(
            radius: 15,
            backgroundColor: color,
            child: stop.pending
                ? Text('${stop.number}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800))
                : Icon(cancelled ? Icons.close_rounded : Icons.check_rounded, size: 18, color: Colors.white),
          ),
          title: Text(group.address.isEmpty ? 'Endereço não informado' : group.address, style: context.text.titleSmall),
          subtitle: Padding(
            padding: const EdgeInsets.only(top: UwSpace.xs),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
              spacing: UwSpace.sm,
              runSpacing: UwSpace.xs,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                if (group.hasPickup) const OperationTag(pickup: true),
                if (group.hasDelivery) const OperationTag(pickup: false),
                Text(
                  [
                    plural(group.stops.length, 'equipamento', 'equipamentos'),
                    if (stop.destination == null) 'sem endereço: fora da navegação',
                  ].join(' · '),
                  style: context.text.bodySmall?.copyWith(color: context.uw.muted),
                ),
              ],
                ),
                for (final delivery in group.stops.where((s) => !s.isPickup && s.status == 'delivered'))
                  DeliveryEvidencePreview(key: ValueKey('${delivery.id}:${delivery.pendingSync}'), controller: controller, stop: delivery),
              ],
            ),
          ),
          onTap: () => showStopSheet(context, controller, [stop]),
          trailing: IconButton(
            tooltip: 'Google Maps',
            icon: const Icon(Icons.navigation_outlined),
            onPressed: stop.destination == null
                ? null
                : () => openMaps(context, group.address, latitude: position?.$1, longitude: position?.$2),
          ),
        ),
      ),
    );
  }
}


/// Mostra somente a evidência de entrega; nunca usa a foto da etiqueta como substituta.
class DeliveryEvidencePreview extends StatefulWidget {
  const DeliveryEvidencePreview({super.key, required this.controller, required this.stop});
  final MotoristaController controller;
  final Stop stop;

  @override
  State<DeliveryEvidencePreview> createState() => _DeliveryEvidencePreviewState();
}

class _DeliveryEvidencePreviewState extends State<DeliveryEvidencePreview> {
  late Future<List<JobMedia>> _media = widget.controller.stopMedia(widget.stop);

  @override
  Widget build(BuildContext context) => FutureBuilder<List<JobMedia>>(
    future: _media,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done) return const SizedBox.shrink();
      final media = (snapshot.data ?? const <JobMedia>[])
          .where((m) => m.group == MediaGroup.delivery || m.group == MediaGroup.returned)
          .toList();
      if (media.isEmpty) {
        return snapshot.hasError
          ? TextButton(onPressed: () => setState(() => _media = widget.controller.stopMedia(widget.stop)), child: const Text('Tentar carregar evidência'))
          : const SizedBox.shrink();
      }
      final index = media.indexWhere((m) => !m.isVideo);
      final initial = index < 0 ? 0 : index;
      return Padding(
        padding: const EdgeInsets.only(top: UwSpace.sm),
        child: Row(children: [
          SizedBox(width: 64, height: 64, child: JobMediaThumb(
            key: ValueKey(media[initial].key),
            controller: widget.controller,
            media: media[initial],
            onTap: () => openMediaViewer(context, [
              for (final m in media)
                if (m.isVideo) MediaItem.video(title: m.group.title, url: () => widget.controller.mediaUrl(m))
                else MediaItem.remoteImage(title: m.group.title, url: () => widget.controller.mediaUrl(m), quarterTurns: m.rotation ~/ 90),
            ], initial: initial),
          )),
          const SizedBox(width: UwSpace.sm),
          Flexible(child: Text('Evidência · ${widget.stop.orderLabel}', style: context.text.bodySmall)),
        ]),
      );
    },
  );
}
