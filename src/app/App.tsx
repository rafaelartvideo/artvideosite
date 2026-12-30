import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { LoaderCircle } from "lucide-react";
import { CustomerAccountLoading } from "@/features/customer-account/presentation/CustomerAccountLoading";
import { CustomerAccountPage } from "@/features/customer-account/presentation/CustomerAccountPage";
const CustomerAccessActivatePage = lazy(() => import("@/features/customer-account/presentation/CustomerAccessActivatePage").then(m=>({ default:m.CustomerAccessActivatePage })));
import { AuthProvider, useAuth } from "@/lib/auth";
import type { PublicPage as Page } from "@/features/public-shell/domain/navigation";
// A estrutura completa do site público não entra no bundle inicial do CRM.
const PublicShell = lazy(() => import("@/features/public-shell/presentation/PublicShell").then(({ PublicShell }) => ({ default: PublicShell })));
import { QueryRealtimeSync } from "@/infrastructure/query/QueryRealtimeSync";
import { OrderIntakeRealtime } from "@/features/orders/intake/OrderIntakeRealtime";
import { LocalPerformanceObserver } from "@/infrastructure/query/LocalPerformanceObserver";
import { AdminCodeWarmup } from "@/features/admin-shell/application/AdminCodeWarmup";
import { LocalPerformancePanel } from "@/infrastructure/query/LocalPerformancePanel";
import { AdminPanelLoader } from "@/shared/ui/admin/AdminPanelLoader";
import { AdminDialogManagerProvider } from "@/shared/ui/admin/AdminDialogManager";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";

declare const __APP_TARGET__: "site" | "crm" | "combined";
declare const __PUBLIC_SITE_URL__: string;

const APP_TARGET = __APP_TARGET__;
const DRIVER_HOST = window.location.hostname === "motorista.unionworld.com.br" && APP_TARGET !== "site";
// Union World Comandas: produto à parte, com login e empresa em comum com o CRM.
const COMANDAS_HOST = window.location.hostname === "comandas.unionworld.com.br" && APP_TARGET !== "site";
const isComandasPath = (pathname: string) => COMANDAS_HOST || /^\/comandas(\/|$)/.test(pathname);
const ComandasApp = lazy(() => import("@/features/comandas/presentation/ComandasApp").then(m => ({ default: m.ComandasApp })));
const PublicComandaPage = lazy(() => import("@/features/comandas/presentation/PublicComandaPage").then(m => ({ default: m.PublicComandaPage })));
const PUBLIC_SITE_URL = __PUBLIC_SITE_URL__.replace(/\/+$/, "");

// Catálogo interno do Design System: existe só em desenvolvimento. Em produção
// import.meta.env.DEV vira `false` e o chunk inteiro é eliminado do build.
const DesignSystemCatalog = import.meta.env.DEV
  ? lazy(() => import("@/features/design-system/presentation/DesignSystemCatalog"))
  : null;
const DesignSystemShellPreview = import.meta.env.DEV
  ? lazy(() => import("@/features/design-system/presentation/DesignSystemShellPreview"))
  : null;
