import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/journey_route.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_map.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Posição atual e paradas no mapa. Não calcula rotas: a navegação continua no Google Maps.
class MapTab extends StatefulWidget {
  const MapTab({super.key, required this.controller, this.tileProvider});
  final MotoristaController controller;
  final TileProvider? tileProvider;

  @override
  State<MapTab> createState() => _MapTabState();
}

class _MapTabState extends State<MapTab> {
  final MapController _map = MapController();
  LocationFix? _me;
  bool _locating = true;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    _locate();
  }

  @override
  void dispose() {
    _map.dispose();
    super.dispose();
  }

  Future<void> _locate({bool center = false}) async {
    setState(() => _locating = true);
    final fix = await widget.controller.location.current();
    if (!mounted) return;
    setState(() {
      _me = fix;
      _locating = false;
    });
    if (center && fix != null && _ready) _map.move(LatLng(fix.latitude, fix.longitude), 15);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, _) {
      final journey = widget.controller.journey;
      final stops = journey == null ? const <RouteStop>[] : routeStops(journey);
      final me = _me;
      final mine = me == null ? null : LatLng(me.latitude, me.longitude);
      final onMap = mine != null || stops.any((s) => s.position != null);
      final inset = MediaQuery.paddingOf(context).bottom;
      final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
      return Column(
        children: [
          Expanded(
            flex: 3,
            child: !onMap
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(UwSpace.xl),
                      child: Text(
                        _locating ? 'Obtendo sua localização...' : 'Sem localização e sem paradas com posição no mapa.',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: context.uw.muted),
                      ),
                    ),
                  )
                : Stack(
                    children: [
                      StopMap(
                        controller: widget.controller,
                        stops: stops,
                        map: _map,
                        me: mine,
                        tileProvider: widget.tileProvider,
                        onReady: () => _ready = true,
                      ),
                      Positioned(
                        right: UwSpace.md,
                        top: UwSpace.md,
                        child: IconButton.filled(
                          tooltip: 'Minha posição',
                          onPressed: _locating ? null : () => _locate(center: true),
                          icon: const Icon(Icons.my_location_rounded),
                        ),
                      ),
                    ],
                  ),
          ),
          Expanded(
            flex: 2,
            child: ListView(
              key: const PageStorageKey('mapa'),
              padding: EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.md, UwSpace.lg, UwSpace.lg + inset),
              children: [
                if (!widget.controller.online)
                  const Padding(
                    padding: EdgeInsets.only(bottom: UwSpace.sm),
                    child: InfoBanner(icon: Icons.cloud_off_rounded, text: 'Sem internet: partes do mapa podem não carregar.'),
                  ),
                if (stops.isEmpty) Text('Nenhuma parada na jornada atual.', style: muted),
                for (final s in stops)
                  Padding(
                    padding: const EdgeInsets.only(bottom: UwSpace.sm),
                    child: Card(
                      clipBehavior: Clip.antiAlias,
                      child: ListTile(
                        leading: _Pin(stop: s),
                        title: Text(
                          s.group.address.isEmpty ? 'Endereço não informado' : s.group.address,
                          style: context.text.titleSmall,
                        ),
                        subtitle: Padding(
                          padding: const EdgeInsets.only(top: UwSpace.xs),
                          child: Wrap(
                            spacing: UwSpace.sm,
                            runSpacing: UwSpace.xs,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              if (s.group.hasPickup) const OperationTag(pickup: true),
                              if (s.group.hasDelivery) const OperationTag(pickup: false),
                              Text(
                                [
                                  plural(s.group.stops.length, 'equipamento', 'equipamentos'),
                                  if (s.position == null) 'sem posição no mapa',
                                ].join(' · '),
                                style: muted,
                              ),
                            ],
                          ),
                        ),
                        onTap: s.position == null || !_ready ? null : () => _map.move(LatLng(s.position!.$1, s.position!.$2), 16),
                        trailing: IconButton(
                          tooltip: 'Navegar',
                          icon: const Icon(Icons.navigation_rounded),
                          onPressed: s.destination == null
                              ? null
                              : () => openMaps(context, s.group.address, latitude: s.position?.$1, longitude: s.position?.$2),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      );
    },
  );
}

/// Número da parada na lista, com a mesma cor do marcador.
class _Pin extends StatelessWidget {
  const _Pin({required this.stop});
  final RouteStop stop;

  @override
  Widget build(BuildContext context) {
    final progress = stopProgress(stop.group.stops);
    final colors = stopStatusColors(context, progress);
    return Semantics(
      label: 'Parada ${stop.number}, ${progress.label}',
      excludeSemantics: true,
      child: CircleAvatar(
        radius: 16,
        backgroundColor: colors.fill,
        child: stopStatusMark(progress, '${stop.number}', colors.ink),
      ),
    );
  }
}
