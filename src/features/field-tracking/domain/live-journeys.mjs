// Situação real de um motorista em jornada. Posição antiga nunca é apresentada como atual.
export const LIVE_STATE_LABELS = {
  moving: "Em movimento",
  stopped: "Parado",
  unknown: "Movimento indeterminado",
  no_signal: "Sem sinal recente",
  offline: "Sem conexão",
  gps_off: "GPS desligado",
};

const ageSeconds = (value, now) => {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) && time <= now + 30000 ? Math.max(0, (now - time) / 1000) : Infinity;
};

export function liveJourneyState(row, now, staleSeconds = 180) {
  const reportAge = ageSeconds(row.reported_at, now);
  if (reportAge <= staleSeconds && (row.gps_enabled === false || row.location_permission === false)) return "gps_off";
  if (Math.min(ageSeconds(row.last_seen_at, now), reportAge) > staleSeconds) return "offline";
  if (row.latitude == null || row.longitude == null || ageSeconds(row.last_recorded_at, now) > staleSeconds) return "no_signal";
  return gpsMovement(row.speed_mps);
}

export function gpsMovement(speed) {
  if (speed == null || speed === "" || !Number.isFinite(Number(speed)) || Number(speed) < 0 || Number(speed) > 160/3.6) return "unknown";
  return Number(speed) >= 1 ? "moving" : "stopped";
}

// A idade é da captura, não da chegada de um pacote ao servidor.
export function journeyMapPositionState(unit, now, maxAgeSeconds = 120) {
  if (!unit?.is_sharing || ageSeconds(unit.last_recorded_at, now) > maxAgeSeconds) return "no_signal";
  return gpsMovement(unit.speed_mps);
}

// Relógio do servidor avançado pelo tempo decorrido desde a consulta, sem depender do relógio do computador.
export function serverNow(serverTime, fetchedAt, now = Date.now()) {
  const server = Date.parse(serverTime ?? "");
  return Number.isFinite(server) ? server + Math.max(0, now - fetchedAt) : now;
}

export function sinceLabel(value, now) {
  const age = ageSeconds(value, now);
  if (!Number.isFinite(age)) return "sem registro";
  if (age < 60) return `há ${Math.floor(age)} s`;
  if (age < 3600) return `há ${Math.floor(age / 60)} min`;
  return `há ${Math.floor(age / 3600)} h`;
}

