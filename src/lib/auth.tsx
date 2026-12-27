import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { privateMediaCache } from "@/shared/application/private-media-cache";
import { recordAuthActivity } from "@/features/auth/infrastructure/session-audit.repository";
import { resolveBootstrapAccessWindow, shouldBlockAccessLoad } from "@/features/auth/domain/access-bootstrap";
import { writeLoginNotice } from "@/features/auth/domain/login-notice";
import {
  accessDeadlineLocal, accessWarningLevel, accessWarningMessage, accessWarningTone, outsideHoursMessage,
} from "../../supabase/functions/_shared/access-schedule.mjs";

import { checkMyEmployeeAccessWindow, type MyEmployeeAccessWindow } from "@/features/registrations/infrastructure/employee-access-hours.repository";
import type { Profile } from "./database.types";
import type { OrganizationAccess, OrganizationStatus, OrganizationType } from "./organization.types";
import type { PendingOrganizationTerm } from "@/features/terms/infrastructure/terms.repository";
import { isSessionInactive, remainingSessionTime } from "./session-security";
import {
  ACTIVE_ORGANIZATION_STORAGE_PREFIX,
  LEGACY_ACTIVE_ORGANIZATION_STORAGE_PREFIX,
  ORGANIZATION_CHANGED_EVENT,
  LEGACY_ORGANIZATION_CHANGED_EVENT,
  PERMISSIONS_CHANGED_EVENT,
  LEGACY_PERMISSIONS_CHANGED_EVENT,
  addCompatibleEventListener,
  dispatchCompatibleEvent,
} from "./platform-identifiers";

interface PermissionEntry {
  key: string;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  employee: any | null;
  role: any | null;
  permissions: PermissionEntry[];
  organizations: OrganizationAccess[];
  activeOrganization: OrganizationAccess | null;
  activeOrganizationId: string | null;
  enabledModules: string[];
  accessError: string | null;
  accessWindow: MyEmployeeAccessWindow | null;
  pendingTerms: PendingOrganizationTerm[];
  hasPermission: (permissionKey: string) => boolean;
  hasModule: (moduleKey: string) => boolean;
  setActiveOrganization: (organizationId: string) => Promise<void>;
  refreshAccess: () => Promise<void>;
  loading: boolean;
  loadingProgress: number;
  signOut: () => Promise<void>;
}

// Aviso fixo único: cada novo aviso (15 e 5 min) substitui o anterior.
const SCHEDULE_NOTICE_ID = "access-schedule-ending";
// Conferência com o servidor: a cada 5 min com a aba visível, ao voltar do segundo
// plano/suspensão/rede e 1 min antes do fim. O resto é cronômetro local.
const ACCESS_RECHECK_MS = 5 * 60_000;
const ACCESS_HEARTBEAT_MS = 30_000;
const ACCESS_RESUME_GAP_MS = 3 * 60_000;
const ACCESS_PRE_DEADLINE_MS = 60_000;
const ACCESS_RECHECK_EVENT = "unionworld:access-window-recheck";
const ACCESS_REALTIME_DEBOUNCE_MS = 400;

// Preserve an already authorized CRM session only for transient infrastructure
// failures. Authorization denials and unexpected errors remain fail-closed.
function isTransientAccessFailure(error: unknown): boolean {
  const detail=error && typeof error==="object" ? error as Record<string,unknown> : {};
  const status=Number(detail.status);
  if(status===408 || status===429 || (status>=500 && status<=504))return true;
  const code=String(detail.code||"").toUpperCase();
  if(["57014","PGRST000","PGRST001","PGRST002","ETIMEDOUT","ECONNRESET"].includes(code))return true;
  const name=String(detail.name||"");
  if(name==="AbortError" || name==="TimeoutError")return true;
  const message=String(detail.message||"").toLowerCase();
  if(name==="TypeError" && /fetch|network|connection/.test(message))return true;
  return /failed to fetch|networkerror|network request failed|connection refused|statement timeout|timed out|gateway timeout/.test(message);
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  user: null,
  profile: null,
  employee: null,
  role: null,
  permissions: [],
  organizations: [],
  activeOrganization: null,
  activeOrganizationId: null,
  enabledModules: [],
  accessError: null,
  accessWindow: null,
  pendingTerms: [],
  hasPermission: () => false,
  hasModule: () => false,
  setActiveOrganization: async () => {},
  refreshAccess: async () => {},
  loading: true,
  loadingProgress: 8,
  signOut: async () => {},
});

export type AuthScope = "crm" | "customer";

