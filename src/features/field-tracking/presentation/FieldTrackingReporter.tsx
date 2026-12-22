import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { isMyLogisticsDriver, updateMyFieldLocation } from "../infrastructure/field-tracking.repository";

export const FIELD_TRACKING_PREFERENCE_EVENT = "field-tracking-preference-changed";

function preferenceKey(organizationId: string, userId: string) {
  return `field-tracking:${organizationId}:${userId}`;
}

function requiredVerificationKey(
  organizationId: string,
  userId: string,
  lastSignInAt?: string | null,
) {
  return `field-tracking-required:${organizationId}:${userId}:${lastSignInAt || "session"}`;
}

export function isFieldTrackingEnabled(organizationId?: string | null, userId?: string | null) {
  if (!organizationId || !userId || typeof window === "undefined") return false;
  return window.localStorage.getItem(preferenceKey(organizationId, userId)) === "1";
}

export function setFieldTrackingEnabled(organizationId: string, userId: string, enabled: boolean) {
  window.localStorage.setItem(preferenceKey(organizationId, userId), enabled ? "1" : "0");
  window.dispatchEvent(new CustomEvent(FIELD_TRACKING_PREFERENCE_EVENT));
}

function currentDeviceLabel() {
  if (typeof navigator === "undefined") return "Dispositivo";
  const agent = navigator.userAgent;
  if (/iPhone/i.test(agent)) return "iPhone";
  if (/iPad/i.test(agent)) return "iPad";
  if (/Android/i.test(agent)) return "Android";
  if (/Windows/i.test(agent)) return "Windows";
  if (/Macintosh|Mac OS X/i.test(agent)) return "Mac";
  return "Navegador";
}

function positionPayload(position: GeolocationPosition) {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: position.coords.accuracy,
    speed: position.coords.speed,
    heading: position.coords.heading,
    recordedAt: new Date(position.timestamp).toISOString(),
    deviceLabel: currentDeviceLabel(),
  };
}

function geolocationErrorMessage(error: GeolocationPositionError) {
  if (error.code === error.PERMISSION_DENIED) {
    return "A permissão de localização foi recusada.";
  }
  if (error.code === error.POSITION_UNAVAILABLE) {
    return "O dispositivo não conseguiu determinar sua localização. Verifique se a localização do aparelho está ligada.";
  }
  return "A localização demorou para responder. Tente novamente.";
}

