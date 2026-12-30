/** A observação da confirmação é imutável no histórico, mesmo quando a
 * assistência registra outra observação no recebimento.
 * @param {import("../infrastructure/logistics-jobs.repository").LogisticsJob} job
 * @param {import("../infrastructure/logistics-jobs.repository").LogisticsJobEvent} event
 */
export function isOperationConfirmationEvent(job, event) {
  return !event.action && event.status === (job.kind === "pickup" ? "collected" : "delivered");
}

/** @param {import("../infrastructure/logistics-jobs.repository").LogisticsJob} job */
export function getOperationObservations(job) {
  const events = (job.events ?? []).filter(event => isOperationConfirmationEvent(job, event));
  const observations = events.flatMap(event => {
    const text = event.notes?.trim();
    return text ? [{ text, at: event.at ?? null, actor: event.actor ?? null, fromDriverApp: event.source === "driver_app" }] : [];
  });
  // Registros legados sem evento: somente a nota da própria etapa de confirmação.
  const legacy = job.notes?.trim();
  if (!events.length && legacy && job.status === (job.kind === "pickup" ? "collected" : "delivered")) {
    return [{ text: legacy, at: (job.kind === "pickup" ? job.collected_at : job.finished_at) ?? null, actor: job.last_actor ?? null, fromDriverApp: false }];
  }
  return observations;
}
