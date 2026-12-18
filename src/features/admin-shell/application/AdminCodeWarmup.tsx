import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { prefetchAdminModule } from './admin-prefetch';
import {
  moduleAtPath, permittedWarmModules, rankWarmModules, readUsage,
  recordModuleVisit, scheduleAdaptiveWarmup, usageStorageKey,
} from './admin-code-warmup.mjs';

type WarmupState = { attempted: Set<string>; dataStarted: boolean; inFlight: boolean };
function createWarmupState(): WarmupState {
  return { attempted: new Set(), dataStarted: false, inFlight: false };
}

export function AdminCodeWarmup() {
  const { pathname, search } = useLocation();
  const { loading, session, activeOrganizationId, activeOrganization, role, accessError,
    accessWindow, pendingTerms, organizations, hasPermission, hasModule } = useAuth();
  const queryClient = useQueryClient();
  const requestedOrg = new URLSearchParams(search).get('org');
  const switching = requestedOrg && requestedOrg !== activeOrganizationId &&
    organizations.some(org => org.organization_id === requestedOrg && org.is_direct_member);
  const eligible = !loading && !accessError && accessWindow?.allowed === true && !pendingTerms.length &&
    Boolean(session?.user.id && activeOrganizationId && activeOrganization) && !switching &&
    // Operator views use different components/data contracts. No tenant
    // prefetch for operator, driver, detached windows or onboarding gates.
    !activeOrganization?.is_platform_operator && !role?.driver_portal_only &&
    String(role?.name || '').trim().toLowerCase() !== 'motorista' &&
    !/^\/admin\/(motorista|whatsapp-destacado)(\/|$)/.test(pathname);
  const scope = eligible ? usageStorageKey(session!.user.id, activeOrganizationId!) : null;
  const allowed = eligible ? permittedWarmModules(hasModule, hasPermission) : [];
  const allowedKey = allowed.join(',');
  const currentModule = moduleAtPath(pathname);
  const sessionState = useRef<{ scope: string | null; warmup: WarmupState; lastVisit: string | null }>({
    scope: null, warmup: createWarmupState(), lastVisit: null,
  });

  useEffect(() => {
    if (sessionState.current.scope !== scope) {
      sessionState.current = { scope, warmup: createWarmupState(), lastVisit: null };
    }
    if (!scope) return;
    // Only count transitions between modules, not every OS/detail URL,
    // re-render or filter update inside a module.
    const visit = currentModule && allowedKey.split(',').includes(currentModule) ? currentModule : null;
    if (sessionState.current.lastVisit === visit) return;
    sessionState.current.lastVisit = visit;
    if (visit) recordModuleVisit(window, scope, visit);
  }, [scope, currentModule, allowedKey]);

  useEffect(() => {
    if (!scope || pathname !== '/admin' || !allowedKey) return;
    const candidates = rankWarmModules(readUsage(window, scope), allowedKey.split(','));
    return scheduleAdaptiveWarmup({
      eligible: true,
      candidates,
      state: sessionState.current.warmup,
      isBusy: () => queryClient.isFetching() > 0,
      isHomeReady: () => Array.from(document.querySelectorAll('h1')).some(node => /^(Bom dia|Boa tarde|Boa noite)/i.test(node.textContent?.trim() || '')),
      preload: prefetchAdminModule,
      warmData: async (key: string, stillIdle: () => boolean) => {
        if (key !== 'orders' && key !== 'customers') return;
        const { prefetchInitialAdminPage } = await import('./admin-data-warmup');
        if (!stillIdle()) return;
        await prefetchInitialAdminPage(queryClient, key, activeOrganizationId!);
      },
    }, window);
  }, [scope, pathname, allowedKey, queryClient, activeOrganizationId]);

  return null;
}
