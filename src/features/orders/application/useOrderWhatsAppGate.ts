import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  canonicalWhatsapp,
  knownUnregisteredWhatsApp,
  orderCreationPrompt,
  pendingProofs,
} from "@/features/customers/domain/whatsapp-validation.mjs";
import { whatsAppValidationStatusQuery } from "@/features/customers/infrastructure/customer-whatsapp-validation.repository";

/**
 * Confirmação opcional antes de criar a OS quando o número do cliente ainda não foi validado.
 * Só intercepta a ação: as regras de abertura continuam em `onSave`.
 */
export function useOrderWhatsAppGate({ organizationId, active, editingOrder, customerRef, phone, onSave }: {
  organizationId: string | null | undefined;
  active: boolean;
  editingOrder: boolean;
  customerRef: string | null;
  phone: unknown;
  onSave: () => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState<"validate" | "unavailable" | null>(null);
  const inFlight = useRef(false);
  const confirmed = useRef("");
  const number = canonicalWhatsapp(String(phone ?? ""));
  const key = `${organizationId || ""}:${customerRef || ""}:${number}`;

  useEffect(() => { confirmed.current = ""; }, [active, organizationId]);
  useEffect(() => { setPrompt(null); }, [active, key]);

  const save = async () => {
    // Um segundo clique durante a consulta não pode criar outra OS.
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      if (!editingOrder && organizationId && number && confirmed.current !== key) {
        // Sem resposta do servidor a criação segue: a validação nunca é obrigatória.
        const status = await queryClient
          .fetchQuery({ ...whatsAppValidationStatusQuery(organizationId, customerRef, number), staleTime: 0 })
          .catch(() => null);
        const decision = orderCreationPrompt({
          editingOrder,
          status,
          phone: number,
          hasPendingProof: Boolean(pendingProofs.get(organizationId, number)),
          isUnregistered: knownUnregisteredWhatsApp(organizationId, number),
        });
        if (decision !== "none") {
          setPrompt(decision as "validate" | "unavailable");
          return;
        }
      }
      await onSave();
    } finally {
      inFlight.current = false;
    }
  };

  const createAnyway = () => {
    confirmed.current = key;
    setPrompt(null);
    void save();
  };

  /** Volta ao campo de WhatsApp sem enviar código e sem criar a OS. */
  const goToNumber = () => {
    setPrompt(null);
    window.setTimeout(() => {
      const field = document.querySelector<HTMLElement>("[data-order-customer] [data-customer-whatsapp-field]");
      if (!field) return;
      field.scrollIntoView({ behavior: "smooth", block: "center" });
      (field.querySelector<HTMLElement>("[data-wa-validation-action]:not(:disabled)")
        || field.querySelector<HTMLElement>("input"))?.focus({ preventScroll: true });
    }, 200);
  };

  return { prompt, save, createAnyway, goToNumber, dismiss: () => setPrompt(null) };
}
