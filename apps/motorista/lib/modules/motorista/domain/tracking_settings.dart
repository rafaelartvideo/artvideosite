import 'package:motorista_union/shared/utils/json.dart';

/// Parâmetros de GPS definidos pela empresa no CRM (`logistics_tracking_settings_v1`).
/// Valores fora dos limites do banco voltam ao padrão: nunca há coleta agressiva por engano.
class TrackingSettings {
  const TrackingSettings({
    this.movingIntervalSeconds = 10,
    this.stationaryIntervalSeconds = 90,
    this.distanceMeters = 0,
    this.accuracy = 'high',
    this.maxFixAccuracyMeters = 100,
    this.staleAfterSeconds = 180,
  });

  factory TrackingSettings.fromJson(Json json) {
    const d = TrackingSettings();
    int range(String key, int min, int max, int fallback) {
      final value = (json[key] as num?)?.toInt();
      return value == null || value < min || value > max ? fallback : value;
    }

    final accuracy = str(json['accuracy']);
    return TrackingSettings(
      movingIntervalSeconds: range('moving_interval_s', 5, 60, d.movingIntervalSeconds),
      stationaryIntervalSeconds: range('stationary_interval_s', 60, 120, d.stationaryIntervalSeconds),
      distanceMeters: range('distance_m', 0, 500, d.distanceMeters),
      accuracy: const {'highest', 'high', 'medium'}.contains(accuracy) ? accuracy : d.accuracy,
      maxFixAccuracyMeters: range('max_fix_accuracy_m', 20, 200, d.maxFixAccuracyMeters),
      staleAfterSeconds: range('stale_after_s', 120, 900, d.staleAfterSeconds),
    );
  }

  final int movingIntervalSeconds;
  final int stationaryIntervalSeconds;
  final int distanceMeters;
  final String accuracy;
  final int maxFixAccuracyMeters;
  final int staleAfterSeconds;

  Json toJson() => {
    'moving_interval_s': movingIntervalSeconds,
    'stationary_interval_s': stationaryIntervalSeconds,
    'distance_m': distanceMeters,
    'accuracy': accuracy,
    'max_fix_accuracy_m': maxFixAccuracyMeters,
    'stale_after_s': staleAfterSeconds,
  };

  @override
  bool operator ==(Object other) =>
      other is TrackingSettings &&
      other.movingIntervalSeconds == movingIntervalSeconds &&
      other.stationaryIntervalSeconds == stationaryIntervalSeconds &&
      other.distanceMeters == distanceMeters &&
      other.accuracy == accuracy &&
      other.maxFixAccuracyMeters == maxFixAccuracyMeters &&
      other.staleAfterSeconds == staleAfterSeconds;

  @override
  int get hashCode => Object.hash(
    movingIntervalSeconds,
    stationaryIntervalSeconds,
    distanceMeters,
    accuracy,
    maxFixAccuracyMeters,
    staleAfterSeconds,
  );
}

/// Situação real do GPS exibida ao motorista.
enum GpsState { inactive, locating, active, weak, noSignal, noPermission }

extension GpsStateLabel on GpsState {
  String get label => switch (this) {
    GpsState.inactive => 'Rastreamento inativo',
    GpsState.locating => 'Localizando',
    GpsState.active => 'GPS ativo',
    GpsState.weak => 'Sinal fraco',
    GpsState.noSignal => 'Sem sinal',
    GpsState.noPermission => 'Sem permissão',
  };
}

/// Acima desta margem de erro a posição existe, mas é imprecisa demais para ser tratada como boa.
const weakAccuracyMeters = 50;

/// Situação do GPS a partir do que o aparelho realmente tem. A internet não entra na conta: sem
/// conexão o SDK continua gravando, e a falta de rede tem indicador próprio. "GPS ativo" exige
/// uma posição recente lida no aparelho, não apenas o serviço ligado.
GpsState gpsStateOf({
  required bool tracked,
  required bool permitted,
  required bool serviceEnabled,
  required bool running,
  required bool searching,
  required DateTime? fixAt,
  required double? accuracy,
  required DateTime now,
  required int staleAfterSeconds,
}) {
  if (!tracked) return GpsState.inactive;
  if (!permitted) return GpsState.noPermission;
  if (!serviceEnabled) return GpsState.noSignal;
  final recent = fixAt != null && now.difference(fixAt).inSeconds <= staleAfterSeconds;
  if (!running || !recent) return searching ? GpsState.locating : GpsState.noSignal;
  return (accuracy ?? 0) > weakAccuracyMeters ? GpsState.weak : GpsState.active;
}

/// Motivo para não usar uma posição como origem da jornada; `null` quando ela serve.
/// A regra de idade é a mesma do servidor (2 minutos): posição antiga nunca vira posição atual.
String? rejectFix({
  required double accuracy,
  required DateTime timestamp,
  required DateTime now,
  required int maxAccuracyMeters,
}) {
  if (now.difference(timestamp).abs() > const Duration(minutes: 2)) {
    return 'Localização desatualizada. Confira a data e a hora do aparelho e tente novamente.';
  }
  if (accuracy < 0 || accuracy > maxAccuracyMeters) {
    return 'Precisão do GPS insuficiente (±${accuracy.round()} m). Vá para um local aberto e tente novamente.';
  }
  return null;
}