const DriverPortal = lazy(() => import("@/features/field-tracking/presentation/DriverPortal").then(m=>({default:m.DriverPortal})));
const DriverTermsGate = lazy(() => import("@/features/terms/presentation/TermsAcceptanceGate").then(m=>({default:m.TermsAcceptanceGate})));
const AdminLogin = lazy(() =>
  import("@/features/auth/presentation/AdminLogin").then(({ AdminLogin }) => ({ default: AdminLogin })),
);
const AdminDashboard = lazy(() =>
  import("@/app/Admin").then(({ AdminDashboard }) => ({ default: AdminDashboard })),
);
const DetachedWhatsAppOrderPage = lazy(() =>
  import("@/features/whatsapp-channels/presentation/DetachedWhatsAppOrderPage")
    .then(({ DetachedWhatsAppOrderPage }) => ({ default: DetachedWhatsAppOrderPage })),
);
const UniWindowPage = lazy(() =>
  import("@/features/union-ai/presentation/UniWindowPage").then(({ UniWindowPage }) => ({ default: UniWindowPage })),
);
const HomePage = lazy(() => import("@/features/home/presentation/HomePage").then(module => ({ default: module.HomePage })));
const ServicesPage = lazy(() => import("@/features/public-services/presentation/ServicesPage").then(module => ({ default: module.ServicesPage })));
const ServiceDetailPage = lazy(() => import("@/features/public-services/presentation/ServiceDetailPage").then(module => ({ default: module.ServiceDetailPage })));
const StorePage = lazy(() => import("@/features/public-store/presentation/StorePage").then(module => ({ default: module.StorePage })));
const ProductDetailPage = lazy(() => import("@/features/public-store/presentation/ProductDetailPage").then(module => ({ default: module.ProductDetailPage })));
const StoreCheckoutPage = lazy(() => import("@/features/public-store/presentation/StoreCheckoutPage").then(module => ({ default: module.StoreCheckoutPage })));
const StoreCartPage = lazy(() => import("@/features/public-store/presentation/StoreCartPage").then(module => ({ default: module.StoreCartPage })));
const AboutPage = lazy(() => import("@/features/institutional/presentation/AboutPage").then(module => ({ default: module.AboutPage })));
const PrivacyPolicyPage = lazy(() => import("@/features/institutional/presentation/PrivacyAndRightsPages").then(module => ({ default: module.PrivacyPolicyPage })));
const DataDeletionPage = lazy(() => import("@/features/institutional/presentation/PrivacyAndRightsPages").then(module => ({ default: module.DataDeletionPage })));
const UnsubscribePage = lazy(() => import("@/features/institutional/presentation/PrivacyAndRightsPages").then(module => ({ default: module.UnsubscribePage })));
const ContactPage = lazy(() => import("@/features/contact-public/presentation/ContactPage").then(module => ({ default: module.ContactPage })));
const TechnicalAssistancePage = lazy(() => import("@/features/technical-assistance/presentation/TechnicalAssistancePage").then(module => ({ default: module.TechnicalAssistancePage })));
const ServiceTrackingSection = lazy(() => import("@/features/service-tracking/presentation/ServiceTrackingSection").then(module => ({ default: module.ServiceTrackingSection })));
const PublicQuotePage = lazy(() => import("@/features/public-quotes/presentation/PublicQuotePage").then(module => ({ default: module.PublicQuotePage })));

const PublicOrderIntakePage = lazy(() => import("@/features/orders/intake/PublicOrderIntakePage").then(m => ({ default: m.PublicOrderIntakePage })));
const MobileDeviceCapturePage = lazy(() => import("@/features/device-capture/presentation/MobileDeviceCapturePage").then(module => ({ default: module.MobileDeviceCapturePage })));
const MobileOrderEditPage = lazy(() => import("@/features/device-capture/presentation/MobileOrderEditPage").then(module => ({ default: module.MobileOrderEditPage })));
const MobileOrderChecklistPage = lazy(() => import("@/features/checklists/presentation/MobileOrderChecklistPage").then(module => ({ default: module.MobileOrderChecklistPage })));
const PublicDocumentSignaturePage = lazy(() => import("@/features/document-signature-public/presentation/PublicDocumentSignaturePage").then(module => ({ default: module.PublicDocumentSignaturePage })));
const PublicDocumentVerificationPage = lazy(() => import("@/features/document-signature-public/presentation/PublicDocumentVerificationPage").then(module => ({ default: module.PublicDocumentVerificationPage })));
const PublicSalesProposalApprovalPage = lazy(() => import("@/features/sales/presentation/PublicSalesProposalApprovalPage").then(module => ({ default:module.PublicSalesProposalApprovalPage })));
const FieldTrackerDevicePage = lazy(() => import("@/features/field-tracking/presentation/FieldTrackerDevicePage").then(module => ({ default: module.FieldTrackerDevicePage })));
const MarketplaceHomePage = lazy(() => import("@/features/marketplace/presentation/MarketplaceHomePage").then(module => ({ default: module.MarketplaceHomePage })));

const PUBLIC_PAGE_PATHS: Record<Page, string> = {
  home: "/",
  loja: "/loja",
  produto: "/loja",
  servicos: "/servicos",
  servico: "/servicos",
  sobre: "/sobre",
  contato: "/contato",
  orcamento: "/orcamento",
  assistencia: "/assistencia",
};

