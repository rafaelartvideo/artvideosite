import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  canonicalWhatsapp,
  knownUnregisteredWhatsApp,
  pendingProofs,
  unvalidatedNumberPrompt,
} from "../domain/whatsapp-validation.mjs";
import { whatsAppValidationStatusQuery } from "../infrastructure/customer-whatsapp-validation.repository";

/** "proceed": nada a perguntar. "dismissed": o funcionário quis seguir sem validar. */
export type WhatsAppGateChoice = "proceed" | "dismissed" | "cancel";

/**
 * Confirmação opcional antes de criar um cliente ou uma OS com número ainda não validado.
 * Quem cria chama `confirm()` depois das próprias validações e só desiste se vier "cancel".
 */
export function useUnvalidatedWhatsAppGate({ organizationId, customerRef, phone, onGoToNumber }: {
  organizationId: string | null | undefined;
  customerRef: string | null;
  phone: unknown;
  /** Para telas que ainda precisam exibir o campo antes de receber o foco. */
  onGoToNumber?: () => void;
}) {
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState<"validate" | "unavailable" | null>(null);
  const busy = useRef(false);
  const answer = useRef<((choice: WhatsAppGateChoice) => void) | null>(null);
  /** Envolve o campo de WhatsApp deste formulário (serve também para a janela destacada). */
  const scopeRef = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const number = canonicalWhatsapp(String(phone ?? ""));

  const settle = (choice: WhatsAppGateChoice) => {
    setPrompt(null);
    answer.current?.(choice);
    answer.current = null;
  };

  // Empresa, cliente ou número trocados (ou formulário fechado): a pergunta aberta deixa de valer.
  useEffect(() => () => { generation.current += 1; settle("cancel"); }, [organizationId, customerRef, number]);

  const confirm = async (): Promise<WhatsAppGateChoice> => {
    // Um segundo clique durante a consulta ou a pergunta não pode criar outro registro.
    if (busy.current) return "cancel";
    if (!organizationId || !number) return "proceed";
    busy.current = true;
    const asked = generation.current;
    try {
      // Sem resposta do servidor o cadastro segue: a validação nunca é obrigatória.
      const status = await queryClient
        .fetchQuery({ ...whatsAppValidationStatusQuery(organizationId, customerRef, number), staleTime: 0 })
        .catch(() => null);
      // O número ou o cliente mudou durante a consulta: quem salvou precisa salvar de novo.
      if (generation.current !== asked) return "cancel";
      const mode = unvalidatedNumberPrompt({
        status,
        phone: number,
        hasPendingProof: Boolean(pendingProofs.get(organizationId, number)),
        isUnregistered: knownUnregisteredWhatsApp(organizationId, number),
      });
      if (mode === "none") return "proceed";
      return await new Promise<WhatsAppGateChoice>(resolve => {
        answer.current = resolve;
        setPrompt(mode as "validate" | "unavailable");
      });
    } finally {
      busy.current = false;
    }
  };

  /** Volta ao campo de WhatsApp sem enviar código e sem criar nada. */
  const goToNumber = () => {
    settle("cancel");
    onGoToNumber?.();
    window.setTimeout(() => {
      const field = scopeRef.current?.querySelector<HTMLElement>("[data-customer-whatsapp-field]");
      if (!field) return;
      field.scrollIntoView({ behavior: "smooth", block: "center" });
      (field.querySelector<HTMLElement>("[data-wa-validation-action]:not(:disabled)")
        || field.querySelector<HTMLElement>("input"))?.focus({ preventScroll: true });
    }, 200);
  };

  return {
    prompt,
    scopeRef,
    confirm,
    goToNumber,
    createAnyway: () => settle("dismissed"),
    dismiss: () => settle("cancel"),
  };
}

export type UnvalidatedWhatsAppGate = ReturnType<typeof useUnvalidatedWhatsAppGate>;
