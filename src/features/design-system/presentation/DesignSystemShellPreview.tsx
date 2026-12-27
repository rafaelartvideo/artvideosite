import { useState } from "react";
import { Menu } from "lucide-react";
import { AdminLayout } from "@/features/admin-shell/presentation/AdminLayout";
import { AdminSidebar } from "@/features/admin-shell/presentation/AdminSidebar";
import type { AdminTab } from "@/features/admin-shell/domain/admin.types";
import type { OrganizationAccess } from "@/lib/organization.types";
import { AdminButton, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminDialogManagerProvider } from "@/shared/ui/admin/AdminDialogManager";

/**
 * Pré-visualização do shell REAL do CRM (AdminLayout + AdminSidebar) com permissões
 * simuladas, sem login e sem dados. Somente desenvolvimento (rota /design-system/shell):
 * serve para validar o indicador do menu, recolher/expandir e o menu móvel.
 */
const DEMO_ORGANIZATION = {
  organization_id: "demo",
  organization_name: "Empresa Demonstração",
  is_platform_operator: false,
  is_artvideo_tenant: false,
} as unknown as OrganizationAccess;

export default function DesignSystemShellPreview() {
  const [tab, setTab] = useState<AdminTab>("home");
  const [crmSection, setCrmSection] = useState("overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  return <AdminDialogManagerProvider>
    <AdminLayout
      mobileSidebarOpen={mobileOpen}
      onCloseMobileSidebar={() => setMobileOpen(false)}
      header={<header className="flex h-16 shrink-0 items-center gap-3 border-b border-border bg-card px-4">
        <AdminButton variant="secondary" size="sm" className="md:hidden" ariaLabel="Abrir menu" onClick={() => setMobileOpen(true)}><Menu size={16} /></AdminButton>
        <span className="text-sm font-semibold">Pré-visualização do shell (somente desenvolvimento)</span>
      </header>}
      sidebar={<AdminSidebar
        activeTab={tab}
        crmSection={crmSection}
        onNavigateCrm={section => { setCrmSection(section); setTab("crm" as AdminTab); setMobileOpen(false); }}
        organizations={[DEMO_ORGANIZATION]}
        activeOrganizationId="demo"
        hasPermission={() => true}
        hasModule={() => true}
        onNavigate={next => { setTab(next); setMobileOpen(false); }}
        onBackToSite={() => undefined}
      />}
    >
      <div className="p-6"><PageHeader title={`Rota ativa: ${tab}`} subtitle="Clique nos itens do menu; o destaque desliza sem atrasar a navegação." /></div>
    </AdminLayout>
  </AdminDialogManagerProvider>;
}
