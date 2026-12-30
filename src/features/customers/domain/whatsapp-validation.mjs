// Regras do navegador para a validação do WhatsApp do cliente. Quem decide se um número está
// validado é o backend; aqui só ficam a apresentação e a comprovação temporária ainda não salva.
import { canonicalWhatsapp } from "../../../../supabase/functions/_shared/customer-whatsapp-validation.mjs";

export { canonicalWhatsapp };

export const PROOF_TTL_MS = 30 * 60 * 1000;

export const onlyCodeDigits = (value) => String(value ?? "").replace(/\D/g, "").slice(0, 4);

export function validationErrorMessage(error, { attemptsLeft, retryAfter } = {}) {
  switch (error) {
    case "invalid_code":
      return attemptsLeft === 1 ? "Código incorreto. Resta 1 tentativa." : `Código incorreto.${attemptsLeft ? ` Restam ${attemptsLeft} tentativas.` : ""}`;
    case "invalid_code_format": return "Digite os 4 números do código.";
    case "expired": return "Código expirado. Envie um novo código.";
    case "locked": return "Limite de tentativas atingido. Envie um novo código.";
    case "attempts_limited": return "Muitas tentativas para este número. Aguarde antes de tentar novamente.";
    case "rate_limited": return "Limite de envios atingido. Tente novamente mais tarde.";
    case "cooldown": return `Aguarde ${retryAfter || 60} segundos para reenviar.`;
    case "superseded": return "Um código mais novo foi enviado. Envie novamente.";
    case "phone_changed": return "O número foi alterado. Envie um novo código.";
    case "not_found": return "Este código não vale mais. Envie um novo código.";
    case "not_registered": return "Número não cadastrado no WhatsApp.";
    case "verification_unavailable":
    case "ambiguous_identity": return "Não foi possível confirmar o número no WhatsApp. Tente novamente.";
    case "channel_unavailable": return "WhatsApp da empresa desconectado. Envio indisponível.";
    case "integration_unavailable": return "Integração WhatsApp não habilitada para a empresa.";
    case "disabled": return "A validação do WhatsApp está desativada.";
    case "send_failed": return "Não foi possível enviar o código. Tente novamente.";
    case "forbidden": return "Você não tem permissão para validar o WhatsApp.";
    case "invalid_phone": return "Informe um número de WhatsApp com DDD válido.";
    default: return "Não foi possível falar com o servidor. Tente novamente.";
  }
}

/** Erros que encerram o código atual e devolvem o campo ao número. */
export const endsChallenge = (error) =>
  ["expired", "locked", "superseded", "phone_changed", "not_found", "attempts_limited"].includes(error);

/**
 * Comprovações de números validados antes de o cadastro ser salvo. Vivem só em memória, por empresa e
 * número, e são descartadas quando o campo que as gerou é fechado sem salvar.
 */
