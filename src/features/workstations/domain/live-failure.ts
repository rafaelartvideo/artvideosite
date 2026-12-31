/** Motivo real de uma transmissão que não chegou ao vídeo: o que o operador lê e o código que fica na auditoria da sessão. */

/** O navegador só espera este tempo, da oferta até o canal de dados abrir. */
export const NEGOTIATION_TIMEOUT_MS = 20_000;
/** Cobre um ciclo de sincronismo do computador (60 s) quando o aviso imediato não chega; o banco recusa o aceite depois de 90 s. */
export const DEVICE_WAIT_TIMEOUT_MS = 75_000;
export const DEVICE_WAIT_HINT_MS = 10_000;
export const DEVICE_WAIT_HINT = "O computador ainda não atendeu o aviso imediato. Ele busca o pedido no próximo sincronismo (até 1 minuto).";

export type NegotiationSnapshot = { answered: boolean; iceState: string | null; connectionState: string | null };
export type LiveFailure = { code: string; message: string };

/** Em qual etapa a negociação parou, pelo que o navegador de fato observou. */
export function negotiationFailure(snapshot: NegotiationSnapshot): LiveFailure {
  if (!snapshot.answered) return { code: "no_answer", message: "O computador aceitou o pedido, mas não respondeu à negociação." };
  if (snapshot.iceState !== "connected" && snapshot.iceState !== "completed") return { code: "ice_failed", message: "Não foi possível abrir um caminho de rede até o computador (ICE, STUN e TURN)." };
  if (snapshot.connectionState !== "connected") return { code: "secure_failed", message: "A rede respondeu, mas a conexão segura com o computador não se completou." };
  return { code: "channel_not_opened", message: "A rede conectou, mas o canal de dados com o computador não abriu." };
}

/** Canal aberto e nenhum quadro: separa o computador que não iniciou a captura do vídeo que não chegou. */
export function firstFrameFailure(captureStarted: boolean, captureNote?: string | null): LiveFailure {
  if (!captureStarted) return { code: "capture_not_started", message: "A conexão abriu, mas o computador não iniciou a captura da tela." };
  return { code: "no_video", message: `A captura começou no computador, mas nenhum quadro de vídeo chegou.${captureNote ? ` Captura: ${captureNote}.` : ""}` };
}

/** Motivos gravados pelo agente ou pelo servidor. `retry` marca os que podem ser passageiros. */
const END_REASONS: Record<string, { message: string; retry?: boolean }> = {
  no_offer: { message: "O computador não recebeu o pedido de conexão deste navegador.", retry: true },
  connect_timeout: { message: "O computador não conseguiu completar a conexão de rede.", retry: true },
  channel_timeout: { message: "A rede conectou, mas o canal de dados não abriu no computador.", retry: true },
  connection_failed: { message: "A conexão de rede caiu no computador.", retry: true },
  stalled: { message: "O computador parou de receber a confirmação deste navegador.", retry: true },
  error: { message: "O agente do computador encontrou um erro ao transmitir.", retry: true },
  capture_failed: { message: "O computador não conseguiu capturar a tela.", retry: true },
  encoder_failed: { message: "O computador não conseguiu codificar o vídeo.", retry: true },
  not_accepted: { message: "O computador não atendeu o pedido a tempo. Se repetir, reinicie o Union World nele." },
  not_authorized: { message: "O computador não está mais autorizado. Vincule-o novamente." },
  unsupported: { message: "O Union World deste computador não tem este recurso. Atualize-o." },
  local_user: { message: "A pessoa no computador encerrou a transmissão." },
  consent_denied: { message: "A pessoa no computador não autorizou o suporte remoto." },
  consent_rejected: { message: "O servidor não registrou a autorização do suporte remoto." },
  policy_disabled: { message: "A transmissão foi desativada pela empresa." },
  policy_denied: { message: "A política da empresa não permite esta transmissão." },
  policy_changed: { message: "A política de transmissão mudou e a sessão foi encerrada." },
  remote_disabled: { message: "O suporte remoto foi desativado." },
  permission_lost: { message: "Sua permissão para esta transmissão foi retirada." },
  time_limit: { message: "A transmissão atingiu o tempo máximo." },
  viewer_gone: { message: "A sessão expirou por falta de resposta do navegador." },
  replaced: { message: "Outra transmissão deste computador substituiu esta." },
  agent_stopped: { message: "O Union World foi encerrado no computador." },
  suspend: { message: "O computador entrou em suspensão." },
  session_switch: { message: "O usuário do Windows saiu ou a sessão do computador foi desconectada." },
  revoked: { message: "O computador foi desvinculado." },
  server_end: { message: "A transmissão foi encerrada pelo servidor." },
  server_ended: { message: "A transmissão foi encerrada pelo servidor." },
  server_expired: { message: "A sessão expirou no servidor." },
};

/** Códigos que só aparecem no histórico: gravados pelo próprio navegador ou pela manutenção do servidor. */
const HISTORY_REASONS: Record<string, string> = {
  viewer_closed: "A transmissão foi encerrada por quem assistia.",
  ended: "A transmissão foi encerrada.",
  reconnect: "Encerrada para abrir uma nova conexão.",
  failed: "A transmissão não pôde ser iniciada ou mantida.",
  no_answer: "O computador aceitou o pedido, mas não respondeu à negociação.",
  ice_failed: "Não houve caminho de rede até o computador (ICE, STUN e TURN).",
  secure_failed: "A conexão segura com o computador não se completou.",
  channel_not_opened: "A rede conectou, mas o canal de dados não abriu.",
  capture_not_started: "A conexão abriu, mas o computador não iniciou a captura da tela.",
  no_video: "A captura começou, mas nenhum quadro de vídeo chegou.",
  station_disabled: "A transmissão foi desativada para este computador.",
  maintenance: "Sessão sem resposta, encerrada pela manutenção do servidor.",
};

/** Texto do encerramento no histórico. Código desconhecido (versão mais nova) aparece como veio, sem quebrar a tela. */
export function describeEndReason(reason: string): string {
  return endReason(reason)?.message ?? (Object.prototype.hasOwnProperty.call(HISTORY_REASONS, reason) ? HISTORY_REASONS[reason] : `Encerrada (código ${reason})`);
}

/** Null quando o motivo não é conhecido (quem chama usa a mensagem genérica). */
export function endReason(reason: string | null | undefined): { code: string; message: string; retry: boolean } | null {
  const code = String(reason ?? "");
  const known = Object.prototype.hasOwnProperty.call(END_REASONS, code) ? END_REASONS[code] : null;
  return known ? { code, message: known.message, retry: known.retry === true } : null;
}