export function FieldTrackingReporter() {
  const {
    user,
    employee,
    activeOrganizationId,
    hasPermission,
    hasModule,
    signOut,
  } = useAuth();
  const [preferenceVersion, setPreferenceVersion] = useState(0);
  const [verificationVersion, setVerificationVersion] = useState(0);
  const [activationBusy, setActivationBusy] = useState(false);
  const [gateError, setGateError] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(60);
  const lastSentAtRef = useRef(0);
  const locationRequestInFlightRef = useRef(false);
  const signingOutRef = useRef(false);

  const driver = useQuery({ queryKey: ["my-logistics-driver", activeOrganizationId, user?.id], queryFn: () => isMyLogisticsDriver(activeOrganizationId!), enabled: Boolean(activeOrganizationId && user?.id && hasModule("field_tracking")), refetchInterval: 30_000, retry: false });
  const generalTrackingAllowed = driver.data === false && !driver.isError;
  const locationRequired = generalTrackingAllowed && hasModule("field_tracking")
    && employee?.is_active !== false
    && employee?.field_tracking_prompt_on_login === true;

  const canShare = generalTrackingAllowed && (hasPermission("field_tracking.share") || locationRequired);

  const optionalEnabled = useMemo(
    () => isFieldTrackingEnabled(activeOrganizationId, user?.id),
    [activeOrganizationId, user?.id, preferenceVersion],
  );

  const verificationKey = useMemo(() => {
    if (!locationRequired || !activeOrganizationId || !user?.id) return "";
    return requiredVerificationKey(activeOrganizationId, user.id, user.last_sign_in_at);
  }, [locationRequired, activeOrganizationId, user?.id, user?.last_sign_in_at]);

  const requiredVerified = useMemo(() => {
    if (!locationRequired || !verificationKey || typeof window === "undefined") return false;
    return window.localStorage.getItem(verificationKey) === "1";
  }, [locationRequired, verificationKey, verificationVersion]);

  const enabled = locationRequired ? requiredVerified : optionalEnabled;
  const showRequiredGate = locationRequired && !requiredVerified;

  useEffect(() => {
    const handlePreference = () => setPreferenceVersion(value => value + 1);
    window.addEventListener(FIELD_TRACKING_PREFERENCE_EVENT, handlePreference);
    return () => window.removeEventListener(FIELD_TRACKING_PREFERENCE_EVENT, handlePreference);
  }, []);

  useEffect(() => {
    if (!activeOrganizationId || !user?.id) return;

    const optionalPreferenceKey = preferenceKey(activeOrganizationId, user.id);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === optionalPreferenceKey) {
        setPreferenceVersion(value => value + 1);
      }
      if (verificationKey && event.key === verificationKey) {
        setVerificationVersion(value => value + 1);
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [activeOrganizationId, user?.id, verificationKey]);

  useEffect(() => {
    signingOutRef.current = false;

    // Este cronômetro só existe quando a empresa marcou a localização
    // como obrigatória para este funcionário.
    if (!showRequiredGate) {
      setSecondsLeft(60);
      return;
    }

    let remainingMs = 60_000;
    let lastTickAt = Date.now();
    let verificationObserved = false;

    const expireRequiredLocation = () => {
      if (verificationObserved) return;

      if (verificationKey && window.localStorage.getItem(verificationKey) === "1") {
        verificationObserved = true;
        setVerificationVersion(value => value + 1);
        return;
      }

      const now = Date.now();
      if (document.visibilityState === "visible") {
        remainingMs = Math.max(0, remainingMs - Math.max(0, now - lastTickAt));
      }
      lastTickAt = now;

      const remaining = Math.max(0, Math.ceil(remainingMs / 1000));
      setSecondsLeft(remaining);
      if (remainingMs > 0 || signingOutRef.current) return;

      signingOutRef.current = true;
      void signOut();
    };

    const handleVisibilityChange = () => {
      lastTickAt = Date.now();
      expireRequiredLocation();
    };

    expireRequiredLocation();
    const interval = window.setInterval(expireRequiredLocation, 250);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [showRequiredGate, activeOrganizationId, user?.id, verificationKey, signOut]);

  const activateBrowserTracking = useCallback(async () => {
    if (!activeOrganizationId || !user?.id || !canShare || activationBusy) return;
    if (!navigator.geolocation) {
      setGateError("Este navegador não disponibiliza geolocalização. Use um navegador ou dispositivo compatível.");
      return;
    }

    setActivationBusy(true);
    setGateError("");

    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          maximumAge: 5_000,
          timeout: 15_000,
        });
      });

      await updateMyFieldLocation(activeOrganizationId, positionPayload(position));
      lastSentAtRef.current = Date.now();
      setFieldTrackingEnabled(activeOrganizationId, user.id, true);

      if (locationRequired && verificationKey) {
        window.localStorage.setItem(verificationKey, "1");
        setVerificationVersion(value => value + 1);
      }
    } catch (error) {
      if (error && typeof error === "object" && "code" in error) {
        const geoError = error as GeolocationPositionError;
        if (locationRequired && geoError.code === geoError.PERMISSION_DENIED) {
          signingOutRef.current = true;
          void signOut();
          return;
        }
        setGateError(geolocationErrorMessage(geoError));
      } else {
        setGateError("Não foi possível iniciar o compartilhamento da localização. Tente novamente.");
      }
    } finally {
      setActivationBusy(false);
    }
  }, [
    activeOrganizationId,
    user?.id,
    canShare,
    activationBusy,
    locationRequired,
    verificationKey,
    signOut,
  ]);

  useEffect(() => {
    if (!activeOrganizationId || !user?.id || !canShare || !enabled || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      position => {
        const now = Date.now();
        if (locationRequestInFlightRef.current || now - lastSentAtRef.current < 12_000) return;
        lastSentAtRef.current = now;
        locationRequestInFlightRef.current = true;
        void updateMyFieldLocation(activeOrganizationId, positionPayload(position))
          .catch(() => undefined)
          .finally(() => { locationRequestInFlightRef.current = false; });
      },
      error => {
        if (locationRequired) {
          // Falha temporária de GPS não deve derrubar a sessão.
          // Só tratamos como perda da localização obrigatória quando
          // o navegador informa que a permissão foi negada/revogada.
          if (error.code !== error.PERMISSION_DENIED) return;

          setFieldTrackingEnabled(activeOrganizationId, user.id, false);
          if (verificationKey) window.localStorage.removeItem(verificationKey);
          setGateError(geolocationErrorMessage(error));
          setVerificationVersion(value => value + 1);

          if (!signingOutRef.current) {
            signingOutRef.current = true;
            void signOut();
          }
          return;
        }

        if (error.code === error.PERMISSION_DENIED) {
          setFieldTrackingEnabled(activeOrganizationId, user.id, false);
          setPreferenceVersion(value => value + 1);
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 10_000,
        timeout: 20_000,
      },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [
    activeOrganizationId,
    user?.id,
    canShare,
    enabled,
    locationRequired,
    verificationKey,
    signOut,
  ]);

  if (!showRequiredGate) return null;

  return <AdminDialog
    open
    onClose={() => undefined}
    title="Localização obrigatória"
    description="O compartilhamento da localização é obrigatório para este usuário enquanto estiver usando o sistema."
    minimizable={false}
    closable={false}
    className="max-w-lg"
    footer={<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <AdminButton variant="secondary" disabled={activationBusy} onClick={() => void signOut()}>
        Sair
      </AdminButton>
      <AdminButton
        loading={activationBusy}
        loadingText="Ativando..."
        onClick={() => void activateBrowserTracking()}
      >
        Ativar localização
      </AdminButton>
    </div>}
  >
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-xl border border-primary/15 bg-primary-soft/50 p-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
          <MapPin size={20} />
        </span>
        <p className="text-sm font-bold text-foreground">Ative a localização do navegador para continuar.</p>
      </div>

      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
        <p className="text-xs leading-5">
          Esta exigência está ativada para o seu usuário. Se você recusar a permissão, a sessão será encerrada imediatamente. Se não ativar em até 1 minuto, o sistema fará logout automaticamente.
        </p>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Tempo restante</span>
        <strong className="font-mono text-lg font-black text-foreground">
          00:{String(secondsLeft).padStart(2, "0")}
        </strong>
      </div>

      {gateError && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-bold leading-5 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
        {gateError}
      </div>}
    </div>
  </AdminDialog>;
}
