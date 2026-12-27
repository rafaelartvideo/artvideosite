// Regras puras do horário de acesso ao CRM, compartilhadas entre a Edge Function
// username-auth (mensagem de login) e o cliente (avisos e encerramento).
// Sem dependências: funciona em Deno, Node e no bundle do navegador.

export const ACCESS_WARNING_LEVELS = Object.freeze([15, 5]);
export const ACCESS_TIMEZONE = "America/Sao_Paulo";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function minutesOf(value) {
  const [hour, minute] = String(value).split(":").map(Number);
  return hour * 60 + minute;
}

function clockOf(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}

/** Descarta entradas inválidas, ordena e une intervalos que se tocam ou se sobrepõem. */
export function mergeAccessIntervals(value) {
  const list = Array.isArray(value) ? value : [];
  const valid = list
    .map(entry => ({ start: String(entry?.start ?? ""), end: String(entry?.end ?? "") }))
    .filter(entry => TIME_PATTERN.test(entry.start) && TIME_PATTERN.test(entry.end)
      && minutesOf(entry.start) < minutesOf(entry.end))
    .map(entry => ({ start: minutesOf(entry.start), end: minutesOf(entry.end) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const entry of valid) {
    const last = merged[merged.length - 1];
    if (last && entry.start <= last.end) last.end = Math.max(last.end, entry.end);
    else merged.push({ ...entry });
  }
  return merged.map(entry => ({ start: clockOf(entry.start), end: clockOf(entry.end) }));
}

/** "08:00 às 12:00 e 14:00 às 18:00" (ou "08:00 às 12:00, 14:00 às 16:00 e 18:00 às 20:00"). */
export function formatAccessIntervals(value) {
  const parts = mergeAccessIntervals(value).map(entry => entry.start + " às " + entry.end);
  if (parts.length <= 1) return parts[0] ?? "";
  return parts.slice(0, -1).join(", ") + " e " + parts[parts.length - 1];
}

/** Mensagem exibida no login (e na saída automática) para quem está fora do horário. */
export function outsideHoursMessage(intervals, { prefix = "Você está fora do horário permitido de acesso." } = {}) {
  const text = formatAccessIntervals(intervals);
  return text
    ? prefix + " Horários de hoje: " + text + "."
    : prefix + " O acesso não está autorizado hoje.";
}

/**
 * Qual aviso antecipado vale para o tempo restante.
 * 15 min (âmbar) entre 15 e 5 min; 5 min (vermelho) daí até o encerramento.
 */
export function accessWarningLevel(remainingMs) {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return null;
  if (remainingMs <= ACCESS_WARNING_LEVELS[1] * 60_000) return ACCESS_WARNING_LEVELS[1];
  if (remainingMs <= ACCESS_WARNING_LEVELS[0] * 60_000) return ACCESS_WARNING_LEVELS[0];
  return null;
}

/**
 * Texto do aviso. Nos instantes previstos (15 e 5 min) usa o texto padrão;
 * numa entrada tardia (ex.: login com 8 min restantes) informa o tempo real.
 */
export function accessWarningMessage(level, endLabel, remainingMs) {
  const exact = Number.isFinite(remainingMs)
    ? Math.max(1, Math.ceil(remainingMs / 60_000))
    : level;
  const minutes = Math.min(level, exact);
  const unit = minutes === 1 ? "1 minuto" : minutes + " minutos";
  const head = "Seu horário de acesso termina em " + unit + ", às " + endLabel + ". ";
  return level === 5
    ? head + "Salve suas alterações antes do encerramento automático da sessão."
    : head + "Organize suas atividades e salve as alterações pendentes.";
}

/** Tipo visual do aviso: âmbar (warning) ou vermelho (error). */
export function accessWarningTone(level) {
  return level === 5 ? "error" : "warning";
}

/**
 * Prazo de encerramento no relógio local, ancorado no horário do servidor
 * recebido junto da resposta (receivedAtMs = Date.now() no recebimento).
 */
export function accessDeadlineLocal(serverNowIso, endAtIso, receivedAtMs) {
  const serverNow = Date.parse(serverNowIso);
  const endAt = Date.parse(endAtIso);
  if (!Number.isFinite(serverNow) || !Number.isFinite(endAt) || !Number.isFinite(receivedAtMs)) return null;
  return receivedAtMs + (endAt - serverNow);
}
