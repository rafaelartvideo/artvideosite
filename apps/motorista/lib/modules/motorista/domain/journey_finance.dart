import 'package:motorista_union/shared/utils/json.dart';

/// Texto de um dado que a empresa ainda não cadastrou. Nada é estimado no lugar dele.
const notConfigured = 'Não configurado';

/// Categorias de despesa aceitas pelo servidor.
const expenseCategories = {
  'fuel': 'Combustível',
  'toll': 'Pedágio',
  'parking': 'Estacionamento',
  'maintenance': 'Manutenção',
  'other': 'Outras',
};

/// Soma das despesas registradas pelo motorista (enviadas e na fila).
class ExpenseTotals {
  const ExpenseTotals({this.total = 0, this.fuel = 0, this.liters = 0, this.count = 0});

  factory ExpenseTotals.of(Iterable<Json> expenses) {
    var total = 0.0, fuel = 0.0, liters = 0.0, count = 0;
    for (final e in expenses) {
      final amount = toDouble(e['amount']) ?? 0;
      total += amount;
      count++;
      if (str(e['category']) == 'fuel') {
        fuel += amount;
        liters += toDouble(e['liters']) ?? 0;
      }
    }
    return ExpenseTotals(total: total, fuel: fuel, liters: liters, count: count);
  }

  final double total;
  final double fuel;
  final double liters;
  final int count;
  double get other => total - fuel;
}

/// Veículo da jornada, como cadastrado no CRM.
class VehicleInfo {
  const VehicleInfo({
    this.name = '',
    this.plate = '',
    this.brand = '',
    this.model = '',
    this.fuelType = '',
    this.urbanKml,
    this.gnvUrbanKmm3,
    this.tankLiters,
  });

  factory VehicleInfo.fromJson(Json json) => VehicleInfo(
    name: str(json['name']),
    plate: str(json['plate']),
    brand: str(json['brand']),
    model: str(json['model']),
    fuelType: str(json['fuel_type']),
    urbanKml: toDouble(json['urban_kml']),
    gnvUrbanKmm3: toDouble(json['gnv_urban_kmm3']),
    tankLiters: toDouble(json['tank_liters']),
  );

  final String name;
  final String plate;
  final String brand;
  final String model;
  final String fuelType;
  final double? urbanKml;
  final double? gnvUrbanKmm3;
  final double? tankLiters;

  bool get isEmpty => name.isEmpty && plate.isEmpty && brand.isEmpty && model.isEmpty;

  String get fuelLabel => switch (fuelType) {
    'gasoline' => 'Gasolina',
    'ethanol' => 'Etanol',
    'diesel' => 'Diesel',
    'flex' => 'Flex',
    'hybrid' => 'Híbrido',
    'gnv' => 'GNV',
    'electric' => 'Elétrico',
    _ => notConfigured,
  };

  /// Consumo médio urbano cadastrado; o mesmo que o CRM usa na estimativa da jornada.
  String get consumptionLabel {
    final gnv = fuelType == 'gnv';
    final value = gnv ? gnvUrbanKmm3 : urbanKml;
    if (value == null || value <= 0) return notConfigured;
    return '${_number(value)} ${gnv ? 'km/m³' : 'km/L'}';
  }

  static String _number(double v) => (v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(1)).replaceAll('.', ',');
}

/// "38,0 km", ou `null` quando não há medição.
String? kmLabel(Object? value) {
  final km = toDouble(value);
  return km == null || km < 0 ? null : '${km.toStringAsFixed(1).replaceAll('.', ',')} km';
}

/// Distância percorrida de uma jornada encerrada: GPS completo ou hodômetro (mesma regra do CRM).
double? traveledKm(Json shift) {
  final gps = toDouble(shift['gps_distance_km']);
  if (str(shift['gps_quality']) == 'complete' || str(shift['gps_quality']).isEmpty) {
    if (gps != null) return gps;
  }
  final from = toDouble(shift['initial_odometer_km']);
  final to = toDouble(shift['final_odometer_km']);
  return from != null && to != null && to >= from ? to - from : gps;
}
