import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { cn } from "@/shared/domain/formatters";
import { VerifiedWhatsAppPhoneInput } from "@/features/whatsapp-channels/presentation/WhatsAppNumberVerification";
import { useWhatsAppValidationStatus } from "../application/useCustomerWhatsAppValidation";
import { WhatsAppValidatedTag } from "./CustomerWhatsAppValidationControls";

const keepNumber = () => {};

/**
 * WhatsApp nas telas de leitura do cliente. Com a validação disponível na empresa, o número aparece no
 * mesmo campo do cadastro (somente leitura), com as ações dentro dele; sem ela, a tela não muda.
 */
export function CustomerWhatsAppReadField({ customerRef, whatsapp, fallback, className }: {
  customerRef: string;
  whatsapp: unknown;
  fallback: ReactNode;
  /** Aplicada só quando o campo aparece, que precisa de mais largura que o texto. */
  className?: string;
}) {
  const { activeOrganizationId } = useAuth();
  const phone = String(whatsapp ?? "");
  const { available, validated, status } = useWhatsAppValidationStatus(activeOrganizationId, customerRef, phone, Boolean(phone));

  if (available) {
    return <div className={cn("min-w-0", className)}>
      <VerifiedWhatsAppPhoneInput verificationMode="edit" label="WhatsApp" mobile readOnly value={phone} onChange={keepNumber} customerValidation={{ customerRef }} />
    </div>;
  }
  if (!validated) return <>{fallback}</>;
  return <div className="min-w-0">
    {fallback}
    <div className="mt-1"><WhatsAppValidatedTag validatedAt={status?.validated_at} /></div>
  </div>;
}
