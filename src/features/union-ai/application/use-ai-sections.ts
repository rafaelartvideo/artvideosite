import { useAuth } from "@/lib/auth";
import { aiSections } from "../domain/ai-admin-access.mjs";

export type AiSection = "chat" | "knowledge" | "usage" | "access" | "documents" | "licensing" | "global";

export function useAiSections(): AiSection[] {
  const { activeOrganizationId, organizations, hasModule, hasPermission } = useAuth();
  const active = organizations.find(o => o.organization_id === activeOrganizationId);
  const isPlatformOperator = active?.is_platform_operator === true;
  const platformGlobal = isPlatformOperator && active?.is_direct_member === true
    && hasPermission("platform.management.manage") && hasPermission("organizations.modules.manage");
  return aiSections({ hasModule, hasPermission, isPlatformOperator, platformGlobal }) as AiSection[];
}
