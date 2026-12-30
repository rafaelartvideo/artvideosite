import { lazy, Suspense, useState } from "react";
import { InternalChat } from "@/features/internal-chat/presentation/InternalChat";
import { useNavigate } from "react-router";
import {
  ArrowLeft,
  Bell,
  ChevronDown,
  CircleHelp,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  ListTodo,
  Mail,
  Menu,
  Moon,
  Printer,
  Settings,
  ScrollText,
  Sun,
  X,
} from "lucide-react";
import { useMediaUrl } from "@/shared/application/useMediaUrl";
import { AutoFitLogo } from "@/shared/ui/media/AutoFitLogo";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { changeAdminPassword } from "@/features/auth/infrastructure/auth.repository";
import { AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { cn } from "@/shared/domain/formatters";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { listMyAcceptedOrganizationTerms, type AcceptedOrganizationTerm } from "@/features/terms/infrastructure/terms.repository";
import { FormattedTermContent } from "@/features/terms/presentation/TermsAcceptanceGate";
import { WorkItemsHeaderBadge, WorkItemsHeaderDialog, useWorkItemsHeader } from "@/features/work-items/presentation/WorkItemsHeaderShortcut";
import type { OrganizationAccess } from "@/lib/organization.types";
import type { AdminPageState } from "../domain/admin.types";
import { useAdminTheme } from "./AdminLayout";
import { useAdminNotifications } from "@/features/notifications/application/useAdminNotifications";
import {
  AdminNotificationPanel,
  LiveNotificationToast,
  NotificationBadge,
} from "@/features/notifications/presentation/AdminNotifications";
import type { AdminNotification } from "@/features/notifications/infrastructure/notifications.repository";
import { UniMark } from "@/features/union-ai/presentation/UniBrand";

const QuickPrintDialog = lazy(() => import("@/features/print-center/presentation/PrintCenterPage").then(({QuickPrintDialog})=>({default:QuickPrintDialog})));

type AdminHeaderProps = {
  page: AdminPageState;
  sidebarOpen: boolean;
  activeOrganizationId?: string | null;
  activeOrganizationName?: string | null;
  organizations: OrganizationAccess[];
  userId?: string | null;
  userName: string;
  username: string;
  roleName: string;
  canViewPlanUsage: boolean;
  canQuickPrint?: boolean;
  /** Presente só quando o Uni está contratado e o usuário pode utilizá-lo. */
  onOpenUni?: () => void;
  onOrganizationChange: (organizationId: string) => void | Promise<void>;
  onSignOut: () => void | Promise<void>;
  onToggleSidebar: () => void;
};

type HeaderMenu = "help" | "notifications" | "settings" | "profile" | null;

function normalizeBreadcrumb(breadcrumb: string, title: string) {
  const parts = String(breadcrumb || "")
    .split(">")
    .map(part => part.trim())
    .filter(Boolean);
  const normalizedTitle = String(title || "").trim().toLocaleLowerCase("pt-BR");

  while (parts.length > 0) {
    const lastPart = parts[parts.length - 1].toLocaleLowerCase("pt-BR");
    const redundant = lastPart === normalizedTitle
      || normalizedTitle.startsWith(`${lastPart} `)
      || lastPart.startsWith(`${normalizedTitle} `);
    if (!redundant) break;
    parts.pop();
  }

  return parts.join(" > ");
}

function firstName(name: string) {
  return String(name || "Usuário").trim().split(/\s+/)[0] || "Usuário";
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Bom dia";
  if (hour < 18) return "Boa tarde";
  return "Boa noite";
}

function HeaderAction({
  label,
  active,
  children,
  onClick,
}: {
  label: string;
  active?: boolean;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className={cn(
      "relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
      active
        ? "border-primary/15 bg-primary/8 text-primary"
        : "border-transparent text-muted-foreground hover:text-primary",
    )}
  >
    {children}
  </button>;
}

function ThemeToggle({
  theme,
  onChange,
  compact = false,
}: {
  theme: "light" | "dark";
  onChange: (theme: "light" | "dark") => void;
  compact?: boolean;
}) {
  const dark = theme === "dark";
  const circleSize = compact ? "h-6 w-6" : "h-7 w-7";
  return <button
    type="button"
    role="switch"
    aria-checked={dark}
    aria-label={dark ? "Ativar tema claro" : "Ativar tema escuro"}
    title={dark ? "Tema escuro" : "Tema claro"}
    onClick={() => onChange(dark ? "light" : "dark")}
    className={cn(
      "relative inline-flex shrink-0 items-center rounded-full border border-border bg-muted/80 shadow-inner motion-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
      compact ? "h-8 w-[62px]" : "h-9 w-[68px]",
    )}
  >
    <span
      aria-hidden="true"
      className={cn(
        "absolute left-1 top-1 rounded-full border border-border/70 bg-card shadow-sm motion-state",
        circleSize,
        dark ? (compact ? "translate-x-[30px]" : "translate-x-[32px]") : "translate-x-0",
      )}
    />
    <span
      aria-hidden="true"
      className={cn(
        "absolute left-1 top-1 z-10 flex items-center justify-center motion-state",
        circleSize,
        !dark ? "text-primary" : "text-muted-foreground",
      )}
    >
      <Sun size={compact ? 14 : 15} strokeWidth={2.1} />
    </span>
    <span
      aria-hidden="true"
      className={cn(
        "absolute right-1 top-1 z-10 flex items-center justify-center motion-state",
        circleSize,
        dark ? "text-primary" : "text-muted-foreground",
      )}
    >
      <Moon size={compact ? 14 : 15} strokeWidth={2.1} />
    </span>
  </button>;
}

function HeaderDropdown({
  title,
  children,
  align = "left",
  width = "w-[260px]",
}: {
  title: string;
  children: React.ReactNode;
  align?: "left" | "right";
  width?: string;
}) {
  return <div className={cn(
    "absolute top-[calc(100%+7px)] z-[80] overflow-hidden rounded-lg border border-border bg-card",
    width,
    align === "right" ? "right-0" : "left-0",
  )}>
    <div className="border-b border-border px-3.5 py-2.5">
      <p className="text-[11px] font-black uppercase tracking-[0.1em] text-foreground">{title}</p>
    </div>
    {children}
  </div>;
}

function PasswordInput({
  label,
  value,
  onChange,
  visible,
  onToggle,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  visible: boolean;
  onToggle: () => void;
  autoComplete: string;
}) {
  return <label className="block">
    <span className="mb-1.5 block text-xs font-bold text-foreground">{label}</span>
    <div className="relative">
      <input
        type={visible ? "text" : "password"}
        value={value}
        onChange={event => onChange(event.target.value)}
        autoComplete={autoComplete}
        className="h-11 w-full rounded-lg border border-border bg-card px-3 pr-11 text-sm text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/10"
      />
      <button
        type="button"
        onClick={onToggle}
        aria-label={visible ? `Ocultar ${label.toLowerCase()}` : `Mostrar ${label.toLowerCase()}`}
        className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-primary"
      >
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  </label>;
}

export function AdminHeader({
  page,
  sidebarOpen,
  activeOrganizationId,
  activeOrganizationName,
  organizations,
  userId,
  userName,
  username,
  roleName,
  canViewPlanUsage,
  canQuickPrint,
  onOpenUni,
  onOrganizationChange,
  onSignOut,
  onToggleSidebar,
}: AdminHeaderProps) {
  const { theme, setTheme } = useAdminTheme();
  const navigate = useNavigate();
  const notifications = useAdminNotifications(activeOrganizationId, userId);
  const workItemsHeader = useWorkItemsHeader(activeOrganizationId, userId);
  const [quickPrintOrg,setQuickPrintOrg]=useState<string|null>(null);
  const [openMenu, setOpenMenu] = useState<HeaderMenu>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [termsMenuOpen, setTermsMenuOpen] = useState(false);
  const [accountTerms, setAccountTerms] = useState<AcceptedOrganizationTerm[]>([]);
  const [termsLoading, setTermsLoading] = useState(false);
  const [termsError, setTermsError] = useState("");
  const [viewingTerm, setViewingTerm] = useState<AcceptedOrganizationTerm | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");
  const [switchingOrganization, setSwitchingOrganization] = useState(false);

  const parentBreadcrumb = page ? normalizeBreadcrumb(page.breadcrumb, page.title) : "";
  const brandingQuery = useCompanySettingsQuery(activeOrganizationId);
  const companyLogoMediaId = brandingQuery.data?.company_menu_logo_media_id || null;
  const { url: companyLogoUrl } = useMediaUrl(companyLogoMediaId);
  const userFirstName = firstName(userName);
  const userInitial = userFirstName.slice(0, 1).toUpperCase();
  const switchableOrganizations = organizations.filter(organization => organization.is_direct_member);

  const toggleMenu = (menu: Exclude<HeaderMenu, null>) => {
    setOpenMenu(current => current === menu ? null : menu);
  };

  const toggleAccountTerms = async () => {
    if (termsMenuOpen) { setTermsMenuOpen(false); return; }
    setTermsMenuOpen(true);
    setTermsError("");
    if (!activeOrganizationId || !userId) { setAccountTerms([]); return; }
    setTermsLoading(true);
    try {
      const membership = organizations.find(item => item.organization_id === activeOrganizationId);
      const isPartnerOwner = membership?.is_owner === true && membership.organization_type === "partner";
      const acceptedTerms = await listMyAcceptedOrganizationTerms(activeOrganizationId, userId);
      setAccountTerms(acceptedTerms.filter(item => item.term_type === "responsibility" || isPartnerOwner));
    } catch (error) {
      setTermsError(systemErrorMessage(error, "Não foi possível carregar seus termos."));
    } finally {
      setTermsLoading(false);
    }
  };

  const openNotification = async (notification: AdminNotification) => {
    try {
      await notifications.markRead(notification);
    } catch (error) {
      console.error("Não foi possível marcar a notificação como lida:", error);
    } finally {
      notifications.dismissLiveNotification();
      setOpenMenu(null);
      if (notification.route) navigate(notification.route);
    }
  };

  const closePasswordModal = () => {
    if (passwordSaving) return;
    setPasswordOpen(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordError("");
    setPasswordSuccess("");
    setShowCurrentPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
  };

  const submitPassword = async () => {
    setPasswordError("");
    setPasswordSuccess("");
    if (!currentPassword) {
      setPasswordError("Informe sua senha atual.");
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError("A nova senha deve ter pelo menos 8 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("A confirmação da nova senha não confere.");
      return;
    }
    if (!username) {
      setPasswordError("Não foi possível identificar seu usuário.");
      return;
    }

    setPasswordSaving(true);
    const result = await changeAdminPassword(username, currentPassword, newPassword);
    setPasswordSaving(false);

    if (result === "changed") {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSuccess("Senha alterada com sucesso.");
      return;
    }
    if (result === "invalid_credentials") {
      setPasswordError("A senha atual informada está incorreta.");
      return;
    }
    if (result === "weak_password") {
      setPasswordError("A nova senha não atende aos requisitos de segurança.");
      return;
    }
    if (result === "inactive_user") {
      setPasswordError("Este usuário está inativo.");
      return;
    }
    setPasswordError("Não foi possível alterar a senha. Tente novamente.");
  };

  const changeOrganization = async (organizationId: string) => {
    if (!organizationId || organizationId === activeOrganizationId || switchingOrganization) return;
    setSwitchingOrganization(true);
    try {
      await onOrganizationChange(organizationId);
      setOpenMenu(null);
      setTermsMenuOpen(false);
      setAccountTerms([]);
      setViewingTerm(null);
    } finally {
      setSwitchingOrganization(false);
    }
  };

  const helpMenu = <div className="space-y-1 p-2">
    <p className="px-2.5 pb-1 pt-1 text-xs leading-5 text-muted-foreground">
      Fale com a equipe de suporte da Union World.
    </p>
    <a
      href="https://wa.me/551142901575"
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => setOpenMenu(null)}
      className="flex items-center gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
    >
      <WhatsAppBrandIcon size={19} className="shrink-0 text-[#25D366]" />
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground">WhatsApp</span>
        <span className="block text-xs text-muted-foreground">(11) 4290-1575</span>
      </span>
    </a>
    <a
      href="mailto:sac@unionworld.com.br"
      onClick={() => setOpenMenu(null)}
      className="flex items-center gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
    >
      <Mail size={19} className="shrink-0 text-primary-light" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground">E-mail</span>
        <span className="block break-all text-xs text-muted-foreground">sac@unionworld.com.br</span>
      </span>
    </a>
  </div>;

  const settingsMenu = <div className="p-2">
    <button
      type="button"
      onClick={() => setOpenMenu("help")}
      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted md:hidden"
    >
      <CircleHelp size={16} className="text-muted-foreground" />
      Central de ajuda
    </button>
    {canViewPlanUsage && <button
      type="button"
      onClick={() => {
        setOpenMenu(null);
        navigate("/admin/plan-usage");
      }}
      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted"
    >
      <CreditCard size={16} className="text-muted-foreground" />
      Plano e uso
    </button>}
    <button
      type="button"
      onClick={() => {
        setOpenMenu(null);
        setPasswordError("");
        setPasswordSuccess("");
        setPasswordOpen(true);
      }}
      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted"
    >
      <KeyRound size={16} className="text-muted-foreground" />
      Alterar senha
    </button>
  </div>;

  const profileMenu = <div>
    <div className="border-b border-border px-3.5 py-3">
      <p className="truncate text-sm font-bold text-foreground">{userName}</p>
      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{roleName}</p>
    </div>
    {switchableOrganizations.length > 0 && <div className="border-b border-border px-3.5 py-3">
      <label htmlFor="header-active-organization" className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.1em] text-muted-foreground">Empresa ativa</label>
      <div className="relative">
        <select
          id="header-active-organization"
          value={activeOrganizationId || ""}
          disabled={switchingOrganization}
          onChange={event => void changeOrganization(event.target.value)}
          className="h-9 w-full appearance-none rounded-md border border-border bg-card pl-2.5 pr-8 text-xs font-bold text-foreground outline-none focus:border-primary"
        >
          {switchableOrganizations.map(organization => (
            <option key={organization.organization_id} value={organization.organization_id}>
              {organization.organization_name}
            </option>
          ))}
        </select>
        <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
      </div>
    </div>}
    <div className="p-2">
      <button type="button" onClick={() => void toggleAccountTerms()}
        aria-expanded={termsMenuOpen}
        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted">
        <ScrollText size={15} className="text-muted-foreground" /> Termos
        <ChevronDown size={14} className={cn("ml-auto transition-transform", termsMenuOpen && "rotate-180")} />
      </button>
      {termsMenuOpen && <div className="mb-2 ml-4 space-y-1 border-l border-border pl-3">
        {termsLoading && <p className="px-2 py-2 text-xs text-muted-foreground">Carregando termos...</p>}
        {termsError && <p role="alert" className="px-2 py-2 text-xs text-red-600">{termsError}</p>}
        {!termsLoading && !termsError && !accountTerms.length && <p className="px-2 py-2 text-xs text-muted-foreground">Nenhum termo aceito encontrado.</p>}
        {!termsLoading && accountTerms.map(term => <button key={term.id} type="button"
          onClick={() => { setViewingTerm(term); setOpenMenu(null); setTermsMenuOpen(false); }}
          className="w-full rounded-md px-2.5 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted">
          {term.term_type === "usage" ? "Termos de uso" : "Termos de responsabilidade"}
        </button>)}
      </div>}
      <button
        type="button"
        onClick={() => { setOpenMenu(null); void onSignOut(); }}
        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm font-semibold text-red-600 transition-colors hover:bg-red-50"
      >
        <LogOut size={15} /> Sair
      </button>
    </div>
  </div>;

  const notificationPanel = <AdminNotificationPanel
    notifications={notifications.notifications}
    unreadCount={notifications.unreadCount}
    loading={notifications.isLoading}
    onOpen={notification => void openNotification(notification)}
    onMarkAllRead={() => void notifications.markAllRead()}
    onDismiss={notification => void notifications.dismiss(notification)}
    onDismissAll={() => void notifications.dismissAll()}
  />;

  return (
    <>
      {openMenu && <button type="button" aria-label="Fechar menu do cabeçalho" className="fixed inset-0 z-[59] cursor-default bg-transparent" onClick={() => setOpenMenu(null)} />}

      <LiveNotificationToast
        notification={notifications.liveNotification}
        onOpen={notification => void openNotification(notification)}
        onDismiss={notifications.dismissLiveNotification}
      />

      <header className="relative z-[60] shrink-0 border-b border-border bg-card">
        <div className="hidden h-16 min-w-0 items-center justify-between gap-4 px-4 md:flex lg:px-6">
          <div className="flex min-w-0 items-center gap-0.5">
            <div className="relative">
              <HeaderAction label="Ajuda" active={openMenu === "help"} onClick={() => toggleMenu("help")}>
                <CircleHelp size={17} strokeWidth={2} />
              </HeaderAction>
              {openMenu === "help" && <HeaderDropdown title="Central de ajuda" width="w-[300px]">
                {helpMenu}
              </HeaderDropdown>}
            </div>

            <span id="internal-chat-desktop" className="inline-flex shrink-0" />
            <span id="pbx-connection-desktop" className="inline-flex shrink-0" />
            {onOpenUni && <HeaderAction label="Uni" onClick={()=>{setOpenMenu(null);onOpenUni();}}><UniMark size={17}/></HeaderAction>}
            {canQuickPrint && activeOrganizationId && <HeaderAction label="Impressão rápida" active={quickPrintOrg===activeOrganizationId} onClick={()=>{setOpenMenu(null);setQuickPrintOrg(activeOrganizationId);}}><Printer size={17}/></HeaderAction>}
            <div className="relative">
              <HeaderAction label="Notificações" active={openMenu === "notifications"} onClick={() => toggleMenu("notifications")}>
                <Bell size={17} strokeWidth={2} />
                <NotificationBadge count={notifications.unreadCount} />
              </HeaderAction>
              {openMenu === "notifications" && <div className="absolute left-0 top-[calc(100%+7px)] z-[80] w-[390px] overflow-hidden rounded-xl border border-border bg-card shadow-xl">
                {notificationPanel}
              </div>}
            </div>

            {workItemsHeader.canView && <div className="relative">
              <HeaderAction label="Compromissos e Tarefas" active={workItemsHeader.panelOpen}
                onClick={() => { setOpenMenu(null); workItemsHeader.setPanelOpen(true); }}>
                <ListTodo size={17} strokeWidth={2} />
                <WorkItemsHeaderBadge count={workItemsHeader.count} tone={workItemsHeader.badgeTone} />
              </HeaderAction>
            </div>}

            <div className="relative">
              <HeaderAction label="Configurações" active={openMenu === "settings"} onClick={() => toggleMenu("settings")}>
                <Settings size={17} strokeWidth={2} />
              </HeaderAction>
              {openMenu === "settings" && <HeaderDropdown title="Configurações" width="w-[245px]">
                {settingsMenu}
              </HeaderDropdown>}
            </div>

            <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />

            <ThemeToggle theme={theme} onChange={setTheme} />
          </div>

          <div className="flex flex-1" />

          <div className="relative flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => toggleMenu("profile")}
              aria-expanded={openMenu === "profile"}
              className="flex min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              <div className="hidden min-w-0 text-right lg:block">
                <p className="truncate text-[13px] leading-4 text-muted-foreground">{greeting()}, <strong className="font-bold text-foreground">{userFirstName}</strong></p>
                <p className="mt-0.5 max-w-[190px] truncate text-[10px] font-semibold text-muted-foreground">{activeOrganizationName || roleName}</p>
              </div>
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-primary/15 bg-primary-soft text-xs font-black text-primary">
                {userInitial}
              </div>
              <ChevronDown size={13} className={cn("text-muted-foreground transition-transform", openMenu === "profile" && "rotate-180")} />
            </button>
            {openMenu === "profile" && <HeaderDropdown title="Minha conta" align="right" width="w-[270px]">{profileMenu}</HeaderDropdown>}
          </div>
        </div>

        <div className="grid h-16 grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-2 px-3 pt-[env(safe-area-inset-top)] md:hidden">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-expanded={sidebarOpen}
            aria-label={sidebarOpen ? "Fechar menu" : "Abrir menu"}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-light"
          >
            {sidebarOpen ? <X size={18} /> : <Menu size={19} />}
          </button>

          <div className="pointer-events-none flex min-w-0 items-center justify-center overflow-hidden">
            {companyLogoUrl ? (
              <AutoFitLogo src={companyLogoUrl} alt={activeOrganizationName || "Logo da empresa"} className="h-8 w-full max-w-[clamp(72px,24vw,118px)] object-contain" />
            ) : (
              <span className="max-w-full truncate px-1 text-xs font-black text-foreground">{activeOrganizationName || "Empresa"}</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0">
            <span id="internal-chat-mobile" className="inline-flex shrink-0" />
            <span id="pbx-connection-mobile" className="inline-flex shrink-0" />
            {onOpenUni && <HeaderAction label="Uni" onClick={()=>{setOpenMenu(null);onOpenUni();}}><UniMark size={16}/></HeaderAction>}
            {canQuickPrint && activeOrganizationId && <HeaderAction label="Impressão rápida" active={quickPrintOrg===activeOrganizationId} onClick={()=>{setOpenMenu(null);setQuickPrintOrg(activeOrganizationId);}}><Printer size={16}/></HeaderAction>}
            <HeaderAction label="Notificações" active={openMenu === "notifications"} onClick={() => toggleMenu("notifications")}>
              <Bell size={16} />
              <NotificationBadge count={notifications.unreadCount} />
            </HeaderAction>
            {workItemsHeader.canView && <HeaderAction label="Compromissos e Tarefas" active={workItemsHeader.panelOpen}
              onClick={() => { setOpenMenu(null); workItemsHeader.setPanelOpen(true); }}>
              <ListTodo size={16} />
              <WorkItemsHeaderBadge count={workItemsHeader.count} tone={workItemsHeader.badgeTone} />
            </HeaderAction>}
            <HeaderAction label="Configurações" active={openMenu === "settings"} onClick={() => toggleMenu("settings")}><Settings size={16} /></HeaderAction>
            <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
            <ThemeToggle theme={theme} onChange={setTheme} compact />
            <button type="button" onClick={() => toggleMenu("profile")} aria-label="Minha conta" className="flex h-8 w-8 items-center justify-center rounded-full border border-primary/15 bg-primary-soft text-[11px] font-black text-primary">{userInitial}</button>
          </div>

          {openMenu === "notifications" && <div className="absolute right-3 top-[calc(100%+6px)] z-[80] w-[min(390px,calc(100vw-24px))] overflow-hidden rounded-xl border border-border bg-card shadow-xl">
            {notificationPanel}
          </div>}
          {openMenu === "settings" && <div className="absolute right-3 top-[calc(100%+6px)] z-[80] w-[min(260px,calc(100vw-24px))] rounded-lg border border-border bg-card">{settingsMenu}</div>}
          {openMenu === "help" && <div className="absolute right-3 top-[calc(100%+6px)] z-[80] w-[min(300px,calc(100vw-24px))] overflow-hidden rounded-lg border border-border bg-card">
            <div className="border-b border-border px-3.5 py-2.5">
              <p className="text-[11px] font-black uppercase tracking-[0.1em] text-foreground">Central de ajuda</p>
            </div>
            {helpMenu}
          </div>}
          {openMenu === "profile" && <div className="absolute right-3 top-[calc(100%+6px)] z-[80] w-[min(280px,calc(100vw-24px))] rounded-lg border border-border bg-card">{profileMenu}</div>}
        </div>
      </header>

      {page && (
        <header className="relative z-30 hidden min-w-0 shrink-0 border-b border-border bg-card px-6 py-3 md:block">
          <div className="flex min-h-6 min-w-0 items-center gap-2 text-muted-foreground">
            {parentBreadcrumb && <>
              <button
                type="button"
                onClick={page.onBack}
                className="inline-flex min-w-0 max-w-[380px] items-center gap-1.5 text-[11px] font-medium leading-5 transition-colors hover:text-primary"
                title={parentBreadcrumb}
              >
                <ArrowLeft size={15} className="shrink-0" strokeWidth={2.1} />
                <span className="truncate">{parentBreadcrumb}</span>
              </button>
              <span aria-hidden="true" className="shrink-0 text-[11px] leading-5">&gt;</span>
            </>}
            <span
              className="min-w-0 truncate text-[13px] font-semibold leading-5 text-foreground underline decoration-current underline-offset-4"
              title={page.title}
            >
              {page.title}
            </span>
          </div>
        </header>
      )}

      <InternalChat />
      <WorkItemsHeaderDialog controller={workItemsHeader} />
       {canQuickPrint && activeOrganizationId && quickPrintOrg===activeOrganizationId && <Suspense fallback={null}><QuickPrintDialog key={activeOrganizationId} onClose={()=>setQuickPrintOrg(null)}/></Suspense>}

      <AdminDialog open={Boolean(viewingTerm)} onClose={() => setViewingTerm(null)}
        title={viewingTerm?.title || "Termos"}
        description={viewingTerm ? `Aceito em ${new Date(viewingTerm.accepted_at).toLocaleString("pt-BR")} · versão ${viewingTerm.accepted_version}` : ""}
        className="max-w-3xl" footer={<div className="flex justify-end">
          <BtnSecondary onClick={() => setViewingTerm(null)}>Fechar</BtnSecondary>
        </div>}>
        {viewingTerm && <div className="max-h-[65vh] space-y-3 overflow-y-auto">
          {viewingTerm.version !== viewingTerm.accepted_version &&
            <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              O termo foi alterado após seu aceite. O texto abaixo é o conteúdo atual (versão {viewingTerm.version}),
              não uma cópia arquivada da versão {viewingTerm.accepted_version}.
            </p>}
          <FormattedTermContent content={viewingTerm.content} />
        </div>}
      </AdminDialog>

      <AdminDialog
        open={passwordOpen}
        onClose={closePasswordModal}
        title="Alterar senha"
        description="Confirme sua senha atual e informe a nova senha."
        className="max-w-md"
        footer={<div className="flex justify-end gap-2">
          <BtnSecondary onClick={closePasswordModal} disabled={passwordSaving}>Cancelar</BtnSecondary>
          <BtnPrimary onClick={() => void submitPassword()} loading={passwordSaving} loadingText="Alterando...">Alterar senha</BtnPrimary>
        </div>}
      >
        <div className="space-y-4">
          {passwordError && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-semibold text-red-700">{passwordError}</div>}
          {passwordSuccess && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-700">{passwordSuccess}</div>}
          <PasswordInput label="Senha atual" value={currentPassword} onChange={setCurrentPassword} visible={showCurrentPassword} onToggle={() => setShowCurrentPassword(value => !value)} autoComplete="current-password" />
          <PasswordInput label="Nova senha" value={newPassword} onChange={setNewPassword} visible={showNewPassword} onToggle={() => setShowNewPassword(value => !value)} autoComplete="new-password" />
          <PasswordInput label="Confirmar nova senha" value={confirmPassword} onChange={setConfirmPassword} visible={showConfirmPassword} onToggle={() => setShowConfirmPassword(value => !value)} autoComplete="new-password" />
          <p className="text-[11px] leading-5 text-muted-foreground">A nova senha deve ter pelo menos 8 caracteres.</p>
        </div>
      </AdminDialog>
    </>
  );
}
