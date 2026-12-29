// Regras de sequência aplicadas sobre qualquer provedor de otimização.
// O provedor só sugere uma ordem pelas ruas; prioridade, mesmo endereço e
// coleta antes da entrega são garantidos aqui.

export const addressKey = stop => {
  const lat = Number(stop?.latitude), lon = Number(stop?.longitude);
  // ~11 m: paradas no mesmo ponto são o mesmo endereço, mesmo com texto diferente.
  if (Number.isFinite(lat) && Number.isFinite(lon)) return `${lat.toFixed(4)},${lon.toFixed(4)}`;
  return String(stop?.address ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
};

/** Número exibido no mapa: paradas do mesmo endereço compartilham o número. */
export function stopNumbers(stops) {
  const numbers = new Map();
  return stops.map(stop => {
    const key = addressKey(stop) || stop.id;
    if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
    return numbers.get(key);
  });
}

const dependsOn = (delivery, pickup) => delivery.kind === "delivery" && pickup.kind === "pickup"
  && Boolean(delivery.dependsKey) && delivery.dependsKey === pickup.dependsKey;

/**
 * Ajusta a ordem sugerida: urgentes primeiro, mesmo endereço em sequência e
 * entrega sempre depois da coleta de que depende.
 */
export function applySequenceRules(stops) {
  const urgent = stops.filter(stop => Number(stop.priority) >= 2);
  const rest = stops.filter(stop => Number(stop.priority) < 2);
  const grouped = list => {
    const groups = new Map();
    for (const stop of list) {
      const key = addressKey(stop) || stop.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(stop);
    }
    return [...groups.values()].flat();
  };
  const ordered = [...grouped(urgent), ...grouped(rest)];
  for (let index = 0; index < ordered.length; index++) {
    const stop = ordered[index];
    const later = ordered.findLastIndex(other => dependsOn(stop, other));
    if (later > index) {
      ordered.splice(index, 1);
      ordered.splice(later, 0, stop);
      index--;
    }
  }
  const notes = [];
  if (urgent.length) notes.push("Paradas urgentes no início.");
  if (ordered.some((stop, index) => stops[index]?.id !== stop.id)) notes.push("Ordem ajustada por prioridade, endereço ou dependência entre coleta e entrega.");
  return { stops: ordered, notes };
}

/** Janela larga quando a parada não tem horário combinado. */
export function optimizationWindow(stop, departure) {
  const start = Date.parse(stop.window_start), end = Date.parse(stop.window_end);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start && end > Date.parse(departure)) {
    return { window_start: stop.window_start, window_end: stop.window_end };
  }
  return { window_start: new Date(departure).toISOString(), window_end: new Date(Date.parse(departure) + 86_000_000).toISOString() };
}
