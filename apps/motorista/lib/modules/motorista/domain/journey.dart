import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/domain/delivery_payment.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';

/// Jornada (turno) do motorista com suas paradas, na ordem definida pelo CRM.
class Journey {
  const Journey({
    required this.id,
    required this.organizationId,
    required this.startPending,
    required this.stops,
    this.startedAt,
    this.plannedStartAt,
    this.vehicleName = '',
    this.vehiclePlate = '',
    this.trackerId = '',
    this.trackerProvider = '',
    this.trackerLastSeen,
    this.trackerLastRecorded,
    this.trackerSharing = false,
    this.originAddress = '',
    this.serverTime,
    this.vehicle = const VehicleInfo(),
    this.initialOdometerKm,
    this.paymentMethods = const [],
  });

  /// Monta a jornada a partir do `driver_app_snapshot_v2`.
  factory Journey.fromSnapshot(String organizationId, Json snapshot) {
    final shift = asJson(snapshot['shift']);
    final vehicle = asJson(snapshot['vehicle']);
    final tracker = asJson(snapshot['tracker']);
    final plan = asJson(snapshot['plan']);
    final stops = orderStops(rows(snapshot['jobs']).map(Stop.fromJson).toList(), plan);
    return Journey(
      id: str(shift['id']),
      organizationId: organizationId,
      startPending: shift['start_pending'] != false,
      startedAt: parseDate(shift['started_at']),
      plannedStartAt: parseDate(shift['planned_start_at']),
      vehicleName: str(vehicle['name']),
      vehiclePlate: str(vehicle['plate']),
      trackerId: str(tracker['id']),
      trackerProvider: str(tracker['provider']),
      trackerLastSeen: parseDate(tracker['last_seen_at']),
      trackerLastRecorded: parseDate(tracker['last_recorded_at']),
      trackerSharing: tracker['is_sharing'] == true,
      originAddress: str(plan['origin_address']),
      stops: stops,
      serverTime: parseDate(snapshot['server_time']),
      vehicle: VehicleInfo.fromJson(vehicle),
      initialOdometerKm: toDouble(shift['initial_odometer_km']),
      paymentMethods: rows(snapshot['payment_methods']).map(PaymentMethod.fromJson).toList(),
    );
  }

  final String id;
  final String organizationId;
  final bool startPending;
  final DateTime? startedAt;
  final DateTime? plannedStartAt;
  final String vehicleName;
  final String vehiclePlate;
  final String trackerId;
  final String trackerProvider;
  final DateTime? trackerLastSeen;
  final DateTime? trackerLastRecorded;
  final bool trackerSharing;
  final String originAddress;
  final List<Stop> stops;
  final DateTime? serverTime;
  final VehicleInfo vehicle;
  final double? initialOdometerKm;
  final List<PaymentMethod> paymentMethods;

  bool get started => !startPending;
  bool get usesTraccarClient => trackerProvider == 'traccar_client';
  List<Stop> get activeStops => stops.where((s) => !s.isCancelled).toList();
  int get equipmentCount => activeStops.length;
  ({int done, int total}) get progress => progressOf(stops);

  Journey copyWith({List<Stop>? stops}) => Journey(
    id: id,
    organizationId: organizationId,
    startPending: startPending,
    stops: stops ?? this.stops,
    startedAt: startedAt,
    plannedStartAt: plannedStartAt,
    vehicleName: vehicleName,
    vehiclePlate: vehiclePlate,
    trackerId: trackerId,
    trackerProvider: trackerProvider,
    trackerLastSeen: trackerLastSeen,
    trackerLastRecorded: trackerLastRecorded,
    trackerSharing: trackerSharing,
    originAddress: originAddress,
    serverTime: serverTime,
    vehicle: vehicle,
    initialOdometerKm: initialOdometerKm,
    paymentMethods: paymentMethods,
  );
}

/// Ordena na sequência da rota do CRM; sem rota, pela janela de horário.
List<Stop> orderStops(List<Stop> stops, Json plan) {
  final rank = <String, int>{};
  final points = <String, (double, double)>{};
  for (final (index, stop) in rows(plan['stops']).indexed) {
    rank.putIfAbsent(str(stop['id']), () => index);
    final lat = toDouble(stop['latitude']);
    final lon = toDouble(stop['longitude']);
    if (lat != null && lon != null && lat.abs() <= 90 && lon.abs() <= 180) points[str(stop['id'])] = (lat, lon);
  }
  final result = [for (final s in stops) points[s.id] == null ? s : s.copyWith(latitude: points[s.id]!.$1, longitude: points[s.id]!.$2)];
  result.sort((a, b) {
    final byRoute = (rank[a.id] ?? 1 << 30).compareTo(rank[b.id] ?? 1 << 30);
    if (byRoute != 0) return byRoute;
    final aStart = a.windowStart?.millisecondsSinceEpoch ?? 1 << 62;
    final bStart = b.windowStart?.millisecondsSinceEpoch ?? 1 << 62;
    final byTime = aStart.compareTo(bStart);
    return byTime != 0 ? byTime : a.id.compareTo(b.id);
  });
  return result;
}

