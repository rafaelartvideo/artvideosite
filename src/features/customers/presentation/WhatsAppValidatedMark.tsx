import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { cn } from "@/shared/domain/formatters";
import { canonicalWhatsapp } from "../domain/whatsapp-validation.mjs";
import {
  onWhatsAppValidationChanged,
  whatsAppValidatedNumberQuery,
} from "../infrastructure/customer-whatsapp-validation.repository";
import { WhatsAppJustificationMark, useWhatsAppJustification } from "./WhatsAppJustificationMark";
import { WhatsAppValidatedTag } from "./CustomerWhatsAppValidationControls";

/**
 * "Validado" ao lado do WhatsApp nas telas que só exibem o cadastro do cliente.
 * `customerRef` é o id do cliente ou do cadastro. A justificativa aparece apenas em detalhes que a solicitam.
 */
export function WhatsAppValidatedMark({ customerRef, whatsapp, organizationId, orderId=null, showJustification=false, label, className = "ml-1.5 align-middle" }: {
  customerRef: string | null | undefined;
  whatsapp: unknown;
  /** Só para telas que exibem uma empresa diferente da ativa. */
  organizationId?: string | null;
  orderId?: string | null;
  showJustification?: boolean;
  /** Use "WhatsApp validado" onde o número não está escrito ao lado. */
  label?: string;
  className?: string;
}) {
  const { activeOrganizationId } = useAuth();
  const organization = organizationId || activeOrganizationId || "";
  const phone = canonicalWhatsapp(String(whatsapp ?? ""));
  const enabled = Boolean(organization && customerRef && phone);
  const { data, refetch } = useQuery({
    ...whatsAppValidatedNumberQuery(organization, customerRef || "", phone),
    enabled,
    refetchOnMount: "always",
  });
  useEffect(() => (enabled ? onWhatsAppValidationChanged(() => { void refetch(); }) : undefined), [enabled, refetch]);

  const justification=useWhatsAppJustification(organization,customerRef,phone,orderId,showJustification&&enabled&&data===null);
  if (!enabled) return null;
  if (!data) return justification?<span className={cn("inline-flex",className)}><WhatsAppJustificationMark justification={justification}/></span>:null;
  return <span className={cn("inline-flex", className)}><WhatsAppValidatedTag validatedAt={data} label={label} /></span>;
}

