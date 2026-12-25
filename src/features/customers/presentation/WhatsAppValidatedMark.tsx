import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { cn } from "@/shared/domain/formatters";
import { canonicalWhatsapp } from "../domain/whatsapp-validation.mjs";
import {
  onWhatsAppValidationChanged,
  whatsAppValidatedNumberQuery,
} from "../infrastructure/customer-whatsapp-validation.repository";
import { WhatsAppValidatedTag } from "./CustomerWhatsAppValidationControls";

/**
 * "Validado" ao lado do WhatsApp nas telas que só exibem o cadastro do cliente.
 * `customerRef` é o id do cliente ou do cadastro. Não mostra nada se este número não foi validado.
 */
export function WhatsAppValidatedMark({ customerRef, whatsapp, organizationId, label, className = "ml-1.5 align-middle" }: {
  customerRef: string | null | undefined;
  whatsapp: unknown;
  /** Só para telas que exibem uma empresa diferente da ativa. */
  organizationId?: string | null;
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

  if (!enabled || !data) return null;
  return <span className={cn("inline-flex", className)}><WhatsAppValidatedTag validatedAt={data} label={label} /></span>;
}
