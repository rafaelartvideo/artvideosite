// Situação de um envio, em linguagem de quem opera.
const STATUS = {
  pending: { label: "Na fila", tone: "neutral" },
  sending: { label: "Enviando", tone: "neutral" },
  sent: { label: "Enviada", tone: "success" },
  failed: { label: "Falhou", tone: "danger" },
  skipped: { label: "Não enviada", tone: "warning" },
};
const REASONS = {
  sem_dispositivo: "Sem aparelho registrado.",
  categoria_desativada: "O usuário desativou esta categoria.",
  sem_acesso: "Usuário sem acesso ativo à empresa.",
  expirada: "Ficou mais de 12 horas sem envio (integração indisponível).",
  jornada_encerrada: "A jornada foi encerrada antes do envio.",
  UNREGISTERED: "O aparelho não está mais registrado no Firebase.",
  SENDER_ID_MISMATCH: "O aparelho pertence a outro projeto Firebase.",
  NETWORK: "Falha de rede no envio.",
};

export function notificationStatus(status, error) {
  const base = STATUS[status] ?? STATUS.pending;
  const detail = error ? REASONS[error] ?? `Código: ${error}` : "";
  // "Entregue ao Firebase" não garante exibição no aparelho.
  return { ...base, detail };
}
