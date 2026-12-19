// Sinais enviados com os orçamentos públicos para a Edge Function public-quote-intake.
// O nome do campo oculto precisa ser igual ao da função (supabase/functions/public-quote-intake/intake.mjs).
export const PUBLIC_INTAKE_HONEYPOT = "artvideo_contact_url";

/** Monta os sinais: momento em que o formulário abriu e o valor do campo oculto (deve ficar vazio). */
export function buildIntakeGuard(startedAt, honeypotValue) {
  return { started_at: Number(startedAt) || 0, [PUBLIC_INTAKE_HONEYPOT]: String(honeypotValue ?? "") };
}