/// Paradas no mesmo endereço, agrupadas para uma única visita.
class StopGroup {
  const StopGroup({required this.key, required this.address, required this.stops});
  final String key;
  final String address;
  final List<Stop> stops;

  int get equipmentCount => stops.where((s) => !s.isCancelled).length;
  bool get hasPickup => stops.any((s) => s.isPickup && !s.isCancelled);
  bool get hasDelivery => stops.any((s) => !s.isPickup && !s.isCancelled);
  bool get allClosed => stops.every((s) => s.closed || s.driverDone);

  /// Primeira operação ainda por fazer, para o rótulo do cartão.
  Stop get lead => stops.firstWhere((s) => !s.closed && !s.driverDone, orElse: () => stops.first);
}

/// Situação de um endereço (ou de vários próximos), para o indicador do mapa e das listas.
enum StopProgress {
  pending('pendente'),
  inProgress('em andamento'),
  partial('parcialmente concluída'),
  done('concluída'),
  cancelled('cancelada');

  const StopProgress(this.label);
  final String label;
}

/// Só é "concluída" quando todas as operações não canceladas estiverem cumpridas pelo motorista.
StopProgress stopProgress(Iterable<Stop> stops) {
  final active = stops.where((s) => !s.isCancelled).toList();
  if (active.isEmpty) return StopProgress.cancelled;
  final done = active.where((s) => s.driverDone || s.closed).length;
  if (done == active.length) return StopProgress.done;
  if (done > 0) return StopProgress.partial;
  final moving = active.any((s) => s.displacementAt != null || s.status == 'arrived');
  return moving ? StopProgress.inProgress : StopProgress.pending;
}

const _accents = {
  'á': 'a', 'à': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e',
  'í': 'i', 'ì': 'i', 'î': 'i', 'ï': 'i', 'ó': 'o', 'ò': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o',
  'ú': 'u', 'ù': 'u', 'û': 'u', 'ü': 'u', 'ç': 'c',
};

/// Chave de comparação de endereços: sem acento, caixa, pontuação nem espaços repetidos.
String normalizeAddress(String address) {
  final lower = address.toLowerCase();
  final buffer = StringBuffer();
  for (final rune in lower.runes) {
    final char = String.fromCharCode(rune);
    buffer.write(_accents[char] ?? char);
  }
  return buffer
      .toString()
      .replaceAll(RegExp(r'[^a-z0-9]+'), ' ')
      .replaceAll(RegExp(r'\b(rua|r|avenida|av|travessa|tv|alameda|al|estrada|est|rodovia|rod)\b'), '')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
}

/// Agrupa as paradas por endereço mantendo a ordem da rota: o grupo ocupa a posição da
/// sua primeira parada. Operações canceladas ficam fora.
List<StopGroup> groupStops(List<Stop> orderedStops) {
  final order = <String>[];
  final byKey = <String, List<Stop>>{};
  final addresses = <String, String>{};
  for (final stop in orderedStops.where((s) => !s.isCancelled)) {
    final normalized = normalizeAddress(stop.address);
    final key = normalized.isEmpty ? 'sem-endereco:${stop.id}' : normalized;
    if (!byKey.containsKey(key)) {
      order.add(key);
      addresses[key] = stop.address;
    }
    byKey.putIfAbsent(key, () => []).add(stop);
  }
  return [for (final key in order) StopGroup(key: key, address: addresses[key]!, stops: byKey[key]!)];
}

/// Resumo exibido na lista de jornadas.
String journeyStatusLabel(Journey journey) {
  if (journey.startPending) return 'Aguardando início';
  final p = journey.progress;
  if (p.total > 0 && p.done == p.total) return 'Operações concluídas';
  return 'Em andamento';
}

/// Estado do próximo passo do grupo, para destacar o cartão.
StopStep groupStep(StopGroup group, {required bool journeyStarted}) =>
    stepFor(group.lead, journeyStarted: journeyStarted);
