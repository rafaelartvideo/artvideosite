import 'dart:math';

import 'package:motorista_union/modules/motorista/domain/journey.dart';

/// Paradas que cabem em uma abertura do Google Maps: três paradas intermediárias e o destino é o
/// limite que vale em qualquer aparelho (inclusive no navegador). Acima disso, a rota é dividida
/// em trechos, para nenhum destino ser cortado sem aviso.
const mapsStopsPerSegment = 4;

/// Parada da jornada com a posição dela na sequência definida pelo CRM.
class RouteStop {
  const RouteStop(this.number, this.group);
  final int number;
  final StopGroup group;

  /// Ainda há equipamento deste endereço para coletar ou entregar.
  bool get pending => !group.allClosed;

  (double, double)? get position => group.stops
      .where((s) => s.latitude != null && s.longitude != null)
      .map((s) => (s.latitude!, s.longitude!))
      .firstOrNull;

  /// Destino para o Google Maps: coordenadas da rota ou o endereço; `null` quando não há nenhum.
  String? get destination {
    final at = position;
    if (at != null) return '${at.$1},${at.$2}';
    return group.address.trim().isEmpty ? null : group.address.trim();
  }
}

/// Todas as paradas, na ordem da rota (sem reordenar nem otimizar).
List<RouteStop> routeStops(Journey journey) => [
  for (final (i, group) in groupStops(journey.stops).indexed) RouteStop(i + 1, group),
];

/// Divide a lista em trechos consecutivos de no máximo [size] itens.
List<List<T>> routeSegments<T>(List<T> items, {int size = mapsStopsPerSegment}) => [
  for (var i = 0; i < items.length; i += size) items.sublist(i, min(i + size, items.length)),
];

/// Rota no Google Maps a partir da posição atual, passando pelos destinos na ordem dada.
/// [destinations] não pode passar de [mapsStopsPerSegment].
Uri routeUri(List<String> destinations) {
  assert(destinations.isNotEmpty && destinations.length <= mapsStopsPerSegment);
  return Uri.https('www.google.com', '/maps/dir/', {
    'api': '1',
    'destination': destinations.last,
    if (destinations.length > 1) 'waypoints': destinations.sublist(0, destinations.length - 1).join('|'),
    'travelmode': 'driving',
  });
}

/// Agrupa pontos que ficariam sobrepostos no zoom atual (projeção Web Mercator, em pixels).
/// Devolve os índices de cada agrupamento, na ordem de entrada.
List<List<int>> clusterPoints(List<(double, double)> points, double zoom, double minDistance) {
  final scale = 256 * pow(2, zoom).toDouble();
  (double, double) project((double, double) p) {
    final lat = p.$1.clamp(-85.0511, 85.0511) * pi / 180;
    return ((p.$2 + 180) / 360 * scale, (1 - log(tan(lat) + 1 / cos(lat)) / pi) / 2 * scale);
  }

  final clusters = <List<int>>[];
  final anchors = <(double, double)>[];
  for (final (i, point) in points.indexed) {
    final at = project(point);
    var found = false;
    for (var c = 0; c < clusters.length && !found; c++) {
      final dx = anchors[c].$1 - at.$1;
      final dy = anchors[c].$2 - at.$2;
      if (dx * dx + dy * dy < minDistance * minDistance) {
        clusters[c].add(i);
        found = true;
      }
    }
    if (!found) {
      clusters.add([i]);
      anchors.add(at);
    }
  }
  return clusters;
}