// Este indicador permanece montado entre o carregamento do chunk, catálogo e imagens.
function CartPageLoading() {
  return <div role="status" aria-live="polite" aria-busy="true" className="fixed inset-0 z-[90] flex min-h-dvh flex-col items-center justify-center gap-4 bg-white text-sm font-semibold text-[#53647b]">
    <LoaderCircle size={34} className="animate-spin text-[#1032dc]" />
    <span>Carregando seu carrinho...</span>
  </div>;
}

function PublicPageFallback({ withinShell = false }: { withinShell?: boolean }) {
  const { pathname } = useLocation();
  if (pathname === "/minha-conta") return <CustomerAccountLoading/>;
  if (pathname.startsWith("/checkout/")) {
    return <div role="status" aria-live="polite" className="flex min-h-[75vh] flex-col items-center justify-center gap-4 bg-white px-4 text-center text-sm font-semibold text-[#53647b]">
      <LoaderCircle size={34} className="animate-spin text-[var(--art-primary)]" />
      <span>Preparando seu pedido...</span>
    </div>;
  }
  const home = pathname === "/" || pathname === "/acompanhar-pedido";
  return <div role="status" aria-label={home ? "Preparando página inicial" : "Carregando conteúdo"} aria-busy="true" className="min-h-[55vh] bg-white">
    {!withinShell && <div className="h-[76px] bg-gradient-to-r from-[#102c60] to-[#193e78] sm:h-[84px] xl:h-[96px]"/>}
    {home ? <>
      <div className="bg-gradient-to-r from-[#08182f] via-[#0b2450] to-[#17447b]">
        <div className="mx-auto flex min-h-[390px] max-w-7xl flex-col justify-center gap-5 px-4 py-12 sm:px-6 lg:min-h-[428px] lg:px-8">
          <div className="h-10 w-full max-w-[560px] animate-pulse rounded-md bg-white/15 sm:h-12"/>
          <div className="h-4 w-full max-w-[460px] animate-pulse rounded bg-white/10"/>
          <div className="h-4 w-full max-w-[330px] animate-pulse rounded bg-white/10"/>
          <div className="mt-3 flex gap-3"><div className="h-11 w-36 animate-pulse rounded-md bg-white/20"/><div className="h-11 w-36 animate-pulse rounded-md bg-white/10"/></div>
        </div>
      </div>
      <div className="mx-auto grid max-w-7xl gap-4 px-4 py-6 sm:px-6 md:grid-cols-3 lg:px-8">
        {Array.from({length:3},(_,i)=><div key={i} className="h-36 animate-pulse rounded-lg border border-[#e8edf4] bg-[#f3f6fb]"/>)}
      </div>
      <div className="mx-auto max-w-7xl px-4 pb-6 sm:px-6 lg:px-8"><div className="h-24 animate-pulse rounded-lg bg-[#e7effb]"/></div>
    </> : <div className="mx-auto max-w-7xl space-y-5 px-4 py-8 sm:px-6 lg:px-8">
      <div className="h-5 w-44 animate-pulse rounded bg-slate-100"/>
      <div className="h-9 w-64 max-w-full animate-pulse rounded bg-slate-200"/>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({length:4},(_,i)=><div key={i} className="h-56 animate-pulse rounded-lg bg-slate-100"/>)}</div>
    </div>}
  </div>;
}

function StandaloneFallback({ text }: { text: string }) {
  return <div className="flex min-h-dvh items-center justify-center bg-[#f5f7fa]"><LoadingState text={text} /></div>;
}

function MobileOrderAccessFallback(){
  const {search}=useLocation();
  const mode=new URLSearchParams(search).get("mode");
  const label=mode==="payment-proof"?"evidências de conclusão":mode==="terminal-return"?"evidência de devolução":mode==="terminal-disposal"?"evidência de descarte":mode==="documents"?"documentos":null;
  return <div className="flex min-h-dvh items-center justify-center bg-[#f4f7fb] px-4"><LoadingState text={label?`Preparando ${label}...`:"Preparando acesso à OS..."} delayMs={0}/></div>;
}

function CaptureFallback() {
  return <StandaloneFallback text="Carregando captura..." />;
}