export function createPendingProofStore({ now = Date.now, schedule = setTimeout, cancel = clearTimeout } = {}) {
  const proofs = new Map();
  const discards = new Map();
  const listeners = new Set();
  const keyOf = (organizationId, phone) => {
    const number = canonicalWhatsapp(phone);
    return organizationId && number ? organizationId + ":" + number : "";
  };
  const emit = () => listeners.forEach((listener) => listener());
  const get = (organizationId, phone) => {
    const item = proofs.get(keyOf(organizationId, phone));
    return item && item.expiresAt > now() ? item.proof : null;
  };
  return {
    get,
    put(organizationId, phone, proof) {
      const key = keyOf(organizationId, phone);
      if (!key || !proof) return;
      proofs.set(key, { proof, expiresAt: now() + PROOF_TTL_MS });
      emit();
    },
    remove(organizationId, phone) {
      if (proofs.delete(keyOf(organizationId, phone))) emit();
    },
    /** Um campo com o número voltou a existir (troca de PF/PJ, por exemplo): não descartar. */
    keep(organizationId, phone) {
      const key = keyOf(organizationId, phone);
      const timer = discards.get(key);
      if (timer !== undefined) { cancel(timer); discards.delete(key); }
    },
    discardSoon(organizationId, phone, delay = 1500) {
      const key = keyOf(organizationId, phone);
      if (!proofs.has(key)) return;
      discards.set(key, schedule(() => { discards.delete(key); if (proofs.delete(key)) emit(); }, delay));
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

export const pendingProofs = createPendingProofStore();

const unregistered = new Map();
export const rememberUnregisteredWhatsApp = (organizationId, phone, isUnregistered, now = Date.now()) => {
  const key = organizationId + ":" + canonicalWhatsapp(phone);
  if (isUnregistered) unregistered.set(key, now + 5 * 60_000);
  else unregistered.delete(key);
};
export const knownUnregisteredWhatsApp = (organizationId, phone, now = Date.now()) =>
  (unregistered.get(organizationId + ":" + canonicalWhatsapp(phone)) ?? 0) > now;

/** Junta os pedidos feitos no mesmo instante em uma chamada por empresa (uma lista não consulta linha a linha). */
export function createBatchLoader(run, { size = 200, schedule = (flush) => setTimeout(flush, 10) } = {}) {
  const queues = new Map();
  const flush = (organizationId) => {
    const queue = queues.get(organizationId);
    queues.delete(organizationId);
    for (let start = 0; start < queue.length; start += size) {
      const part = queue.slice(start, start + size);
      run(organizationId, part.map((entry) => entry.item)).then(
        (results) => part.forEach((entry, index) => entry.resolve(results[index])),
        (error) => part.forEach((entry) => entry.reject(error)),
      );
    }
  };
  return (organizationId, item) => new Promise((resolve, reject) => {
    if (!queues.has(organizationId)) {
      queues.set(organizationId, []);
      schedule(() => flush(organizationId));
    }
    queues.get(organizationId).push({ item, resolve, reject });
  });
}

/**
 * Pergunta antes de criar um cliente ou uma OS. Devolve "none" (segue sem perguntar), "validate"
 * (oferece validar) ou "unavailable" (avisa que o envio não está disponível). Nunca é obrigatória.
 */
export function unvalidatedNumberPrompt({ status, phone, hasPendingProof, isUnregistered }) {
  if (!status?.enabled || !status.integration_configured) return "none";
  if (!canonicalWhatsapp(phone) || isUnregistered || status.validated || hasPendingProof) return "none";
  return status.connected ? "validate" : "unavailable";
}

/**
 * Dispensa temporária de um único fluxo de criação ("Sim, criar"), presa ao cliente e ao número.
 * Vive só na memória do formulário: não é validação e não vale para a próxima OS.
 */
export function createCreationDismissal() {
  let dismissed = "";
  let expiresAt = 0;
  const keyOf = (customerId, phone) => {
    const number = canonicalWhatsapp(phone);
    return customerId && number ? customerId + ":" + number : "";
  };
  return {
    set(customerId, phone) { dismissed = keyOf(customerId, phone); expiresAt=Date.now()+30*60_000; },
    matches(customerId, phone) { return Boolean(dismissed) && expiresAt>Date.now() && dismissed === keyOf(customerId, phone); },
    /** Chamado quando cliente ou número mudam: outro par encerra a dispensa. */
    observe(customerId, phone) { if (customerId && dismissed !== keyOf(customerId, phone)) dismissed = ""; },
    clear() { dismissed = ""; },
  };
}


// Conta caracteres reais, sem preenchimento artificial com espaços repetidos.
export const normalizeWhatsAppJustification = value => String(value ?? "").replace(/\s+/gu, " ").trim();
export const whatsAppJustificationLength = value => Array.from(normalizeWhatsAppJustification(value)).length;
export const validWhatsAppJustification = value => {
  const length = whatsAppJustificationLength(value);
  return length >= 50 && length <= 2000;
};
