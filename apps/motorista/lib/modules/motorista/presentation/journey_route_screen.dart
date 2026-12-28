import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey_route.dart';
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
    if (!ok) messenger.showSnackBar(const SnackBar(content: Text('Não foi possível abrir o Google Maps.')));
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
    final color = stop.pending ? stopColor(context, group.stops) : context.uw.muted;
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
                : const Icon(Icons.check_rounded, size: 18, color: Colors.white),
          ),
          title: Text(group.address.isEmpty ? 'Endereço não informado' : group.address, style: context.text.titleSmall),
          subtitle: Padding(
            padding: const EdgeInsets.only(top: UwSpace.xs),
            child: Wrap(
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
