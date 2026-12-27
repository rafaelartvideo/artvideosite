import { useEffect,useState } from "react";
import { crmGroups } from "@/features/customers/presentation/CrmNavigation";
import { ArrowLeft, Building2, Globe, LayoutGrid, PanelLeftClose, PanelLeftOpen, Plug, Settings, Wrench, ChevronDown, Users, UserRoundPlus, BriefcaseBusiness, Filter, ChartNoAxesCombined, ListTodo, Target, Megaphone } from "lucide-react";
import type { AdminTab } from "../domain/admin.types";
import { cn } from "@/shared/domain/formatters";
import { isAdminModuleEnabled, mainItems, operationItems, permissionForTab, siteItems, utilityItems } from "../navigation-config";
import { parentAdminTab } from "../admin-routes";
import { SidebarItem } from "./AdminNavigation";
import { SlidingIndicator, useSlidingIndicator } from "@/shared/ui/motion/sliding-indicator";
import { useAdminSidebarLayout } from "./AdminLayout";
import type { OrganizationAccess } from "@/lib/organization.types";
import { useMediaUrl } from "@/shared/application/useMediaUrl";
import { AutoFitLogo } from "@/shared/ui/media/AutoFitLogo";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";

type AdminSidebarProps = {
  activeTab: AdminTab;
  crmSection?:string;
  onNavigateCrm?:(section:string)=>void;
  organizations: OrganizationAccess[];
  activeOrganizationId: string | null;
  hasPermission: (permission: string) => boolean;
  hasModule: (moduleKey: string) => boolean;
  onNavigate: (tab: AdminTab) => void;
  onBackToSite: () => void;
};

