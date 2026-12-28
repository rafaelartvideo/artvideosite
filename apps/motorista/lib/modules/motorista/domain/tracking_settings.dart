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
enum GpsState { active, locating, noSignal }

extension GpsStateLabel on GpsState {
  String get label => switch (this) {
    GpsState.active => 'GPS ativo',
    GpsState.locating => 'Obtendo localização',
    GpsState.noSignal => 'Sem sinal',
  };
}

/// Situação do GPS, separada da internet: sem conexão o aparelho continua gravando as posições.
/// [lastSeen] e [serverTime] vêm do servidor, para o relógio do aparelho não distorcer a idade;
/// por isso só valem quando a leitura é atual ([online]).
GpsState gpsStateOf({
  required bool online,
  required bool running,
  required bool serviceEnabled,
  required DateTime? lastSeen,
  required DateTime? serverTime,
  required int staleAfterSeconds,
}) {
  if (!serviceEnabled || !running) return GpsState.noSignal;
  if (!online) return GpsState.active;
  if (lastSeen == null) return GpsState.locating;
  if (serverTime != null && serverTime.difference(lastSeen).inSeconds > staleAfterSeconds) return GpsState.noSignal;
  return GpsState.active;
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
