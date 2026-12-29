// Período dos indicadores da logística: datas locais "De/Até", inclusivas nas duas pontas.
const pad = value => String(value).padStart(2, "0");
export const localDate = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Últimos 30 dias, contando hoje. */
export function defaultPeriod(now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
  return { from: localDate(from), to: localDate(now) };
}

const parse = value => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ""));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return localDate(date) === value ? date : null;
};

/** Limites em ISO para consulta: início do primeiro dia e início do dia seguinte ao último. */
export function periodBounds(period) {
  const from = parse(period?.from), to = parse(period?.to);
  if (!from || !to) return { error: "Informe as duas datas do período." };
  if (to < from) return { error: "A data final deve ser igual ou posterior à inicial." };
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
  // Mesmo limite das consultas no banco (um ano).
  if (end - from > 366 * 86400000) return { error: "Escolha um período de até um ano." };
  return { from: from.toISOString(), to: end.toISOString() };
}
