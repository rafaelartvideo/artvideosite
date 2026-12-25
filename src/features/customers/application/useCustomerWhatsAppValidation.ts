import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  canonicalWhatsapp,
  endsChallenge,
  onlyCodeDigits,
  pendingProofs,
  rememberUnregisteredWhatsApp,
  validationErrorMessage,
} from "../domain/whatsapp-validation.mjs";
import {
  cancelWhatsAppValidationCode,
  notifyWhatsAppValidationChanged,
  onWhatsAppValidationChanged,
  sendWhatsAppValidationCode,
  verifyWhatsAppValidationCode,
  whatsAppValidationStatusQuery,
} from "../infrastructure/customer-whatsapp-validation.repository";

/** Situação da validação de um número no cadastro (ou só a da empresa, sem número). */
export function useWhatsAppValidationStatus(
  organizationId: string | null | undefined,
  customerRef: string | null,
  phone: string,
  enabled = true,
) {
  const number = canonicalWhatsapp(phone);
  const query = useQuery({
    ...whatsAppValidationStatusQuery(organizationId || "", customerRef, number),
    enabled: enabled && Boolean(organizationId),
    refetchOnMount: "always",
  });
  const [, redraw] = useReducer((value: number) => value + 1, 0);
  const { refetch } = query;
  useEffect(() => pendingProofs.subscribe(redraw) as () => void, []);
  useEffect(() => (enabled ? onWhatsAppValidationChanged(() => { void refetch(); }) : undefined), [enabled, refetch]);

  const status = enabled ? query.data : undefined;
  const pending = enabled && Boolean(organizationId && number && pendingProofs.get(organizationId, number));
  return {
    status,
    refetch,
    /** Ações de envio disponíveis para a empresa. */
    available: Boolean(status?.enabled && status.integration_configured),
    connected: status?.connected === true,
    validated: Boolean(number && (status?.validated || pending)),
  };
}

type Challenge = { id: string; phone: string; resendAt: number };

export function useCustomerWhatsAppValidation({ organizationId, active, customerRef, phone }: {
  organizationId: string | null | undefined;
  active: boolean;
  customerRef: string | null;
  phone: string;
}) {
  const state = useWhatsAppValidationStatus(organizationId, customerRef, phone, active);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"" | "send" | "verify">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(() => Date.now());
  // Um contexto por campo aberto: o código só vale no formulário que o pediu.
  const contextRef = useRef("");
  if (!contextRef.current) contextRef.current = crypto.randomUUID();
  const inFlight = useRef(false);
  const currentKey = useRef("");
  const key = (organizationId || "") + ":" + phone;
  currentKey.current = key;
  const challengeRef = useRef<Challenge | null>(null);
  challengeRef.current = challenge;

  const reset = useCallback(() => { setChallenge(null); setCode(""); setError(""); setNotice(""); }, []);

  // Número ou empresa alterados: o código pendente deixa de valer.
  useEffect(() => {
    if (!active || !organizationId || !phone) return;
    pendingProofs.keep(organizationId, phone);
    return () => {
      const pending = challengeRef.current;
      if (pending) void cancelWhatsAppValidationCode(organizationId, pending.id);
      reset();
      pendingProofs.discardSoon(organizationId, phone);
    };
  }, [active, organizationId, phone, reset]);

  const waiting = Boolean(challenge && challenge.resendAt > now);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const send = async () => {
    if (inFlight.current || !active || !organizationId || !phone) return;
    inFlight.current = true;
    setBusy("send");
    setError("");
    setNotice("");
    const requested = key;
    const reply = await sendWhatsAppValidationCode({ organizationId, contextId: contextRef.current, phone, customerRef })
      .catch(() => ({ ok: false as const, error: "network" }) as Awaited<ReturnType<typeof sendWhatsAppValidationCode>>);
    inFlight.current = false;
    setBusy("");
    if (currentKey.current !== requested) {
      if (reply.ok && reply.challenge_id) void cancelWhatsAppValidationCode(organizationId, reply.challenge_id);
      return;
    }
    if (reply.ok && reply.challenge_id) {
      const at = Date.now();
      setNow(at);
      setCode("");
      setChallenge({ id: reply.challenge_id, phone, resendAt: at + (reply.resend_in || 60) * 1000 });
      setNotice(reply.unconfirmed ? "Envio sem confirmação. Se o cliente recebeu o código, digite-o." : "");
      return;
    }
    if (reply.error === "not_registered") rememberUnregisteredWhatsApp(organizationId, phone, true);
    setError(validationErrorMessage(reply.error, { retryAfter: reply.retry_after }));
    if (["disabled", "channel_unavailable", "integration_unavailable"].includes(String(reply.error))) void state.refetch();
  };

  const verify = async () => {
    if (inFlight.current || !organizationId || !challenge) return;
    if (code.length !== 4) { setError(validationErrorMessage("invalid_code_format")); return; }
    inFlight.current = true;
    setBusy("verify");
    setError("");
    const requested = key;
    const reply = await verifyWhatsAppValidationCode({
      organizationId, contextId: contextRef.current, challengeId: challenge.id, phone: challenge.phone, code,
    }).catch(() => ({ ok: false as const, error: "network" }) as Awaited<ReturnType<typeof verifyWhatsAppValidationCode>>);
    inFlight.current = false;
    setBusy("");
    if (currentKey.current !== requested) return;
    if (reply.ok) {
      if (reply.proof) pendingProofs.put(organizationId, challenge.phone, reply.proof);
      reset();
      await state.refetch();
      notifyWhatsAppValidationChanged();
      return;
    }
    setCode("");
    const message = validationErrorMessage(reply.error, { attemptsLeft: reply.attempts_left });
    if (endsChallenge(reply.error)) { setChallenge(null); setNotice(""); }
    setError(message);
  };

  const cancel = () => {
    if (organizationId && challenge) void cancelWhatsAppValidationCode(organizationId, challenge.id);
    reset();
  };

  return {
    ...state,
    awaitingCode: active && Boolean(challenge),
    code,
    setCode: (value: string) => { setError(""); setCode(onlyCodeDigits(value)); },
    busy,
    error,
    notice,
    resendIn: challenge ? Math.max(0, Math.ceil((challenge.resendAt - now) / 1000)) : 0,
    send,
    verify,
    cancel,
  };
}
