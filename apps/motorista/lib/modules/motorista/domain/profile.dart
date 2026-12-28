import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/shared/utils/json.dart';

/// Números e dados do perfil. O que o servidor não informa fica `null`: nada é estimado.
class ProfileSummary {
  const ProfileSummary({
    this.deliveries,
    this.pickups,
    this.activeSince,
    this.functionName = '',
    this.photoPath = '',
    this.vehicle = const VehicleInfo(),
    this.vehiclePhotoPath = '',
  });

  factory ProfileSummary.fromJson(Json json) {
    final vehicle = asJson(json['vehicle']);
    return ProfileSummary(
      deliveries: toDouble(json['deliveries'])?.round(),
      pickups: toDouble(json['pickups'])?.round(),
      activeSince: parseDate(json['active_since']),
      functionName: str(json['function_name']),
      photoPath: str(json['photo_path']),
      vehicle: VehicleInfo.fromJson(vehicle),
      vehiclePhotoPath: str(vehicle['photo_path']),
    );
  }

  final int? deliveries;
  final int? pickups;
  final DateTime? activeSince;
  final String functionName;
  final String photoPath;
  /// Veículo da jornada aberta ou, sem jornada, o veículo próprio do motorista.
  final VehicleInfo vehicle;
  final String vehiclePhotoPath;

  String get vehicleName => vehicle.name;
  String get vehiclePlate => vehicle.plate;
}

/// Há quanto tempo atua como motorista: "8 meses", "2 anos"; "—" sem informação.
String activityLabel(DateTime? since, DateTime now) {
  if (since == null || since.isAfter(now)) return '—';
  final days = now.difference(since).inDays;
  if (days == 0) return 'Hoje';
  if (days < 30) return days == 1 ? '1 dia' : '$days dias';
  if (days < 365) {
    final months = days ~/ 30 > 11 ? 11 : days ~/ 30;
    return months == 1 ? '1 mês' : '$months meses';
  }
  final years = days ~/ 365;
  return years == 1 ? '1 ano' : '$years anos';
}
