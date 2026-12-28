import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';
import 'package:url_launcher/url_launcher.dart';

/// Posição atual e paradas no mapa. Não calcula rotas: a navegação continua no Google Maps.
class MapTab extends StatefulWidget {
  const MapTab({super.key, required this.controller, this.tileProvider});
  final MotoristaController controller;
  final TileProvider? tileProvider;

  @override
  State<MapTab> createState() => _MapTabState();
}

class _Marked {
  const _Marked(this.number, this.group, this.point);
  final int number;
  final StopGroup group;
  final LatLng? point;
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

  List<_Marked> _stops() {
    final journey = widget.controller.journey;
    if (journey == null) return const [];
    return [
      for (final (i, group) in groupStops(journey.stops).indexed)
        _Marked(
          i + 1,
          group,
          group.stops
              .where((s) => s.latitude != null && s.longitude != null)
              .map((s) => LatLng(s.latitude!, s.longitude!))
              .firstOrNull,
        ),
    ];
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, _) {
      final stops = _stops();
      final me = _me;
      final mine = me == null ? null : LatLng(me.latitude, me.longitude);
      final points = [?mine, for (final s in stops) ?s.point];
      final inset = MediaQuery.paddingOf(context).bottom;
      final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
      return Column(
        children: [
          Expanded(
            flex: 3,
            child: points.isEmpty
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
                      FlutterMap(
                        mapController: _map,
                        options: MapOptions(
                          onMapReady: () => _ready = true,
                          initialCenter: points.first,
                          initialZoom: 15,
                          initialCameraFit: points.length < 2
                              ? null
                              : CameraFit.coordinates(coordinates: points, padding: const EdgeInsets.all(48), maxZoom: 16),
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
                              for (final s in stops)
                                if (s.point != null) Marker(point: s.point!, width: 32, height: 32, child: _Pin(marked: s)),
                              if (mine != null)
                                Marker(
                                  point: mine,
                                  width: 24,
                                  height: 24,
                                  child: Semantics(
                                    label: 'Sua posição',
                                    child: DecoratedBox(
                                      decoration: BoxDecoration(
                                        color: context.scheme.primary,
                                        shape: BoxShape.circle,
                                        border: Border.all(color: Colors.white, width: 3),
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          // A licença do OpenStreetMap pede o crédito sempre visível.
                          SimpleAttributionLayer.singleLink(
                            text: '© OpenStreetMap contributors',
                            onTap: () => launchUrl(Uri.https('www.openstreetmap.org', '/copyright')),
                          ),
                        ],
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
                        leading: _Pin(marked: s),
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
                                  if (s.point == null) 'sem posição no mapa',
                                ].join(' · '),
                                style: muted,
                              ),
                            ],
                          ),
                        ),
                        onTap: s.point == null || !_ready ? null : () => _map.move(s.point!, 16),
                        trailing: IconButton(
                          tooltip: 'Navegar',
                          icon: const Icon(Icons.navigation_rounded),
                          onPressed: s.group.address.isEmpty && s.point == null
                              ? null
                              : () => openMaps(context, s.group.address, latitude: s.point?.latitude, longitude: s.point?.longitude),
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

class _Pin extends StatelessWidget {
  const _Pin({required this.marked});
  final _Marked marked;

  @override
  Widget build(BuildContext context) {
    final done = marked.group.stops.every((s) => s.closed || s.driverDone);
    final pickupOnly = marked.group.stops.every((s) => s.isPickup);
    final deliveryOnly = marked.group.stops.every((s) => !s.isPickup);
    // Parada mista usa a cor neutra: verde só para entrega ou concluída.
    final color = done
        ? context.uw.success
        : pickupOnly
        ? context.uw.pickup
        : deliveryOnly
        ? context.uw.delivery
        : context.scheme.primary;
    return CircleAvatar(
      radius: 16,
      backgroundColor: color,
      child: done
          ? Icon(Icons.check_rounded, size: 18, color: context.scheme.onPrimary)
          : Text('${marked.number}', style: TextStyle(fontWeight: FontWeight.w800, color: context.scheme.onPrimary)),
    );
  }
}