export function AuthProvider({ children, scope = "crm" }: { children: ReactNode; scope?: AuthScope }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [employee, setEmployee] = useState<any | null>(null);
  const [role, setRole] = useState<any | null>(null);
  const [permissions, setPermissions] = useState<PermissionEntry[]>([]);
  const [organizations, setOrganizations] = useState<OrganizationAccess[]>([]);
  const [activeOrganization, setActiveOrganizationState] = useState<OrganizationAccess | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [accessWindow, setAccessWindow] = useState<MyEmployeeAccessWindow | null>(null);
  const accessWindowRef=useRef<MyEmployeeAccessWindow|null>(null);
  accessWindowRef.current=accessWindow;
  // O prazo local nasce do relógio do servidor + instante do recebimento.
  function applyAccessWindow(next: MyEmployeeAccessWindow | null) {
    accessWindowReceivedAtRef.current = Date.now();
    setAccessWindow(next);
  }
  const [pendingTerms, setPendingTerms] = useState<PendingOrganizationTerm[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState(8);
  const accessRequestRef = useRef(0);
  const accessLoadingKeyRef = useRef<string | null>(null);
  const signedInUserRef = useRef<string | null>(null);
  const activeOrganizationIdRef = useRef<string | null>(null);
  const deferredAccessTimerRef = useRef<number | null>(null);
  const scheduleWarningKeysRef = useRef(new Set<string>());
  const scheduleNoticeShownRef = useRef(false);
  const accessWindowReceivedAtRef = useRef(0);
  const scheduleSignOutRef = useRef(false);
  // Avoid duplicate logout requests while audit/signOut are still in flight.
  const signOutInProgressRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    // Session restoration can stall during network incidents. A bounded wait
    // must show an explicit retry instead of leaving the global loader forever.
    const SESSION_RESTORE_TIMEOUT_MS=15_000;
    let sessionTimeoutId:number|null=null;
    const sessionTimeout=new Promise<never>((_,reject)=>{
      sessionTimeoutId=window.setTimeout(()=>reject(new Error("session_restore_timeout")),SESSION_RESTORE_TIMEOUT_MS);
    });
    void Promise.race([supabase.auth.getSession(),sessionTimeout]).then(async ({ data, error }) => {
      if(error)throw error;
      if (cancelled) return;
      // Contas do site não possuem permissões de funcionários nem SLA de inatividade do CRM.
      if (scope === "customer") {
        setSession(data.session ?? null);
        setLoadingProgress(100);
        setLoading(false);
        return;
      }
      setLoadingProgress(20);
      if (data.session?.user) {
        const userId = data.session.user.id;
        const persistedLastActivityAt = readSessionActivity(userId);

        // Validar inatividade apenas após carregar a política do funcionário.
        if (persistedLastActivityAt === null) {
          writeSessionActivity(userId, Date.now());
        }

        setLoadingProgress(36);
        setSession(data.session);
        signedInUserRef.current = userId;
        void loadAccess(userId);
      } else {
        setSession(null);
        setLoadingProgress(100);
        setLoading(false);
      }
    }).catch(error=>{
      if(cancelled || activeOrganizationIdRef.current || accessLoadingKeyRef.current)return;
      console.warn("[ACESSO] Não foi possível recuperar a sessão inicial:",error);
      setAccessError("Não foi possível recuperar a sessão. Verifique sua conexão e tente novamente.");
      setLoadingProgress(100);
      setLoading(false);
    }).finally(()=>{
      if(sessionTimeoutId!==null)window.clearTimeout(sessionTimeoutId);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === "INITIAL_SESSION") return;

      // A sessão do cliente é gerenciada pelo Supabase Auth, sem iniciar o fluxo Union.
      if (scope === "customer") {
        setSession(newSession);
        setLoadingProgress(100);
        setLoading(false);
        return;
      }

      if (event === "TOKEN_REFRESHED") {
        setSession(newSession);
        return;
      }

      if (event === "SIGNED_IN" || event === "USER_UPDATED") {
        if (!newSession?.user) return;
        const activeUserId = signedInUserRef.current;

        if (activeUserId && newSession.user.id !== activeUserId) {
          cancelScheduledAccessLoad();
          resetAccessState(true);
        }

        setSession(newSession);
        if (newSession.user.id === activeUserId) {
          if (!activeOrganizationIdRef.current && !accessLoadingKeyRef.current) {
            scheduleAccessLoad(newSession.user.id);
          }
          return;
        }

        signedInUserRef.current = newSession.user.id;
        scheduleAccessLoad(newSession.user.id);
        return;
      }

      if (event === "SIGNED_OUT") {
        cancelScheduledAccessLoad();
        signedInUserRef.current = null;
        resetAccessState(true);
        setSession(null);
        setLoading(false);
        return;
      }

      setSession(newSession);
    });

    let permissionRefreshQueued = false;
    const handlePermissionChange = () => {
      if (scope !== "crm" || permissionRefreshQueued) return;
      const userId = signedInUserRef.current;
      if (!userId) return;
      const organizationId = activeOrganizationIdRef.current;
      const requestId = accessRequestRef.current;
      // O emissor publica nomes atual e legado no mesmo turno. Agrupar só
      // esse turno evita dois bootstraps sem atrasar a revogação de acesso.
      permissionRefreshQueued = true;
      queueMicrotask(() => {
        permissionRefreshQueued = false;
        if (cancelled || signedInUserRef.current !== userId
          || activeOrganizationIdRef.current !== organizationId
          || accessRequestRef.current !== requestId) return;
        accessLoadingKeyRef.current = null;
        void loadAccess(userId, organizationId, true);
      });
    };
    const removePermissionListener = addCompatibleEventListener(
      PERMISSIONS_CHANGED_EVENT,
      LEGACY_PERMISSIONS_CHANGED_EVENT,
      handlePermissionChange,
    );

    return () => {
      cancelled = true;
      if(sessionTimeoutId!==null)window.clearTimeout(sessionTimeoutId);
      cancelScheduledAccessLoad();
      listener.subscription.unsubscribe();
      removePermissionListener();
    };
  }, [scope]);

  // Atualiza permissões alteradas em outra sessão sem reexecutar o bootstrap
  // completo, abrir canais Realtime adicionais ou desmontar o módulo ativo.
  useEffect(() => {
    const organizationId = activeOrganization?.organization_id;
    if (scope !== "crm" || !session?.user?.id || !organizationId || !accessWindow?.allowed) return;
    // Conferir assim que a aba voltar a receber foco, sem polling contínuo.
    // A checagem anterior aguardava 120s e mantinha menus já revogados visíveis.
    let lastCheck = 0;
    let disposed = false;
    let inFlight = false;

    const checkPermissionsOnReturn = async () => {
      if (document.visibilityState !== "visible" || inFlight) return;
      const now = Date.now();
      if (now - lastCheck < 10_000) return;
      lastCheck = now;
      inFlight = true;
      try {
        const { data, error } = await supabase.rpc("my_organization_permissions", {
          p_organization_id: organizationId,
        });
        if (disposed || activeOrganizationIdRef.current !== organizationId || error || !Array.isArray(data)) return;
        const keys = data.map((entry: any) => String(entry.permission_key || "")).filter(Boolean);
        setPermissions(current => {
          const currentKeys = current.map(item => item.key);
          return currentKeys.length === keys.length && currentKeys.every((key, index) => key === keys[index])
            ? current
            : keys.map(key => ({ key }));
        });
      } catch (error) {
        console.warn("[ACESSO] Não foi possível sincronizar permissões:", error);
      } finally {
        inFlight = false;
      }
    };

    window.addEventListener("focus", checkPermissionsOnReturn);
    document.addEventListener("visibilitychange", checkPermissionsOnReturn);
    return () => {
      disposed = true;
      window.removeEventListener("focus", checkPermissionsOnReturn);
      document.removeEventListener("visibilitychange", checkPermissionsOnReturn);
    };
  }, [scope, session?.user?.id, activeOrganization?.organization_id, accessWindow?.allowed]);

  useEffect(() => {
    // Evita expirar técnicos antes da leitura do acesso da empresa ativa.
    if (scope !== "crm" || !session?.user || loading) return;

    const inactivityExempt = Boolean(
      activeOrganization?.organization_id
      && employee?.is_active !== false
      && employee?.disable_inactivity_logout === true
    );
    const userId = session.user.id;
    const activityStorageKey = sessionActivityStorageKey(userId);
    let lastActivityAt = readSessionActivity(userId) ?? Date.now();
    let inactivityTimer: number | null = null;
    let lastAcceptedActivityAt = 0;

    if (readSessionActivity(userId) === null) {
      writeSessionActivity(userId, lastActivityAt);
    }

    const refreshSharedActivity = () => {
      const persistedLastActivityAt = readSessionActivity(userId);
      if (persistedLastActivityAt !== null && persistedLastActivityAt > lastActivityAt) {
        lastActivityAt = persistedLastActivityAt;
      }
    };

    const expireIfInactive = () => {
      refreshSharedActivity();
      if (!inactivityExempt && isSessionInactive(lastActivityAt)) {
        void signOut();
        return;
      }
      inactivityTimer = window.setTimeout(
        expireIfInactive,
        Math.max(1, remainingSessionTime(lastActivityAt)),
      );
    };

    const scheduleExpiration = () => {
      if (inactivityTimer !== null) window.clearTimeout(inactivityTimer);
      inactivityTimer = null;
      refreshSharedActivity();
      if (inactivityExempt) return;
      inactivityTimer = window.setTimeout(
        expireIfInactive,
        Math.max(1, remainingSessionTime(lastActivityAt)),
      );
    };

    const recordActivity = () => {
      const now = Date.now();
      // Pointermove/scroll chegam dezenas de vezes por segundo; persistir
      // atividade a cada 5s é suficiente para a janela de 20 minutos e
      // reduz gravações síncronas no storage do navegador.
      if (now - lastAcceptedActivityAt < 5_000) return;
      lastAcceptedActivityAt = now;
      lastActivityAt = now;
      writeSessionActivity(userId, now);
      scheduleExpiration();
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      "pointerdown",
      "pointermove",
      "keydown",
      "touchstart",
      "scroll",
      "wheel",
      "input",
      "change",
    ];
    const checkAfterVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      refreshSharedActivity();
      if (!inactivityExempt && isSessionInactive(lastActivityAt)) {
        void signOut();
        return;
      }
      recordActivity();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== activityStorageKey || event.newValue === null) return;
      const sharedActivityAt = Number(event.newValue);
      if (!Number.isFinite(sharedActivityAt) || sharedActivityAt <= lastActivityAt) return;
      lastActivityAt = sharedActivityAt;
      scheduleExpiration();
    };

    activityEvents.forEach(eventName => window.addEventListener(eventName, recordActivity, { passive: true }));
    document.addEventListener("visibilitychange", checkAfterVisibilityChange);
    window.addEventListener("storage", handleStorage);
    scheduleExpiration();

    return () => {
      if (inactivityTimer !== null) window.clearTimeout(inactivityTimer);
      activityEvents.forEach(eventName => window.removeEventListener(eventName, recordActivity));
      document.removeEventListener("visibilitychange", checkAfterVisibilityChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, [scope, session?.user.id, loading, activeOrganization?.organization_id, employee?.is_active, employee?.disable_inactivity_logout]);

  function clearScheduleNotice() {
    scheduleWarningKeysRef.current.clear();
    if (!scheduleNoticeShownRef.current) return;
    scheduleNoticeShownRef.current = false;
    void import("@/shared/ui/admin/AdminFeedback")
      .then(({ dismissAdminPinned }) => dismissAdminPinned(SCHEDULE_NOTICE_ID))
      .catch(() => undefined);
  }

  // A sessão deve ser encerrada ao ultrapassar uma escala ativa, sem levar
  // o usuário para uma tela interna de bloqueio. Nada é salvo nem enviado aqui:
  // as permissões são zeradas antes e a RLS recusa qualquer escrita fora do horário.
  function signOutForSchedule(windowData?: MyEmployeeAccessWindow | null) {
    if (scheduleSignOutRef.current) return;
    scheduleSignOutRef.current = true;
    const known = windowData ?? accessWindowRef.current;
    writeLoginNotice(known?.restricted && known.today_intervals?.length
      ? outsideHoursMessage(known.today_intervals, { prefix: "Seu horário de acesso ao CRM terminou." })
      : "Seu horário de acesso ao CRM terminou. Entre novamente no próximo intervalo permitido.");
    clearScheduleNotice();
    setPermissions([]);
    setLoading(true);
    void signOut();
  }

  // Cronômetro local ancorado no relógio do PostgreSQL: avisos de 15 e 5 minutos
  // e encerramento no fim do intervalo vigente, sem consultar a API.
  useEffect(() => {
    const organizationId = activeOrganization?.organization_id;
    const windowData = accessWindow;
    if (scope !== "crm" || loading || !session?.user?.id || !organizationId ||
      !windowData?.allowed || !windowData.restricted || !windowData.next_end_at || !windowData.server_now) {
      if (windowData && !windowData.restricted) clearScheduleNotice();
      return;
    }
    const deadline = accessDeadlineLocal(windowData.server_now, windowData.next_end_at, accessWindowReceivedAtRef.current);
    if (deadline === null) return;
    const endLabel = new Date(Date.parse(windowData.next_end_at)).toLocaleTimeString("pt-BR", {
      hour: "2-digit", minute: "2-digit", timeZone: windowData.timezone,
    });
    const baseKey = `${session.user.id}:${organizationId}:${windowData.next_end_at}`;
    let timer: number | null = null;

    const showWarning = (level: 15 | 5, remaining: number) => {
      const key = `${baseKey}:${level}`;
      if (scheduleWarningKeysRef.current.has(key)) return;
      scheduleWarningKeysRef.current.add(key);
      scheduleNoticeShownRef.current = true;
      // A interface de notificações só é carregada quando o aviso é necessário;
      // não aumentar o bundle de autenticação com componentes do CRM.
      void import("@/shared/ui/admin/AdminFeedback")
        .then(({ notifyAdminPinned }) => notifyAdminPinned(
          SCHEDULE_NOTICE_ID, accessWarningMessage(level, endLabel, remaining), accessWarningTone(level)))
        .catch(() => console.warn("[ACESSO] Não foi possível mostrar o aviso de fim de expediente."));
    };

    const evaluate = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        signOutForSchedule(windowData);
        return;
      }
      const level = accessWarningLevel(remaining);
      if (level === null) clearScheduleNotice(); // horário estendido pelo gestor
      else showWarning(level, remaining);
      if (remaining <= ACCESS_PRE_DEADLINE_MS) {
        const key = `${baseKey}:recheck`;
        if (!scheduleWarningKeysRef.current.has(key)) {
          scheduleWarningKeysRef.current.add(key);
          window.dispatchEvent(new Event(ACCESS_RECHECK_EVENT));
        }
      }
      // Próximo instante relevante: 15 min, 5 min, 1 min antes do fim e o fim.
      const next = [15 * 60_000, 5 * 60_000, ACCESS_PRE_DEADLINE_MS, 0]
        .map(threshold => remaining - threshold)
        .filter(delay => delay > 0);
      timer = window.setTimeout(evaluate, Math.max(250, Math.min(...next)));
    };
    // Aba oculta ou computador suspenso atrasam timers: reavaliar ao voltar.
    const onReturn = () => { if (document.visibilityState === "visible") evaluate(); };
    evaluate();
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [scope, loading, session?.user?.id, activeOrganization?.organization_id,
    accessWindow?.allowed, accessWindow?.restricted, accessWindow?.next_end_at,
    accessWindow?.server_now, accessWindow?.timezone]);

  // Respeita alterações de expediente durante uma sessão já aberta.
  // Uma consulta leve a cada 5 minutos com a aba visível, ao voltar do segundo
  // plano, da suspensão ou da rede e 1 minuto antes do fim do intervalo.
  useEffect(() => {
    const organizationId = activeOrganization?.organization_id;
    if (scope !== "crm" || !session?.user?.id || !organizationId || loading) return;
    let disposed = false;
    let inFlight = false;
    let previousAllowed = accessWindow?.allowed ?? true;
    let lastVerifiedWindow = accessWindow;
    let lastCheckAt = Date.now();
    let lastBeatAt = Date.now();
    const checkWindow = async () => {
      if (inFlight) return;
      inFlight = true;
      lastCheckAt = Date.now();
      try {
        const status = await checkMyEmployeeAccessWindow(organizationId);
        if (disposed || activeOrganizationIdRef.current !== organizationId) return;
        lastVerifiedWindow = status;
        accessWindowReceivedAtRef.current = Date.now();
        setAccessError(null);
        setAccessWindow(status);
        if (!status.allowed) {
          setPermissions([]);
          signOutForSchedule(status);
          return;
        }
        if (!previousAllowed && status.allowed) {
          accessLoadingKeyRef.current = null;
          void loadAccess(session.user.id, organizationId);
        }
        previousAllowed = status.allowed;
      } catch (error) {
        if (disposed || activeOrganizationIdRef.current !== organizationId) return;
        console.warn("[ACESSO] Falha na verificação de horários:", error);
        // Uma falha temporária no Supabase não revoga um acesso
        // anteriormente confirmado como irrestrito. A próxima verificação
        // continua agendada normalmente. Restrições ativas seguem fail-closed.
        if (lastVerifiedWindow?.allowed && lastVerifiedWindow.restricted === false) return;
        // Um usuário já autorizado para um intervalo vigente mantém a tela
        // enquanto a checagem de rede falha; o timer de saída e a RLS no
        // servidor continuam impondo o horário configurado.
        if (lastVerifiedWindow?.allowed && lastVerifiedWindow.restricted === true &&
          lastVerifiedWindow.next_end_at) return;
        setAccessError("Não foi possível verificar o horário de acesso. Tente novamente.");
        setAccessWindow({ allowed: false, restricted: true, timezone: "America/Sao_Paulo",
          server_now: null, next_end_at: null, today_intervals: [] });
        setPermissions([]);
        previousAllowed = false;
      } finally {
        inFlight = false;
      }
    };
    // Eventos de retorno podem chegar em rajada (focus + visibilitychange).
    const onReturn = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastCheckAt < 5_000) return;
      void checkWindow();
    };
    // Computador suspenso: o relógio salta e os timers não rodam. Um intervalo
    // maior que o esperado entre dois batimentos indica retomada.
    const heartbeat = () => {
      const now = Date.now();
      const resumed = now - lastBeatAt > ACCESS_RESUME_GAP_MS;
      lastBeatAt = now;
      if (document.visibilityState !== "visible") return;
      if (resumed || now - lastCheckAt >= ACCESS_RECHECK_MS) void checkWindow();
    };
    const timer = window.setInterval(heartbeat, ACCESS_HEARTBEAT_MS);
    const onForcedRecheck = () => { void checkWindow(); };
    // O gestor alterou a escala deste usuário: o banco registra um sinal mínimo
    // (sem horários) e o Realtime o entrega só ao próprio usuário. Um canal por
    // sessão, sem polling adicional; rajadas de alterações viram uma consulta.
    let realtimeTimer: number | null = null;
    const onScheduleSignal = () => {
      if (realtimeTimer !== null) window.clearTimeout(realtimeTimer);
      realtimeTimer = window.setTimeout(() => {
        realtimeTimer = null;
        void checkWindow();
      }, ACCESS_REALTIME_DEBOUNCE_MS);
    };
    const scheduleChannel = supabase
      .channel(`access-schedule:${session.user.id}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "employee_crm_access_revision",
        filter: `user_id=eq.${session.user.id}`,
      }, onScheduleSignal)
      .subscribe();
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onReturn);
    window.addEventListener("pageshow", onReturn);
    window.addEventListener(ACCESS_RECHECK_EVENT, onForcedRecheck);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      if (realtimeTimer !== null) window.clearTimeout(realtimeTimer);
      void supabase.removeChannel(scheduleChannel);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener(ACCESS_RECHECK_EVENT, onForcedRecheck);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [scope, session?.user?.id, activeOrganization?.organization_id, loading]);

  function cancelScheduledAccessLoad() {
    if (deferredAccessTimerRef.current === null) return;
    window.clearTimeout(deferredAccessTimerRef.current);
    deferredAccessTimerRef.current = null;
  }

  function scheduleAccessLoad(userId: string, preferredOrganizationId?: string | null) {
    cancelScheduledAccessLoad();
    setLoading(true);
    setLoadingProgress(36);
    setAccessError(null);
    deferredAccessTimerRef.current = window.setTimeout(() => {
      deferredAccessTimerRef.current = null;
      if (signedInUserRef.current !== userId) return;
      void loadAccess(userId, preferredOrganizationId);
    }, 0);
  }

  function resetAccessState(notifyOrganizationChange = false) {
    if(scope==="crm")privateMediaCache.setScope(null);
    const previousOrganizationId = activeOrganizationIdRef.current;
    accessRequestRef.current += 1;
    accessLoadingKeyRef.current = null;
    activeOrganizationIdRef.current = null;
    setProfile(null);
    setEmployee(null);
    setRole(null);
    setPermissions([]);
    setOrganizations([]);
    setActiveOrganizationState(null);
    setPendingTerms([]);
    setAccessError(null);
    setAccessWindow(null);
    scheduleSignOutRef.current = false;
    clearScheduleNotice();

    if (notifyOrganizationChange) {
      // Mesmo sem empresa selecionada, um logout deve descartar os caches
      // de todas as organizações da sessão anterior.
      dispatchCompatibleEvent(
        ORGANIZATION_CHANGED_EVENT,
        LEGACY_ORGANIZATION_CHANGED_EVENT,
        { previousOrganizationId, organizationId: null },
      );
    }
  }

  function clearResolvedAccess() {
    const previousOrganizationId = activeOrganizationIdRef.current;
    if(scope==="crm")privateMediaCache.setScope(null);
    activeOrganizationIdRef.current = null;
    setEmployee(null);
    setRole(null);
    setPermissions([]);
    setOrganizations([]);
    setActiveOrganizationState(null);
    setPendingTerms([]);
    setAccessWindow(null);
    if (previousOrganizationId) {
      // Falha de acesso também encerra o escopo dos dados da empresa anterior.
      dispatchCompatibleEvent(
        ORGANIZATION_CHANGED_EVENT,
        LEGACY_ORGANIZATION_CHANGED_EVENT,
        { previousOrganizationId, organizationId: null },
      );
    }
  }

  async function loadAccess(userId: string, preferredOrganizationId?: string | null, background = false) {
    const requestKey = `${userId}:${preferredOrganizationId ?? "auto"}`;
    if (accessLoadingKeyRef.current === requestKey) return;
    accessLoadingKeyRef.current = requestKey;
    // loadAccessData increments this generation synchronously before awaiting.
    // A previous request for the same user/company cannot own the new lock.
    const requestId = accessRequestRef.current + 1;

    try {
      await loadAccessData(userId, preferredOrganizationId, background);
    } catch (error) {
      // Erros de rede (incluindo 504 e TimeoutError) podem rejeitar a Promise.
      // Nunca deixar o painel preso em 42% sem um botão para tentar novamente.
      if (requestId === accessRequestRef.current
        && accessLoadingKeyRef.current === requestKey && signedInUserRef.current === userId) {
        if(background && accessWindowRef.current?.allowed &&
          activeOrganizationIdRef.current &&
          (!preferredOrganizationId || activeOrganizationIdRef.current===preferredOrganizationId) &&
          isTransientAccessFailure(error)){
          // A network failure during a permission refresh is NOT a revocation.
          // Keep the last server-authorized session and its scheduled access
          // deadline; successful server revocation still clears access below.
          console.warn("[ACESSO] Atualização em segundo plano falhou:",error);
          setLoadingProgress(100);
          return;
        }
        console.error("Auth access request failed:", error);
        clearResolvedAccess();
        setProfile(null);
        setAccessError("O Supabase não respondeu ao carregar seu acesso. Tente novamente.");
        setLoading(false);
      }
    } finally {
      if (requestId === accessRequestRef.current && accessLoadingKeyRef.current === requestKey) {
        accessLoadingKeyRef.current = null;
      }
    }
  }

  async function loadAccessData(userId: string, preferredOrganizationId?: string | null, background = false) {
    const requestId = ++accessRequestRef.current;
    setLoadingProgress(42);
    setAccessError(null);

    const persistedOrganizationId =
      localStorage.getItem(activeOrganizationStorageKey(userId))
      || localStorage.getItem(legacyActiveOrganizationStorageKey(userId));
    const requestedOrganizationId =
      preferredOrganizationId
      ?? activeOrganizationIdRef.current
      ?? persistedOrganizationId
      ?? null;

    // Atualizar o acesso da empresa atual não desmonta o módulo aberto.
    // Login, troca de empresa e recuperação após erro continuam bloqueantes.
    if (shouldBlockAccessLoad(activeOrganizationIdRef.current, requestedOrganizationId, background)) {
      setLoading(true);
    }

    const { data, error } = await supabase.rpc("load_auth_access_v1", {
      p_preferred_organization_id: requestedOrganizationId,
    }).abortSignal(AbortSignal.timeout(18_000));

    if (requestId !== accessRequestRef.current) return;

    if (error) {
      if(background && accessWindowRef.current?.allowed &&
        activeOrganizationIdRef.current===requestedOrganizationId &&
        isTransientAccessFailure(error)){
        console.warn("[ACESSO] Falha temporária ao atualizar permissões:",error);
        setLoadingProgress(100);
        return;
      }
      console.error("Auth access bootstrap error:", error);
      clearResolvedAccess();
      setProfile(null);
      setAccessError("Não foi possível carregar seu acesso. Tente novamente.");
      setLoading(false);
      return;
    }

    const access = (data || {}) as Record<string, any>;
    const resolvedProfile = access.profile ?? null;
    if (!resolvedProfile) {
      clearResolvedAccess();
      setProfile(null);
      setLoadingProgress(100);
      setLoading(false);
      return;
    }

    setLoadingProgress(64);

    const availableOrganizations = (Array.isArray(access.organizations) ? access.organizations : [])
      .map(normalizeOrganizationAccess)
      .filter((organization): organization is OrganizationAccess => organization !== null);
    const selectedOrganization = normalizeOrganizationAccess(access.activeOrganization);

    setProfile(resolvedProfile);
    setOrganizations(availableOrganizations);

    if (!selectedOrganization) {
      setEmployee(null);
      setRole(null);
      setPermissions([]);
      setActiveOrganizationState(null);
      setPendingTerms([]);
      setAccessWindow(null);
      activeOrganizationIdRef.current = null;
      setLoadingProgress(100);
      setLoading(false);
      return;
    }

    setLoadingProgress(86);

    const pendingTermsFromAccess = (Array.isArray(access.pendingTerms) ? access.pendingTerms : []) as PendingOrganizationTerm[];
    const permissionKeys = (Array.isArray(access.permissions) ? access.permissions : [])
      .filter((permissionKey: unknown): permissionKey is string =>
        typeof permissionKey === "string" && permissionKey.length > 0,
      );
    const moduleKeys = (Array.isArray(access.modules) ? access.modules : [])
      .filter((moduleKey: unknown): moduleKey is string =>
        typeof moduleKey === "string" && moduleKey.length > 0,
      );

    const resolvedOrganization: OrganizationAccess = {
      ...selectedOrganization,
      enabled_modules: moduleKeys,
    };
    const resolvedOrganizations = availableOrganizations.map(organization =>
      organization.organization_id === resolvedOrganization.organization_id
        ? resolvedOrganization
        : organization,
    );

    let resolvedWindow: MyEmployeeAccessWindow;
    try {
      resolvedWindow = await resolveBootstrapAccessWindow(access,
        () => checkMyEmployeeAccessWindow(resolvedOrganization.organization_id));
    } catch (scheduleError) {
      if (requestId !== accessRequestRef.current) return;
      if(background && activeOrganizationIdRef.current===requestedOrganizationId &&
        accessWindowRef.current?.allowed && accessWindowRef.current?.next_end_at &&
        isTransientAccessFailure(scheduleError)){
        // Existing restricted sessions remain guarded by the scheduled
        // sign-out timer and server-side access checks during brief failures.
        console.warn("[ACESSO] Consulta de horário indisponível durante atualização:",scheduleError);
        setLoadingProgress(100);
        return;
      }
      console.error("Access schedule validation error:", scheduleError);
      clearResolvedAccess();
      setAccessError("Não foi possível verificar o horário de acesso. Tente novamente.");
      setLoading(false);
      return;
    }
    if (requestId !== accessRequestRef.current) return;
    if (resolvedWindow.restricted && !resolvedWindow.allowed) {
      signOutForSchedule(resolvedWindow);
      return;
    }

    const previousOrganizationId = activeOrganizationIdRef.current;
    activeOrganizationIdRef.current = resolvedOrganization.organization_id;
    if(scope==="crm")privateMediaCache.setScope(resolvedWindow.allowed?JSON.stringify([userId,resolvedOrganization.organization_id,[...permissionKeys].sort()]):null);
    setOrganizations(resolvedOrganizations);
    setActiveOrganizationState(resolvedOrganization);
    setEmployee(access.employee ?? null);
    setRole(access.role ?? null);
    applyAccessWindow(resolvedWindow);
    setPermissions(resolvedWindow.allowed ? permissionKeys.map(key => ({ key })) : []);
    setPendingTerms(pendingTermsFromAccess);
    setAccessError(null);
    persistActiveOrganization(userId, resolvedOrganization.organization_id);
    setLoadingProgress(100);
    setLoading(false);

    if (previousOrganizationId && previousOrganizationId !== resolvedOrganization.organization_id) {
      dispatchCompatibleEvent(
        ORGANIZATION_CHANGED_EVENT,
        LEGACY_ORGANIZATION_CHANGED_EVENT,
        {
          previousOrganizationId,
          organizationId: resolvedOrganization.organization_id,
        },
      );
    }
  }

  async function setActiveOrganization(organizationId: string) {
    const userId = signedInUserRef.current;
    if (!userId || organizationId === activeOrganizationIdRef.current) return;
    if (!organizations.some(organization =>
      organization.organization_id === organizationId && organization.is_direct_member
    )) {
      throw new Error("Você não possui vínculo direto com esta empresa.");
    }
    accessLoadingKeyRef.current = null;
    await loadAccess(userId, organizationId);
  }

  async function refreshAccess() {
    const userId = signedInUserRef.current;
    if (!userId) return;
    cancelScheduledAccessLoad();
    accessLoadingKeyRef.current = null;
    await loadAccess(userId, activeOrganizationIdRef.current, true);
  }

  async function signOut() {
    if (signOutInProgressRef.current) return;
    signOutInProgressRef.current = true;
    try {
      if (scope === "customer") {
        // Logout público mantém suas próprias rotas e não registra saída de funcionário.
        const { error } = await supabase.auth.signOut({ scope: "local" });
        if (error) throw error;
        return;
      }

      const userId = signedInUserRef.current;
      cancelScheduledAccessLoad();

      // Gravar antes de revogar o JWT; falhas de auditoria não bloqueiam a saída.
      await recordAuthActivity("logout");
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;

      if (userId) {
        localStorage.removeItem(activeOrganizationStorageKey(userId));
        localStorage.removeItem(legacyActiveOrganizationStorageKey(userId));
        removeSessionActivity(userId);
      }

      // SIGNED_OUT faz a limpeza normalmente. Só usar fallback quando o evento
      // não atualizou este provider; nunca limpar o cache/estado duas vezes.
      if (signedInUserRef.current === userId && userId) {
        signedInUserRef.current = null;
        resetAccessState(true);
        setSession(null);
        setLoading(false);
      }
      // A troca do CRM para a tela de login é feita pelo React, sem reload.
      // window.location.replace() fazia a tela de login montar duas vezes.
    } catch (error) {
      // Se o Supabase recusar a saída, não simular logout com sessão válida.
      console.error("[ACESSO] Não foi possível encerrar a sessão.", error);
      setLoading(false);
    } finally {
      signOutInProgressRef.current = false;
    }
  }

  const hasPermission = (permissionKey: string) =>
    permissions.some(permission => permission.key.trim() === permissionKey);
  const hasModule = (moduleKey: string) =>
    activeOrganization?.enabled_modules.includes(moduleKey) === true;

  return (
    <AuthContext.Provider value={{
      session,
      user: session?.user ?? null,
      profile,
      employee,
      role,
      permissions,
      organizations,
      activeOrganization,
      activeOrganizationId: activeOrganization?.organization_id ?? null,
      enabledModules: activeOrganization?.enabled_modules ?? [],
      accessError,
      accessWindow,
      pendingTerms,
      hasPermission,
      hasModule,
      setActiveOrganization,
      refreshAccess,
      loading,
      loadingProgress,
      signOut,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

function normalizeOrganizationAccess(value: any): OrganizationAccess | null {
  if (!value || typeof value.organization_id !== "string" || typeof value.organization_name !== "string") {
    return null;
  }

  return {
    organization_id: value.organization_id,
    organization_name: value.organization_name,
    legal_name: typeof value.legal_name === "string" ? value.legal_name : null,
    slug: typeof value.slug === "string" ? value.slug : "",
    organization_type: normalizeOrganizationType(value.organization_type),
    organization_status: normalizeOrganizationStatus(value.organization_status),
    parent_organization_id: typeof value.parent_organization_id === "string" ? value.parent_organization_id : null,
    membership_id: typeof value.membership_id === "string" ? value.membership_id : "",
    membership_organization_id: typeof value.membership_organization_id === "string"
      ? value.membership_organization_id
      : value.organization_id,
    role_id: typeof value.role_id === "string" ? value.role_id : null,
    is_owner: value.is_owner === true,
    is_direct_member: value.is_direct_member !== false,
    is_platform_operator: value.is_platform_operator === true,
    is_artvideo_tenant: value.is_artvideo_tenant === true,
    enabled_modules: Array.isArray(value.enabled_modules)
      ? value.enabled_modules.filter((moduleKey: unknown): moduleKey is string => typeof moduleKey === "string")
      : [],
  };
}

function normalizeOrganizationType(value: unknown): OrganizationType {
  return value === "parent" ? "parent" : "partner";
}

function normalizeOrganizationStatus(value: unknown): OrganizationStatus {
  if (value === "suspended" || value === "cancelled") return value;
  return "active";
}

function persistActiveOrganization(userId: string, organizationId: string) {
  localStorage.setItem(activeOrganizationStorageKey(userId), organizationId);
}

function activeOrganizationStorageKey(userId: string) {
  return `${ACTIVE_ORGANIZATION_STORAGE_PREFIX}:${userId}`;
}

function legacyActiveOrganizationStorageKey(userId: string) {
  return `${LEGACY_ACTIVE_ORGANIZATION_STORAGE_PREFIX}:${userId}`;
}

const SESSION_ACTIVITY_STORAGE_PREFIX = "unionworld:session:last-activity";

function sessionActivityStorageKey(userId: string) {
  return `${SESSION_ACTIVITY_STORAGE_PREFIX}:${userId}`;
}

function readSessionActivity(userId: string) {
  if (typeof window === "undefined") return null;
  const value = Number(window.localStorage.getItem(sessionActivityStorageKey(userId)));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function writeSessionActivity(userId: string, activityAt: number) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(sessionActivityStorageKey(userId), String(activityAt));
}

function removeSessionActivity(userId: string) {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(sessionActivityStorageKey(userId));
}

export function useAuth() {
  return useContext(AuthContext);
}

export function useRequireAuth() {
  const auth = useAuth();
  return { ...auth, isAuthenticated: auth.session !== null };
}