function AdminFallback({ progress = 12, status = "Carregando painel" }: { progress?: number; status?: string }) {
  const [delayed,setDelayed]=useState(false);
  useEffect(()=>{
    setDelayed(false);
    const id=window.setTimeout(()=>setDelayed(true),20_000);
    return()=>window.clearTimeout(id);
  },[status]);
  return <div className="relative min-h-dvh">
    <AdminPanelLoader progress={progress} status={status}/>
    {delayed && <div role="alert" className="fixed inset-x-4 bottom-10 z-[150] mx-auto max-w-sm rounded-xl border border-white/30 bg-[#102452] p-4 text-center text-sm font-semibold text-white shadow-2xl">
      <p>O carregamento está demorando mais que o esperado.</p>
      <p className="mt-1 text-xs font-normal text-white/80">A conexão pode estar instável. Sua sessão não foi encerrada.</p>
      <button type="button" onClick={()=>window.location.reload()}
        className="mt-3 rounded-lg border border-white/50 bg-white px-4 py-2 text-xs font-bold text-[#102452]">
        Tentar carregar novamente
      </button>
    </div>}
  </div>;
}

function AdminAccessMessage({
  title,
  message,
  userEmail,
  onRetry,
  onSignOut,
}: {
  title: string;
  message: string;
  userEmail?: string;
  onRetry: () => void | Promise<void>;
  onSignOut: () => void | Promise<void>;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#f5f7fa] p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#d9e1ec] bg-white p-6 text-center shadow-lg shadow-[#0d1b2e]/5 sm:p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e8eef8] text-2xl font-black text-[#0057e7]">!</div>
        <h1 className="mt-5 text-xl font-black text-[#0d1b2e]">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-[#5a6a82]">{message}</p>
        {userEmail && <p className="mt-3 truncate rounded-lg bg-[#f5f7fa] px-3 py-2 text-xs font-semibold text-[#5a6a82]">{userEmail}</p>}
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void onRetry()}
            className="h-10 rounded-xl bg-[#0057e7] px-4 text-sm font-bold text-white transition-colors hover:bg-[#0046c0]"
          >
            Tentar novamente
          </button>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="h-10 rounded-xl border border-[#d9e1ec] bg-white px-4 text-sm font-bold text-[#0d1b2e] transition-colors hover:bg-[#f5f7fa]"
          >
            Sair da conta
          </button>
        </div>
      </div>
    </div>
  );
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  // O CRM mantém o próprio container de rolagem. Não force scroll ao navegar
  // entre rotas administrativas (incluindo abrir/fechar OS e Cadastros).
  useEffect(() => {
    if (!pathname.startsWith("/admin")) window.scrollTo({ top: 0, behavior: "auto" });
  }, [pathname]);
  useEffect(() => {
    // O convite circula no fragmento (#), nunca em query, para nao chegar
    // aos logs do servidor, navegacao, analytics ou cabecalho Referer.
    if (pathname!=="/loja") return;
    const token=new URLSearchParams(hash.replace(/^#/,"")).get("homologacao")||"";
    if (!/^[a-f0-9]{64}$/i.test(token)) return;
    try { sessionStorage.setItem("artvideo-store-homologation",token.toLowerCase()); }
    catch { return; }
    window.history.replaceState(window.history.state,"",pathname+window.location.search);
  },[pathname,hash]);
  return null;
}

function AuthenticatedAdminRealtimeSync() {
  const { session, accessWindow } = useAuth();
  const { pathname } = useLocation();
  if (!session || !accessWindow?.allowed || !pathname.startsWith("/admin") || /^\/admin\/(motorista|uni-janela)\/?$/.test(pathname)) return null;
  return <><QueryRealtimeSync /><OrderIntakeRealtime /></>;
}

export default function App() {
  const { pathname } = useLocation();
  if (DRIVER_HOST) return <AuthProvider key="crm" scope="crm"><AdminEntry /></AuthProvider>;
  // Página do cliente (QR do cartão): sem login.
  if (APP_TARGET !== "site" && pathname.startsWith("/comanda/")) {
    return <Suspense fallback={<StandaloneFallback text="Abrindo sua comanda..." />}>
      <Routes><Route path="/comanda/:token" element={<PublicComandaPage />} /></Routes>
    </Suspense>;
  }
  if (APP_TARGET !== "site" && isComandasPath(pathname)) return <AuthProvider key="crm" scope="crm"><AdminEntry /></AuthProvider>;
  if (pathname === "/solicitacao") return <Suspense fallback={<StandaloneFallback text="Carregando solicitação..." />}><PublicOrderIntakePage /></Suspense>;
  const scope = APP_TARGET === "site" || (APP_TARGET === "combined" && !pathname.startsWith("/admin"))
    ? "customer"
    : "crm";

  return (
    <AuthProvider key={scope} scope={scope}>
      <ScrollToTop />
      <LocalPerformanceObserver />
      {scope === "crm" && pathname.startsWith("/admin") && <AdminCodeWarmup />}
      {scope === "crm" && <LocalPerformancePanel />}
      <AuthenticatedAdminRealtimeSync />
      {APP_TARGET === "site" ? (
        <PublicApplication />
      ) : APP_TARGET === "crm" ? (
        <CrmApplication />
      ) : (
        <CombinedApplication />
      )}
    </AuthProvider>
  );
}

function MarketplaceRouteContent() {
  return <Suspense fallback={<StandaloneFallback text="Carregando marketplace..." />}>
    <MarketplaceHomePage />
  </Suspense>;
}

function PublicApplication() {
  return (
    <Routes>
      <Route path="/marketplace" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/servico/:listingId" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/produto/:listingId" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/loja/:slug" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/solicitar" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/conta" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/*" element={<Navigate to="/marketplace" replace />} />
      <Route path="/*" element={<PublicRoutes />} />
    </Routes>
  );
}

function CrmApplication() {
  return (
    <Routes>
      <Route path="/captura" element={<Suspense fallback={<CaptureFallback />}><MobileDeviceCapturePage /></Suspense>} />
      <Route path="/captura/:sessionId" element={<Suspense fallback={<CaptureFallback />}><MobileDeviceCapturePage /></Suspense>} />
      <Route path="/editar-os-mobile" element={<Suspense fallback={<StandaloneFallback text="Abrindo edição da OS..." />}><MobileOrderEditPage /></Suspense>} />
      <Route path="/checklist-mobile" element={<Suspense fallback={<MobileOrderAccessFallback />}><MobileOrderChecklistPage /></Suspense>} />
      <Route path="/assinatura/:token" element={<Suspense fallback={<StandaloneFallback text="Carregando assinatura..." />}><PublicDocumentSignaturePage /></Suspense>} />
      <Route path="/verificar-documento/:verificationCode" element={<Suspense fallback={<StandaloneFallback text="Verificando documento..." />}><PublicDocumentVerificationPage /></Suspense>} />
      <Route path="/vendas/aprovar/:token" element={<Suspense fallback={<StandaloneFallback text="Carregando proposta comercial..." />}><PublicSalesProposalApprovalPage /></Suspense>} />
      <Route path="/rastreador" element={<Suspense fallback={<StandaloneFallback text="Abrindo rastreador..." />}><FieldTrackerDevicePage /></Suspense>} />
      <Route path="/rastreador/:token" element={<Suspense fallback={<StandaloneFallback text="Abrindo rastreador..." />}><FieldTrackerDevicePage /></Suspense>} />
      <Route path="/marketplace" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/servico/:listingId" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/produto/:listingId" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/loja/:slug" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/solicitar" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/conta" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/*" element={<Navigate to="/marketplace" replace />} />
      {DesignSystemCatalog && <Route path="/design-system" element={<Suspense fallback={null}><DesignSystemCatalog /></Suspense>} />}
      {DesignSystemShellPreview && <Route path="/design-system/shell" element={<Suspense fallback={null}><DesignSystemShellPreview /></Suspense>} />}
      <Route path="/admin/*" element={<AdminEntry />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}

function CombinedApplication() {
  return (
    <Routes>
      <Route path="/captura" element={<Suspense fallback={<CaptureFallback />}><MobileDeviceCapturePage /></Suspense>} />
      <Route path="/captura/:sessionId" element={<Suspense fallback={<CaptureFallback />}><MobileDeviceCapturePage /></Suspense>} />
      <Route path="/editar-os-mobile" element={<Suspense fallback={<StandaloneFallback text="Abrindo edição da OS..." />}><MobileOrderEditPage /></Suspense>} />
      <Route path="/checklist-mobile" element={<Suspense fallback={<MobileOrderAccessFallback />}><MobileOrderChecklistPage /></Suspense>} />
      <Route path="/assinatura/:token" element={<Suspense fallback={<StandaloneFallback text="Carregando assinatura..." />}><PublicDocumentSignaturePage /></Suspense>} />
      <Route path="/verificar-documento/:verificationCode" element={<Suspense fallback={<StandaloneFallback text="Verificando documento..." />}><PublicDocumentVerificationPage /></Suspense>} />
      <Route path="/vendas/aprovar/:token" element={<Suspense fallback={<StandaloneFallback text="Carregando proposta comercial..." />}><PublicSalesProposalApprovalPage /></Suspense>} />
      <Route path="/rastreador" element={<Suspense fallback={<StandaloneFallback text="Abrindo rastreador..." />}><FieldTrackerDevicePage /></Suspense>} />
      <Route path="/rastreador/:token" element={<Suspense fallback={<StandaloneFallback text="Abrindo rastreador..." />}><FieldTrackerDevicePage /></Suspense>} />
      <Route path="/marketplace" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/servico/:listingId" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/produto/:listingId" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/loja/:slug" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/solicitar" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/conta" element={<MarketplaceRouteContent />} />
      <Route path="/marketplace/*" element={<Navigate to="/marketplace" replace />} />
      <Route path="/admin/*" element={<AdminEntry />} />
      <Route path="/*" element={<PublicRoutes />} />
    </Routes>
  );
}

function AdminEntry() {
  const {
    session,
    loading,
    loadingProgress,
    activeOrganization,
    role,
    organizations,
    accessError,
    accessWindow,
    pendingTerms,
    refreshAccess,
    signOut,
    setActiveOrganization,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Keep logout on the login URL without reloading the entire CRM. This also
  // replaces protected deep links when a visitor opens them while signed out.
  useEffect(() => {
    if (loading || session || (location.pathname === "/admin" && !location.search && !location.hash)) return;
    // The operational portal must retain its own login URL after logout.
    if (DRIVER_HOST || /^\/admin\/motorista\/?$/.test(location.pathname)) return;
    // Comandas também mantém o próprio endereço na tela de login.
    if (isComandasPath(location.pathname)) return;
    navigate("/admin", { replace: true });
  }, [loading, session, location.pathname, location.search, location.hash, navigate]);
  const requestedOrganizationId = new URLSearchParams(location.search).get("org");
  const canOpenRequestedOrganization = Boolean(
    requestedOrganizationId
    && organizations.some(organization =>
      organization.organization_id === requestedOrganizationId && organization.is_direct_member
    ),
  );
  const shouldSwitchOrganization = Boolean(
    session
    && !loading
    && requestedOrganizationId
    && canOpenRequestedOrganization
    && activeOrganization?.organization_id !== requestedOrganizationId,
  );
  useEffect(() => {
    if (!shouldSwitchOrganization || !requestedOrganizationId) return;
    void setActiveOrganization(requestedOrganizationId);
  }, [shouldSwitchOrganization, requestedOrganizationId, setActiveOrganization]);

  // Resolve the authenticated organization's role before mounting any CRM page.
  const driverOnly = role?.driver_portal_only === true || String(role?.name || "").trim().toLocaleLowerCase("pt-BR") === "motorista";
  const redirectDriver = Boolean(session && !loading && !accessError && activeOrganization && !shouldSwitchOrganization && driverOnly && !DRIVER_HOST);
  useEffect(() => {
    if (redirectDriver) window.location.replace("https://motorista.unionworld.com.br/");
  }, [redirectDriver]);

  if (redirectDriver) return <AdminFallback progress={99} status="Abrindo aplicativo do motorista" />;

  if ((loading && session) || shouldSwitchOrganization) {
    return (
      <AdminFallback
        progress={shouldSwitchOrganization ? Math.max(92, loadingProgress) : loadingProgress}
        status={shouldSwitchOrganization ? "Trocando empresa" : "Carregando painel"}
      />
    );
  }

  const handleBackToSite = () => {
    if (APP_TARGET === "crm") {
      window.location.assign(PUBLIC_SITE_URL);
      return;
    }
    navigate("/");
  };

  if (!session && accessError) {
    return <AdminAccessMessage
      title="Falha ao restaurar sessão"
      message={accessError}
      onRetry={()=>window.location.reload()}
      onSignOut={signOut}
    />;
  }

  if (!session) {
    return (
      <Suspense fallback={<div className="min-h-dvh bg-[#041426]" aria-label="Abrindo acesso" />}>
        <AdminLogin onLoginSuccess={() => undefined} />
      </Suspense>
    );
  }

  if (accessError) {
    return (
      <AdminAccessMessage
        title="Não foi possível carregar seu acesso"
        message={accessError}
        userEmail={session.user.email}
        onRetry={refreshAccess}
        onSignOut={signOut}
      />
    );
  }

  if (activeOrganization && accessWindow && !accessWindow.allowed) {
    return <AdminAccessMessage
      title="Fora do horário de acesso"
      message="O acesso à empresa está permitido apenas nos dias e intervalos definidos pelo gestor. Horário de referência: Brasília. Você pode consultar sua escala com o responsável."
      userEmail={session.user.email}
      onRetry={refreshAccess}
      onSignOut={signOut}
    />;
  }

  if (!activeOrganization) {
    return (
      <AdminAccessMessage
        title="Acesso à empresa indisponível"
        message="Sua conta não está vinculada a uma empresa ativa ou o acesso foi bloqueado pelo administrador."
        userEmail={session.user.email}
        onRetry={refreshAccess}
        onSignOut={signOut}
      />
    );
  }

  // The driver portal shares CRM authentication, company, schedule and term gates.
  if (DRIVER_HOST || /^\/admin\/motorista\/?$/.test(location.pathname)) {
    return <Suspense fallback={<AdminFallback progress={99} status="Abrindo painel do motorista" />}>
      <AdminDialogManagerProvider key={activeOrganization.organization_id}>
        {pendingTerms.length > 0 ? <div className="admin-crm min-h-dvh bg-background"><DriverTermsGate initialPending={pendingTerms} driverPortal/></div> : <DriverPortal/>}
      </AdminDialogManagerProvider>
    </Suspense>;
  }

  // O Uni destacado passa pela mesma autenticação, empresa e horário de acesso do CRM.
  if (location.pathname === "/admin/uni-janela") {
    return <Suspense fallback={<StandaloneFallback text="Abrindo o Uni..." />}>
      <AdminDialogManagerProvider key={activeOrganization.organization_id}>
        <UniWindowPage pendingTerms={pendingTerms.length} />
      </AdminDialogManagerProvider>
    </Suspense>;
  }

  if (isComandasPath(location.pathname)) {
    return <Suspense fallback={<AdminFallback progress={99} status="Abrindo comandas" />}>
      <AdminDialogManagerProvider key={activeOrganization.organization_id}>
        {pendingTerms.length > 0 ? <div className="admin-crm min-h-dvh bg-background"><DriverTermsGate initialPending={pendingTerms} driverPortal/></div> : <ComandasApp />}
      </AdminDialogManagerProvider>
    </Suspense>;
  }

  // The detached OS window passes through exactly the same authentication,
  // tenant switch and access-window checks as the regular CRM.
  const detachedOrderMatch=location.pathname.match(/^\/admin\/whatsapp-destacado\/([0-9a-f-]{36})$/i);
  if(detachedOrderMatch){
    const expectedOrganizationId=new URLSearchParams(location.search).get("org")||"";
    return <Suspense fallback={<AdminFallback progress={99} status="Abrindo atendimento destacado" />}>
      <AdminDialogManagerProvider key={activeOrganization.organization_id}>
        <DetachedWhatsAppOrderPage
          orderId={detachedOrderMatch[1]}
          expectedOrganizationId={expectedOrganizationId}
        />
      </AdminDialogManagerProvider>
    </Suspense>;
  }

  return (
    <Suspense fallback={<AdminFallback progress={99} status="Finalizando painel" />}>
      <AdminDialogManagerProvider key={activeOrganization.organization_id}>
        <AdminDashboard
          onBackToSite={handleBackToSite}
          pendingTerms={pendingTerms}
        />
      </AdminDialogManagerProvider>
    </Suspense>
  );
}

function LegacyOrderTrackingRedirect() {
  const { hash, search } = useLocation();
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("c") || "";
  const safeToken = /^[a-f0-9]{64}$/i.test(token) ? "&c=" + token.toLowerCase() : "";
  return <Navigate to={{ pathname: "/", search, hash: "#acompanhar-servico" + safeToken }} replace />;
}

function PublicRoutes() {
  const location = useLocation();
  const navigate = useNavigate();
  const page = pageFromPath(location.pathname);
  const setPage = (nextPage: Page) => navigate(PUBLIC_PAGE_PATHS[nextPage]);
  const selectService = (slug: string) => navigate(`/servicos/${encodeURIComponent(slug)}`);
  const selectProduct = (slug: string) => navigate(`/loja/${encodeURIComponent(slug)}`);
  const isCartRoute = location.pathname === "/carrinho";
  const [readyCartLocationKey, setReadyCartLocationKey] = useState<string | null>(null);
  const markCartReady = useCallback(() => setReadyCartLocationKey(location.key), [location.key]);

  return (
    <>
      {isCartRoute && readyCartLocationKey !== location.key && <CartPageLoading />}
      <Suspense fallback={isCartRoute ? null : <PublicPageFallback />}>
      <PublicShell page={page} setPage={setPage}>
      <Suspense fallback={isCartRoute ? null : <PublicPageFallback withinShell />}>
        <Routes>
          <Route path="/" element={<HomePage setPage={setPage} onSelectService={selectService} onSelectProduct={selectProduct} trackingSection={<ServiceTrackingSection />} />} />
          <Route path="/loja" element={<StorePage setPage={setPage} onSelectProduct={selectProduct} onSelectService={selectService} />} />
          <Route path="/loja/:slug" element={<ProductDetailRoute setPage={setPage} />} />
          <Route path="/carrinho" element={<StoreCartPage onReady={markCartReady} />} />
          <Route path="/checkout/:slug" element={<StoreCheckoutRoute />} />
          <Route path="/acompanhar-pedido" element={<LegacyOrderTrackingRedirect />} />
          <Route path="/minha-conta" element={<CustomerAccountPage />} />
          <Route path="/minha-conta/ativar" element={<CustomerAccessActivatePage />} />
          <Route path="/servicos" element={<ServicesPage setPage={setPage} onSelectService={selectService} onSelectProduct={selectProduct} />} />
          <Route path="/servicos/:slug" element={<ServiceDetailRoute setPage={setPage} />} />
          <Route path="/sobre" element={<AboutPage setPage={setPage} />} />
          <Route path="/politica-de-privacidade" element={<PrivacyPolicyPage />} />
          <Route path="/exclusao-de-dados" element={<DataDeletionPage />} />
          <Route path="/descadastramento" element={<UnsubscribePage />} />
          <Route path="/contato" element={<ContactPage />} />
          <Route path="/orcamento" element={<PublicQuotePage />} />
          <Route path="/assistencia" element={<TechnicalAssistancePage setPage={setPage} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      </PublicShell>
      </Suspense>
    </>
  );
}

function ProductDetailRoute({ setPage }: { setPage: (page: Page) => void }) {
  const { slug } = useParams();
  return <ProductDetailPage slug={slug || null} setPage={setPage} />;
}

function StoreCheckoutRoute() {
  const { slug } = useParams();
  return <StoreCheckoutPage slug={slug || null} />;
}

function ServiceDetailRoute({ setPage }: { setPage: (page: Page) => void }) {
  const { slug } = useParams();
  return <ServiceDetailPage slug={slug || null} setPage={setPage} />;
}

function pageFromPath(pathname: string): Page {
  if (pathname === "/carrinho") return "loja";
  if (/^\/checkout\/[^/]+$/.test(pathname)) return "loja";
  if (/^\/loja\/[^/]+$/.test(pathname)) return "produto";
  if (/^\/servicos\/[^/]+$/.test(pathname)) return "servico";
  if (pathname === "/loja") return "loja";
  if (pathname === "/servicos") return "servicos";
  if (pathname === "/sobre") return "sobre";
  if (pathname === "/contato") return "contato";
  if (pathname === "/orcamento") return "orcamento";
  if (pathname === "/assistencia") return "assistencia";
  return "home";
}