export function AdminSidebar({
  activeTab,
  crmSection,onNavigateCrm,
  organizations,
  activeOrganizationId,
  hasPermission,
  hasModule,
  onNavigate,
  onBackToSite,
}: AdminSidebarProps) {
  const { collapsed, canCollapse, toggleCollapsed } = useAdminSidebarLayout();
  const activeOrganization = organizations.find(organization => organization.organization_id === activeOrganizationId) ?? null;
  const isPlatformOperatorOrganization = activeOrganization?.is_platform_operator === true;
  const isArtVideoOrganization = activeOrganization?.is_artvideo_tenant === true;
  const brandingQuery = useCompanySettingsQuery(activeOrganizationId);
  const { url: menuLogoUrl } = useMediaUrl(brandingQuery.data?.company_menu_logo_media_id ?? null);

  const canAccessTab = (tab: AdminTab) => {
    if ((tab === "site" || tab === "quotes" || parentAdminTab(tab) === "site") && !isArtVideoOrganization) return false;
    if (tab === "home") return true;
    // Ver no modal do Painel do Técnico não libera a rota completa da Agenda.
    if (tab === "customers") return hasPermission("customers.view") && hasPermission("customers.menu.view") && isAdminModuleEnabled(tab, hasModule);
    if (tab === "agenda") return hasPermission("agenda.view") && hasPermission("agenda.menu.view")
      && isAdminModuleEnabled(tab, hasModule);
    if ((tab === "siteDelivery" || tab === "siteStoreOrders") && !isArtVideoOrganization) return false;
    if (tab === "crm") return isPlatformOperatorOrganization || (hasModule("customers") && hasPermission("customers.view") && hasPermission("customers.menu.view"));
    if (tab === "integrations") return isPlatformOperatorOrganization && (hasPermission("organizations.view") || hasPermission("organizations.modules.manage"));
    if (tab === "siteRequests") return isArtVideoOrganization && hasPermission("site.view") && (
      (hasPermission("quotes.view") && isAdminModuleEnabled("quotes", hasModule)) ||
      (hasPermission("site_settings.view") && isAdminModuleEnabled("siteStoreOrders", hasModule))
    );
    if (parentAdminTab(tab) === "site" && !hasPermission("site.view")) return false;
    if (!isPlatformOperatorOrganization && parentAdminTab(tab) === "operation" && !hasPermission("operation.view")) return false;
    if (tab === "announcements") return isPlatformOperatorOrganization && hasPermission("platform.announcements.view");
    if (tab === "management") return isPlatformOperatorOrganization && (hasPermission("platform.management.view") || hasPermission("platform.management.manage"));
    if (tab === "settings" && isPlatformOperatorOrganization) return hasPermission("settings.view") || hasPermission("settings.details.view") || hasPermission("settings.update");
    if (tab === "finance" && isPlatformOperatorOrganization) return hasPermission("platform.billing.view");
    if (isPlatformOperatorOrganization && ["quotes", "inventory", "pdv", "sales"].includes(tab)) return false;
    if (tab === "partnerCompanies" && !isPlatformOperatorOrganization) return false;
    if (tab === "serviceProviders") return isPlatformOperatorOrganization && hasPermission("platform.providers.view");
    if (tab === "orders" && isPlatformOperatorOrganization) return hasPermission("orders.monitor.view");
    if (tab === "fieldTracking") return hasPermission("field_tracking.view")
      && (isPlatformOperatorOrganization || isAdminModuleEnabled(tab, hasModule));
    if (tab === "inventory") {
      return (hasPermission("inventory.view") || hasPermission("products.view"))
        && isAdminModuleEnabled(tab, hasModule);
    }
    const permission = permissionForTab[tab];
    return hasPermission(permission) && isAdminModuleEnabled(tab, hasModule);
  };

  const selectedTab = isPlatformOperatorOrganization && (activeTab === "settings" || activeTab === "integrations")
    ? activeTab
    : activeTab === "fieldTracking" ? "tools" : (parentAdminTab(activeTab) || activeTab);
  const [crmExpanded,setCrmExpanded]=useState(selectedTab==="crm");
  const navIndicator = useSlidingIndicator<HTMLElement>(`${selectedTab}:${collapsed}`);
  useEffect(()=>{setCrmExpanded(selectedTab==="crm");},[selectedTab]);
  const crmIcons={overview:ChartNoAxesCombined,portfolio:Users,leads:BriefcaseBusiness,activities:ListTodo,campaigns:Megaphone};
  const canAccessSite = siteItems.some(item => canAccessTab(item.id as AdminTab));
  const canAccessOperation = !isPlatformOperatorOrganization && hasPermission("operation.view") && operationItems.some(item =>
    hasPermission(item.permissionKey) && isAdminModuleEnabled(item.id as AdminTab, hasModule),
  );
  const canAccessTools = (
    canAccessTab("printCenter")
    || hasPermission("tools.view")
      || (hasModule("uni") && hasPermission("uni.use"))
    || (hasPermission("whatsapp.inbox.view") && hasPermission("whatsapp.inbox.menu.view"))
    || ((isPlatformOperatorOrganization || hasModule("whatsapp")) && (hasPermission("settings.channels.view") || hasPermission("settings.channels.manage") || hasPermission("settings.channels.delete")))
  ) && (
      canAccessTab("printCenter")
      || (hasPermission("tools.view") && hasPermission("tools.anatel.view"))
      ||       (isPlatformOperatorOrganization && hasPermission("platform.catalog.view"))
      || canAccessTab("fieldTracking")
      || ((isPlatformOperatorOrganization || hasModule("whatsapp")) && hasPermission("whatsapp.inbox.view") && hasPermission("whatsapp.inbox.menu.view"))
      || ((isPlatformOperatorOrganization || hasModule("whatsapp")) && (hasPermission("settings.channels.view") || hasPermission("settings.channels.manage") || hasPermission("settings.channels.delete")))
      || ((isArtVideoOrganization || isPlatformOperatorOrganization || hasModule("queue")) && hasPermission("queue.view"))
      || ((isPlatformOperatorOrganization || hasModule("pbx")) && (hasPermission("pbx.view") || hasPermission("pbx.recordings.view") || hasPermission("pbx.recordings.manage")))
      || ((isPlatformOperatorOrganization || hasModule("marketplace")) && hasPermission("marketplace.view"))
      || ((isPlatformOperatorOrganization || hasModule("ai")) && hasPermission("ai.view"))
      || (hasModule("uni") && hasPermission("uni.use"))
    );
  const canAccessPlatformSettings = isPlatformOperatorOrganization && canAccessTab("settings");
  const visibleMainItems = mainItems.filter(item => canAccessTab(item.id as AdminTab));
  // Sort only the Union World sidebar, within each existing section. The
  // labels users actually see (Usuários, Monitoramento de OS) define the order.
  const unionMenuLabel = (item: { id: string; label: string }) =>
    item.id === "customers" ? "Usuários"
      : item.id === "orders" ? "Monitoramento de OS"
        : item.label;
  function sortUnionSection<T extends { id: string; label: string }>(items: T[]): T[] {
    if (!isPlatformOperatorOrganization) return items;
    return [...items].sort((a, b) =>
      unionMenuLabel(a).localeCompare(unionMenuLabel(b), "pt-BR", { sensitivity: "base" }),
    );
  }
  const dashboardItems = visibleMainItems.filter(item => ["home", "dashboard"].includes(item.id));
  const serviceItems = visibleMainItems.filter(item =>
    ["orders", "technicianPanel", "customers", "customerRequests", "agenda", "workItems", "serviceProviders"].includes(item.id)
    && !(isPlatformOperatorOrganization && ["technicianPanel", "customerRequests"].includes(item.id)),
  );
  const commercialItems = visibleMainItems.filter(item =>
    !isPlatformOperatorOrganization && ["inventory", "sales", "pdv", "finance", "fiscal"].includes(item.id),
  );
  const administrationItems = visibleMainItems.filter(item =>
    isPlatformOperatorOrganization
      ? ["partnerCompanies", "finance", "audit", "management"].includes(item.id)
      : ["partnerCompanies", "audit"].includes(item.id),
  );
  const communicationItems = visibleMainItems.filter(item =>
    isPlatformOperatorOrganization && item.id === "announcements",
  );
  const principalSectionItems = sortUnionSection([
    ...dashboardItems,
    ...(canAccessTab("crm") ? [{ id: "crm", label: "CRM", icon: LayoutGrid }] : []),
  ]);
  const administrationSectionItems = sortUnionSection([
    ...administrationItems,
    ...visibleMainItems.filter(item => item.id === "applications"),
    ...(canAccessTab("integrations") ? [{ id: "integrations", label: "Integrações", icon: Plug }] : []),
    ...(canAccessOperation ? [{ id: "operation", label: "Operação", icon: Settings }] : []),
    ...(canAccessSite ? [{ id: "site", label: "Site", icon: Globe }] : []),
    ...(canAccessTools ? [{ id: "tools", label: "Ferramentas", icon: Wrench }] : []),
  ]);

  const renderMainItem = (item: (typeof mainItems)[number]) => item.id==="crm"&&!isPlatformOperatorOrganization ? (
    <div key="crm"><button type="button" title="CRM" data-indicator-active={selectedTab==="crm"?"true":undefined} aria-expanded={!collapsed&&crmExpanded} onClick={()=>{if(selectedTab==="crm"&&!collapsed)setCrmExpanded(v=>!v);else{setCrmExpanded(true);onNavigateCrm?.("overview");}}} className={cn("relative z-[1] flex w-full items-center border-l-[4px] border-transparent py-2 text-[13px] font-semibold motion-interactive",collapsed?"justify-center":"gap-2 px-6 text-left",selectedTab==="crm"?"text-white":"text-white/70 hover:bg-white/8 hover:text-white")}><LayoutGrid size={collapsed?18:16}/>{!collapsed&&<><span className="flex-1">CRM</span><ChevronDown size={13} className={cn("motion-rotate",crmExpanded?"":"-rotate-90")}/></>}</button>
    {crmExpanded&&!collapsed&&<div className="space-y-0.5 py-1">{crmGroups.map(s=>{const Icon=crmIcons[s.id];const selected=selectedTab==="crm"&&(s.sections as readonly string[]).includes(crmSection||"overview");return <button type="button" key={s.id} aria-current={selected?"page":undefined} onClick={()=>onNavigateCrm?.(s.id)} className={cn("flex w-full items-center gap-2 py-2 pl-10 pr-3 text-left text-xs motion-interactive",selected?"bg-white/10 font-semibold text-white":"text-white/70 hover:bg-white/8 hover:text-white")}><Icon size={14}/><span className="truncate">{s.label}</span></button>;})}</div>}</div>
  ) : (
    <SidebarItem
      key={item.id}
      item={isPlatformOperatorOrganization && item.id === "customers"
        ? { ...item, label: "Usuários" }
        : isPlatformOperatorOrganization && item.id === "orders"
          ? { ...item, label: "Monitoramento de OS" }
          : item}
      active={selectedTab === item.id}
      collapsed={collapsed}
      onClick={() => onNavigate(item.id as AdminTab)}
    />
  );

  const sectionHeader = (label: string) => (
    collapsed
      ? <div className="mx-3 my-2 border-t border-white/7" />
      : <div className="px-6 pb-1 pt-3 text-[10px] font-bold uppercase tracking-[0.12em] text-white/55">{label}</div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className={cn(
        "relative flex h-16 shrink-0 items-center border-b border-white/8 transition-all",
        collapsed ? "justify-center px-2" : "justify-center px-9",
      )}>
        <div className={cn("flex min-w-0 items-center", collapsed ? "justify-center" : "gap-2.5")}>
          {!collapsed && menuLogoUrl ? (
            <div className={cn("flex shrink-0 items-center justify-center", collapsed ? "h-8 w-8" : "h-10 w-[160px]")}>
              <AutoFitLogo
                src={menuLogoUrl}
                alt={activeOrganization?.organization_name || "Logo da empresa"}
                className="h-full w-full object-contain transition-all"
              />
            </div>
          ) : !collapsed ? (
            <>
              <div className={cn(
                "flex shrink-0 items-center justify-center rounded-lg bg-white/5 text-primary-light",
                collapsed ? "h-8 w-8" : "h-8 w-8",
              )}>
                <Building2 size={16} />
              </div>
              {!collapsed && (
                <span className="max-w-[140px] truncate text-sm font-black text-white">
                  {activeOrganization?.organization_name || "Empresa"}
                </span>
              )}
            </>
          ) : null}
        </div>

        {canCollapse && (
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? "Expandir menu" : "Recuar menu"}
            aria-label={collapsed ? "Expandir menu lateral" : "Recuar menu lateral"}
            className={cn(
              "flex items-center justify-center rounded-lg text-white/45 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-light",
              collapsed ? "absolute bottom-1 h-6 w-8" : "absolute right-2 h-8 w-8",
            )}
          >
            {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <nav ref={navIndicator.containerRef} aria-label="Menu principal" className="relative py-3">
          <SlidingIndicator
            rect={navIndicator.rect}
            ready={navIndicator.ready}
            axis="y"
            className="border-l-[4px] border-[var(--admin-menu-active-marker)] bg-[#1c3153] dark:bg-[#223553]"
          />
          {(principalSectionItems.length > 0) && (
            <div className="space-y-1.5">
              {!collapsed && (
                <div className="px-6 pb-1 pt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white/55">
                  Principal
                </div>
              )}
              {principalSectionItems.map(renderMainItem)}
            </div>
          )}

          {serviceItems.length > 0 && (
            <div className="space-y-1.5">
              {sectionHeader("Atendimento")}
              {sortUnionSection(serviceItems).map(renderMainItem)}
            </div>
          )}

          {communicationItems.length > 0 && (
            <div className="space-y-1.5">
              {sectionHeader("Comunicação")}
              {sortUnionSection(communicationItems).map(renderMainItem)}
            </div>
          )}

          {commercialItems.length > 0 && (
            <div className="space-y-1.5">
              {sectionHeader("Comercial")}
              {sortUnionSection(commercialItems).map(renderMainItem)}
            </div>
          )}

          {(administrationSectionItems.length > 0) && (
            <div className="space-y-1.5">
              {sectionHeader("Administração")}
              {administrationSectionItems.map(renderMainItem)}
            </div>
          )}

          {canAccessPlatformSettings && (
            <div className="space-y-1.5">
              {sectionHeader("Configuração")}
              <SidebarItem
                item={{ id: "settings", label: "Dados da empresa", icon: Settings }}
                active={selectedTab === "settings"}
                collapsed={collapsed}
                onClick={() => onNavigate("settings")}
              />
            </div>
          )}

          {utilityItems.some(item => canAccessTab(item.id as AdminTab)) && (
            <div className="space-y-1.5">
              {sectionHeader("Utilidades")}
              {utilityItems.filter(item => canAccessTab(item.id as AdminTab)).map(item => (
                <SidebarItem
                  key={item.id}
                  item={item}
                  active={selectedTab === item.id}
                  collapsed={collapsed}
                  onClick={() => onNavigate(item.id as AdminTab)}
                />
              ))}
            </div>
          )}
        </nav>
      </div>

      {isArtVideoOrganization && (
        <div className={cn("shrink-0 border-t border-white/5", collapsed ? "px-3 py-3" : "px-3 pb-3 pt-2")}>
          <button
            type="button"
            onClick={onBackToSite}
            title={collapsed ? "Ver site público" : undefined}
            aria-label={collapsed ? "Ver site público" : undefined}
            className={cn(
              "flex w-full items-center rounded-lg text-white/40 transition-all hover:bg-white/5 hover:text-white/70",
              collapsed ? "justify-center px-0 py-2.5" : "gap-3 px-3 py-2.5 text-sm",
            )}
          >
            <ArrowLeft size={collapsed ? 18 : 16} className="shrink-0" />
            {!collapsed && <span>Ver site público</span>}
          </button>
        </div>
      )}
    </div>
  );
}
