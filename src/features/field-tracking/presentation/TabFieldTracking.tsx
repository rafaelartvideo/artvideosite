import {LogisticsTileLayer} from "./LogisticsTileLayer";
import { STATUS_TONE_CLASSES, STATUS_TONE_HEX } from "@/shared/domain/status-tone";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  ChevronLeft,
  Truck,
  Trash2,
  Route,
  ChartNoAxesCombined,
  ExternalLink,
  CarFront,
  Copy,
  Calculator,
  Crosshair,
  MapPinned,
  Navigation,
  Plus,
  Server,
  Settings2,
  Smartphone,
  UserRound,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  CircleMarker,
  MapContainer,
  Popup,
  Polyline,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { JourneyMapResize } from "./JourneyMapSupport";
import { LiveVehicleMarker } from "./LiveVehicleMarker";
import { useLogisticsRealtime } from "./useLogisticsRealtime";
import { FleetWorkspace } from "./FleetWorkspace";
import { LogisticsMetricsWorkspace } from "./LogisticsMetricsWorkspace";
import {listFleet} from "../infrastructure/logistics.repository";
import {listJobs} from "../infrastructure/logistics-jobs.repository";
import {logisticsMetrics} from "../infrastructure/logistics-pilot.repository";
import {defaultPeriod,periodBounds} from "../domain/report-period.mjs";
import { useAuth } from "@/lib/auth";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { cn } from "@/shared/domain/formatters";
import { AdminButton, AdminCard, AdminDialog, AdminIconButton, AdminModalMenu, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { LiveJourneysPanel } from "./LiveJourneysPanel";
import { TrackingDiagnostics, TrackingSettingsForm } from "./TrackingSettingsViews";
import { AppNotificationsView } from "./AppNotificationsView";
import { FuelPricesSettings } from "./FuelPricesSettings";
import { CostCalculatorDialog } from "./CostCalculatorDialog";
import type { JourneyDraft } from "./RouteCostPlanner";
import { listLiveJourneys } from "../infrastructure/tracking-live.repository";
import { AdminSubsectionTabs, type AdminSubsectionItem } from "@/shared/ui/admin/AdminSubsectionTabs";
import { AdminSelect, FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { LifecycleStatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import {
  fieldTrackingStatus,
  fieldTrackingStatusLabel,
  type FieldTrackingStatus,
  type FieldTrackingUnit,
  type FieldTrackingUnitType,
} from "../domain/field-tracking";
import { currentSpeedKmh, summarizeFieldTrip } from "../domain/field-trip.mjs";
import {
  listRecentFieldTrackingPoints,
  isMyLogisticsDriver,
  deleteFieldTrackingUnit,
  createTraccarFieldTrackingUnit,
  getTraccarForwardIntegration,
  listFieldTrackingUnits,
  rotateTraccarFieldTrackingIdentifier,
  rotateTraccarForwardToken,
  stopMyFieldTracking,
  subscribeFieldTracking,
  TRACCAR_INGEST_URL,
  updateMyFieldLocation,
  type TraccarDeviceSetup,
  type TraccarForwardIntegration,
} from "../infrastructure/field-tracking.repository";
import {
  isFieldTrackingEnabled,
  setFieldTrackingEnabled,
} from "./FieldTrackingReporter";

const BRAZIL_CENTER: [number, number] = [-14.235, -51.9253];

const TYPE_OPTIONS = [
  { value: "", label: "Todos os rastreadores" },
  { value: "technician", label: "Técnicos" },
  { value: "vehicle", label: "Veículos" },
  { value: "device", label: "Dispositivos" },
];

const MANAGED_TYPE_OPTIONS = [
  { value: "technician", label: "Técnico" },
  { value: "vehicle", label: "Veículo" },
  { value: "device", label: "Celular / dispositivo" },
];

const IDENTIFIER_OPTIONS = [
  { value: "", label: "Sem identificador" },
  { value: "plate", label: "Placa" },
  { value: "imei", label: "IMEI" },
  { value: "serial", label: "Número de série" },
  { value: "other", label: "Outro" },
];

const STATUS_OPTIONS = [
  { value: "", label: "Todos os status" },
  { value: "online", label: "Ao vivo" },
  { value: "stationary", label: "Sinal atrasado" },
  { value: "lost", label: "Sem sinal" },
  { value: "paused", label: "Pausados" },
  { value: "unknown", label: "Sem posição" },
];

function unitIcon(type: FieldTrackingUnitType) {
  if (type === "vehicle") return CarFront;
  if (type === "device") return Smartphone;
  return UserRound;
}

function trackingTone(status: FieldTrackingStatus) {
  return status === "online" ? "success" as const
    : status === "stationary" ? "warning" as const
    : status === "lost" ? "danger" as const : "neutral" as const;
}
function statusColor(status: FieldTrackingStatus) {
  return STATUS_TONE_HEX[trackingTone(status)];
}
function statusClasses(status: FieldTrackingStatus) {
  return STATUS_TONE_CLASSES[trackingTone(status)].badge;
}

function formatLastSeen(value?: string | null, now = Date.now()) {
  if (!value) return "Sem atualização";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Sem atualização";
  const diffSeconds = Math.max(0, Math.floor((now - date.getTime()) / 1000));
  if (diffSeconds < 60) return `há ${diffSeconds}s`;
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function formatStatusTime(status: FieldTrackingStatus, value?: string | null, now = Date.now()) {
  const elapsed = formatLastSeen(value, now);
  if (status === "stationary") return `Último sinal ${elapsed}`;
  return elapsed;
}

function MapViewport({
  units,
  selectedId,
}: {
  units: FieldTrackingUnit[];
  selectedId: string | null;
}) {
  const map = useMap();

  const selected = selectedId ? units.find(unit => unit.id === selectedId) : null;
  const selectedLat = selected?.latitude ?? null;
  const selectedLon = selected?.longitude ?? null;
  const membership = units.filter(unit=>unit.latitude!=null&&unit.longitude!=null).map(unit=>unit.id).sort().join(",");
  const pointsKey = JSON.stringify(units.filter(unit => unit.latitude != null && unit.longitude != null).map(unit => [Number(unit.latitude), Number(unit.longitude)]));
  const lastFit=useRef("");
  const lastSelected=useRef<string|null>(null);
  useEffect(() => {
    if (selectedLat != null && selectedLon != null) {
      const p:[number,number]=[Number(selectedLat),Number(selectedLon)];
      if(lastSelected.current!==selectedId)map.flyTo(p,Math.max(map.getZoom(),15),{duration:.65});
      else if(!map.getBounds().pad(-.22).contains(p))map.panTo(p,{animate:true,duration:.65});
      lastSelected.current=selectedId;
      return;
    }
    lastSelected.current=null;
    // Do not reset the user's zoom and pan on each incoming GPS update.
    if(lastFit.current===membership)return;
    lastFit.current=membership;
    const points = JSON.parse(pointsKey) as [number, number][];
    if (points.length === 1) map.setView(points[0], 14);
    else if (points.length > 1) map.fitBounds(points, { padding: [44, 44], maxZoom: 15 });
  }, [map, selectedId, selectedLat, selectedLon, membership, pointsKey]);

  return null;
}

function Metric({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}) {
  return <AdminCard className="flex min-h-[72px] items-center gap-3 p-3">
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
      <Icon size={17} />
    </span>
    <span className="min-w-0">
      <strong className="block text-xl font-black leading-none text-foreground">{value}</strong>
      <span className="mt-1 block truncate text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</span>
    </span>
  </AdminCard>;
}

type Workspace = "map" | "operations" | "fleet" | "metrics";
const WORKSPACES: AdminSubsectionItem<Workspace>[] = [
  {id:"map",label:"Mapa",Icon:MapPinned},
  {id:"operations",label:"Operações",Icon:Route},
  {id:"fleet",label:"Frota",Icon:Truck},
  {id:"metrics",label:"Indicadores",Icon:ChartNoAxesCombined},
];
export function TabFieldTracking({onBack}:{onBack:()=>void}) {
  const { user, employee, activeOrganizationId, hasPermission, hasModule } = useAuth();
  const queryClient = useQueryClient();
  const driver = useQuery({ queryKey: ["my-logistics-driver", activeOrganizationId, user?.id], queryFn: () => isMyLogisticsDriver(activeOrganizationId!), enabled: Boolean(activeOrganizationId && user?.id && hasModule("field_tracking")), refetchInterval: 30_000, retry: false });
  const generalTrackingAllowed = driver.data === false && !driver.isError;
  const locationRequired = generalTrackingAllowed && hasModule("field_tracking")
    && employee?.is_active !== false
    && employee?.field_tracking_prompt_on_login === true;
  const canView = hasPermission("field_tracking.view");
  const canShare = generalTrackingAllowed && (hasPermission("field_tracking.share") || locationRequired);
  const canManage = hasPermission("field_tracking.manage");
  const canViewCosts = canView && hasPermission("field_tracking.costs.view");
  const [calculatorOpen,setCalculatorOpen] = useState(false);
  const [journeyDraft,setJourneyDraft] = useState<JourneyDraft|null>(null);
  const [now, setNow] = useState(Date.now());
  const [workspace,setWorkspace] = useState<Workspace>("map");
  const [metricsRange]=useState(()=>periodBounds(defaultPeriod()) as {from:string;to:string});
  useEffect(() => { setWorkspace("map"); }, [activeOrganizationId, canView, canManage]);
  const [typeFilter, setTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [detailOpen,setDetailOpen] = useState(false);
  const [settingsOpen,setSettingsOpen] = useState(false);
  const [settingsView,setSettingsView] = useState<"menu"|"gps"|"diagnostics"|"notices"|"costs">("menu");
  const selectTracker = (id:string) => { if(id!==selectedId)setHistoryOpen(false);setSelectedId(id);setDetailOpen(true); };
  const [historyHours, setHistoryHours] = useState<1 | 6 | 24>(6);
  useEffect(() => { setSelectedId(null); setCalculatorOpen(false); setJourneyDraft(null); setHistoryOpen(false); setDetailOpen(false); setSettingsOpen(false); setTrackerDialogOpen(false); setServerDialogOpen(false); setManualDialogOpen(false); setIdentifierResetUnit(null); setDeleteUnit(null); setTraccarSetup(null); setServerToken(""); setServerInfo(null); }, [activeOrganizationId]);
  useEffect(()=>{if(workspace!=="map"){setDetailOpen(false);setHistoryOpen(false);}},[workspace]);
  const [trackingEnabled, setTrackingEnabledState] = useState(false);
  const [trackingBusy, setTrackingBusy] = useState(false);
  const [trackerDialogOpen, setTrackerDialogOpen] = useState(false);
  const [trackerSaving, setTrackerSaving] = useState(false);
  const [deleteUnit, setDeleteUnit] = useState<FieldTrackingUnit | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [identifierResetUnit, setIdentifierResetUnit] = useState<FieldTrackingUnit | null>(null);
  const [traccarSetup, setTraccarSetup] = useState<TraccarDeviceSetup | null>(null);
  const [serverDialogOpen, setServerDialogOpen] = useState(false);
  const [manualDialogOpen, setManualDialogOpen] = useState(false);
  const [serverBusy, setServerBusy] = useState(false);
  const [serverToken, setServerToken] = useState("");
  const [serverInfo, setServerInfo] = useState<TraccarForwardIntegration | null>(null);
  const [trackerForm, setTrackerForm] = useState({
    name: "",
    unitType: "technician" as "technician" | "vehicle" | "device",
    identifierType: "imei" as "" | "plate" | "imei" | "serial" | "other",
    identifierValue: "",
  });
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);

  useEffect(() => {
    setTrackingEnabledState(isFieldTrackingEnabled(activeOrganizationId, user?.id));
  }, [activeOrganizationId, user?.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const unitsQuery = useQuery({
    queryKey: ["field-tracking-units", activeOrganizationId],
    enabled: Boolean(activeOrganizationId && canView),
    queryFn: () => listFieldTrackingUnits(activeOrganizationId!),
    staleTime:30000,gcTime:30*60_000,
  });

  // Uma consulta traz todos os motoristas em jornada; o intervalo cobre quem ficou sem sinal.
  const liveQuery = useQuery({
    queryKey: ["logistics-live-journeys", activeOrganizationId],
    enabled: Boolean(activeOrganizationId && canView && canManage && (workspace === "map" || settingsOpen)),
    queryFn: () => listLiveJourneys(activeOrganizationId!),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  useEffect(() => {
    if (!activeOrganizationId || !canView) return;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeFieldTracking(activeOrganizationId, () => {
      if (pending !== undefined) return;
      pending = setTimeout(() => {
        pending = undefined;
        void queryClient.invalidateQueries({ queryKey: ["field-tracking-units", activeOrganizationId] });
        void queryClient.invalidateQueries({ queryKey: ["logistics-live-journeys", activeOrganizationId] });
      }, 1500);
    });
    return () => { if (pending !== undefined) clearTimeout(pending); unsubscribe(); };
  }, [activeOrganizationId, canView, queryClient]);

  useEffect(()=>{if(!activeOrganizationId||!canView||!canManage||!unitsQuery.isSuccess)return;const org=activeOrganizationId;void queryClient.prefetchQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),staleTime:60000,gcTime:30*60_000,retry:false});void queryClient.prefetchQuery({queryKey:["logistics-jobs",org],queryFn:()=>listJobs(org),staleTime:30000,gcTime:30*60_000,retry:false});void queryClient.prefetchQuery({queryKey:["logistics-metrics",org,metricsRange.from,metricsRange.to],queryFn:()=>logisticsMetrics(org,metricsRange.from,metricsRange.to),staleTime:60000,gcTime:30*60_000,retry:false});},[activeOrganizationId,canView,canManage,queryClient,unitsQuery.isSuccess,metricsRange]);
  const mapFleet=useQuery({queryKey:["logistics-fleet",activeOrganizationId],queryFn:()=>listFleet(activeOrganizationId!),enabled:workspace==="map"&&Boolean(activeOrganizationId&&canView&&canManage),staleTime:60000,gcTime:30*60_000,retry:false});
  useLogisticsRealtime(workspace==="map"&&canView&&canManage?activeOrganizationId??"":"",false);
  const vehicleByTracker=useMemo(()=>new Map((mapFleet.data?.activeShifts??[]).filter(s=>!s.start_pending&&!s.ended_at).map(s=>{const vehicle=mapFleet.data?.vehicles.find(v=>v.id===s.vehicle_id);const driver=mapFleet.data?.drivers.find(d=>d.id===s.driver_id);const employee=mapFleet.data?.employees.find(e=>e.id===driver?.employee_id);return [s.tracker_id,{vehicle,driverName:employee?.full_name} ] as const;})),[mapFleet.data]);
  const units = unitsQuery.data || [];
  const enriched = useMemo(
    () => units.map(unit => ({ ...unit, trackingStatus: fieldTrackingStatus(unit, now) })),
    [units, now],
  );
  const visibleUnits = enriched.filter(unit => {
    if (typeFilter && (vehicleByTracker.has(unit.id)?"vehicle":unit.unit_type) !== typeFilter) return false;
    if (statusFilter && unit.trackingStatus !== statusFilter) return false;
    return true;
  });
  const mappedUnits = visibleUnits.filter(unit => unit.latitude != null && unit.longitude != null);
  const online = enriched.filter(unit => unit.trackingStatus === "online").length;
  const lost = enriched.filter(unit => unit.trackingStatus === "lost").length;
  const technicians = enriched.filter(unit => unit.unit_type === "technician"&&!vehicleByTracker.has(unit.id)).length;
  const vehicles = enriched.filter(unit => unit.unit_type === "vehicle"||vehicleByTracker.has(unit.id)).length;
  const selectedUnit = visibleUnits.find(unit => unit.id === selectedId && unit.organization_id === activeOrganizationId);
  const historyQuery = useQuery({
    queryKey: ["field-trip-history", activeOrganizationId, selectedUnit?.id, historyHours],
    enabled: Boolean(workspace === "map" && canView && activeOrganizationId && selectedUnit && historyOpen),
    queryFn: () => listRecentFieldTrackingPoints(activeOrganizationId!, selectedUnit!.id, historyHours),
    staleTime: 60000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const trip = useMemo(() => historyQuery.data ? summarizeFieldTrip(historyQuery.data.points) : null, [historyQuery.data]);
  const moving = enriched.filter(unit => (unit.unit_type === "vehicle" || vehicleByTracker.has(unit.id)) && (currentSpeedKmh(unit, now) ?? 0) >= 3).length;

  const enableTracking = () => {
    if (!activeOrganizationId || !user?.id || !canShare) return;
    if (!navigator.geolocation) {
      setToast({ msg: "Este dispositivo não disponibiliza geolocalização no navegador.", type: "error" });
      return;
    }

    setTrackingBusy(true);
    navigator.geolocation.getCurrentPosition(
      position => {
        void updateMyFieldLocation(activeOrganizationId, {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          speed: position.coords.speed,
          heading: position.coords.heading,
          recordedAt: new Date(position.timestamp).toISOString(),
          deviceLabel: /Android/i.test(navigator.userAgent)
            ? "Android"
            : /iPhone/i.test(navigator.userAgent)
              ? "iPhone"
              : /iPad/i.test(navigator.userAgent)
                ? "iPad"
                : /Windows/i.test(navigator.userAgent)
                  ? "Windows"
                  : "Navegador",
        }).then(() => {
          setFieldTrackingEnabled(activeOrganizationId, user.id, true);
          setTrackingEnabledState(true);
          setToast({ msg: "Rastreamento deste dispositivo ativado.", type: "success" });
          void unitsQuery.refetch();
        }).catch(error => {
          setToast({ msg: `Não foi possível iniciar o rastreamento: ${systemErrorMessage(error)}`, type: "error" });
        }).finally(() => setTrackingBusy(false));
      },
      error => {
        setTrackingBusy(false);
        setToast({
          msg: error.code === error.PERMISSION_DENIED
            ? "Permita o acesso à localização para iniciar o rastreamento."
            : "Não foi possível obter a localização deste dispositivo.",
          type: "error",
        });
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
  };

  const disableTracking = async () => {
    if (!activeOrganizationId || !user?.id) return;
    setTrackingBusy(true);
    try {
      setFieldTrackingEnabled(activeOrganizationId, user.id, false);
      await stopMyFieldTracking(activeOrganizationId);
      setTrackingEnabledState(false);
      setToast({ msg: "Rastreamento pausado neste dispositivo.", type: "success" });
      await unitsQuery.refetch();
    } catch (error) {
      setToast({ msg: `Não foi possível pausar o rastreamento: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setTrackingBusy(false);
    }
  };

  const openNewTracker = () => {
    setTraccarSetup(null);
    setTrackerForm({
      name: "",
      unitType: "technician",
      identifierType: "imei",
      identifierValue: "",
    });
    setTrackerDialogOpen(true);
  };

  const handleCreateTracker = async () => {
    if (!activeOrganizationId || !canManage || !trackerForm.name.trim()) return;
    const identifier = trackerForm.identifierValue.trim();
    if (trackerForm.identifierType === "imei" && identifier && !/^\d{15}$/.test(identifier.replace(/\D/g, ""))) {
      setToast({ msg: "IMEI deve possuir 15 dígitos.", type: "error" });
      return;
    }

    setTrackerSaving(true);
    try {
      const setup = await createTraccarFieldTrackingUnit(activeOrganizationId, {
        unitType: trackerForm.unitType,
        name: trackerForm.name.trim(),
        identifierType: trackerForm.identifierType || null,
        identifierValue: identifier || null,
      });
      setTraccarSetup(setup);
      setToast({ msg: "Rastreador criado. Configure estes dados no Traccar Client.", type: "success" });
      await unitsQuery.refetch();
    } catch (error) {
      setToast({ msg: `Não foi possível criar o rastreador: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setTrackerSaving(false);
    }
  };

  const regenerateTraccarIdentifier = async (unit: FieldTrackingUnit) => {
    if (!activeOrganizationId || !canManage) return;
    setTrackerSaving(true);
    try {
      const identifier = await rotateTraccarFieldTrackingIdentifier(activeOrganizationId, unit.id);
      setTraccarSetup({
        unit_id: unit.id,
        unit_name: unit.name,
        device_identifier: identifier,
      });
      setIdentifierResetUnit(null);
      setTrackerDialogOpen(true);
      setToast({ msg: "Novo identificador gerado. Atualize o Device Identifier no Traccar Client para continuar recebendo posições.", type: "success" });
      await unitsQuery.refetch();
    } catch (error) {
      setToast({ msg: `Não foi possível gerar um novo identificador: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setTrackerSaving(false);
    }
  };

  const confirmDeleteTracker = async () => {
    if (!deleteUnit || deleting || !canManage || deleteUnit.organization_id !== activeOrganizationId) return;
    const unit = deleteUnit;
    setDeleting(true);
    try {
      await deleteFieldTrackingUnit(unit.organization_id, unit.id);
      if (selectedId === unit.id) { setSelectedId(null); setDetailOpen(false); setHistoryOpen(false); }
      setDeleteUnit(null);
      setToast({ msg: "Rastreador excluído.", type: "success" });
      await queryClient.invalidateQueries({ queryKey: ["field-tracking-units", unit.organization_id] });
      await queryClient.invalidateQueries({ queryKey: ["logistics-fleet", unit.organization_id] });
    } catch (error) {
      setToast({ msg: systemErrorMessage(error), type: "error" });
    } finally { setDeleting(false); }
  };

  const openServerConfig = async () => {
    if (!activeOrganizationId || !canManage) return;
    setServerDialogOpen(true);
    setServerToken("");
    setServerBusy(true);
    try {
      setServerInfo(await getTraccarForwardIntegration(activeOrganizationId));
    } catch (error) {
      setToast({ msg: `Não foi possível carregar a integração: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setServerBusy(false);
    }
  };

  const rotateServerToken = async () => {
    if (!activeOrganizationId || !canManage) return;
    setServerBusy(true);
    try {
      const result = await rotateTraccarForwardToken(activeOrganizationId);
      setServerToken(result.token);
      setServerInfo(current => ({
        configured: true,
        token_hint: result.token_hint,
        last_received_at: current?.last_received_at ?? null,
      }));
      setToast({ msg: "Token do Traccar Server gerado. Copie agora; ele não será exibido novamente.", type: "success" });
    } catch (error) {
      setToast({ msg: `Não foi possível gerar o token: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setServerBusy(false);
    }
  };

  const copyValue = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setToast({ msg: `${label} copiado.`, type: "success" });
    } catch {
      setToast({ msg: "Não foi possível copiar automaticamente.", type: "error" });
    }
  };

  const traccarForwardSnippet = serverToken
    ? `<entry key='forward.type'>json</entry>\n<entry key='forward.url'>${TRACCAR_INGEST_URL}</entry>\n<entry key='forward.header'>Authorization: Bearer ${serverToken}</entry>\n<entry key='forward.retry.enable'>true</entry>`
    : "";

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}

    <PageHeader
      className={canView&&canManage?"shrink-0 border-b-0 !gap-2 pb-0":"shrink-0 !gap-2 !pb-3"}
      title={<span className="flex min-w-0 flex-wrap items-center gap-2.5">
        <AdminIconButton ariaLabel="Voltar" onClick={onBack} className="!size-9 !shrink-0"><ChevronLeft size={20}/></AdminIconButton><span>Mapa de Campo</span>
        {canShare&&workspace==="map"&&<span title="Compartilhamento de localização neste dispositivo"><LifecycleStatusBadge status={trackingEnabled?"Ativado":"Desativado"}/></span>}
      </span>}
      subtitle="Acompanhe rastreadores, veículos, coletas e entregas."
      actions={<>
        {canShare&&employee?.id&&hasPermission("field_tracking.share")&&<AdminButton variant="secondary" onClick={()=>window.location.assign("/admin/motorista")}><ExternalLink size={16}/> Painel do motorista</AdminButton>}
        {canViewCosts&&<AdminButton variant="secondary" onClick={()=>setCalculatorOpen(true)}><Calculator size={16}/> Calcular custos</AdminButton>}
        {workspace==="map"&&(canShare||canManage)&&<AdminButton variant="secondary" onClick={()=>{setSettingsView("menu");setSettingsOpen(true);}}><Settings2 size={16}/> Configurações</AdminButton>}
        {workspace==="map"&&canManage&&<AdminButton onClick={openNewTracker}><Plus size={16}/> Novo rastreador</AdminButton>}
      </>}
    />
    {canView&&canManage&&<div className="shrink-0"><AdminSubsectionTabs value={workspace} items={WORKSPACES} onChange={value=>{setWorkspace(value);setDetailOpen(false);setHistoryOpen(false);}} ariaLabel="Seções do Mapa de Campo"/></div>}
    <div className={workspace==="map"?"contents":"min-h-0 flex-1 overflow-y-auto overscroll-contain"}>
    {workspace==="metrics" && canView && canManage && activeOrganizationId ? <LogisticsMetricsWorkspace key={activeOrganizationId} org={activeOrganizationId}/> : workspace==="operations" && canView && canManage && activeOrganizationId ? <FleetWorkspace key={activeOrganizationId+":operations"} organizationId={activeOrganizationId} units={units} mode="operations" journeyDraft={journeyDraft} onDraftConsumed={()=>setJourneyDraft(null)}/> : workspace==="fleet" && canView && canManage && activeOrganizationId ? <FleetWorkspace key={activeOrganizationId} organizationId={activeOrganizationId} units={units}/> : !canView ? (
      <AdminCard className="p-8 text-center">
        <Navigation className="mx-auto text-primary" size={28} />
        <h2 className="mt-3 text-base font-black text-foreground">Rastreamento do dispositivo</h2>
        <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">
          Seu perfil pode compartilhar a própria localização, mas não possui permissão para visualizar o mapa e a posição dos demais rastreadores.
        </p>
      </AdminCard>
    ) : unitsQuery.isPending ? <div className="min-h-24" aria-busy="true"/> : (
      <>
        {unitsQuery.isError&&<div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">Não foi possível consultar os rastreadores.<AdminButton variant="secondary" onClick={()=>void unitsQuery.refetch()}>Tentar novamente</AdminButton></div>}
        <div className="grid shrink-0 auto-cols-[minmax(145px,1fr)] grid-flow-col gap-2 overflow-x-auto lg:auto-cols-auto lg:grid-flow-row lg:grid-cols-5 lg:gap-3">
          <Metric label="Ao vivo" value={online} icon={Wifi} />
          <Metric label="Sem sinal" value={lost} icon={WifiOff} />
          <Metric label="Técnicos" value={technicians} icon={UserRound} />
          <Metric label="Veículos em movimento" value={moving} icon={Navigation} />
          <Metric label="Veículos" value={vehicles} icon={CarFront} />
        </div>

        {selectedUnit && <AdminDialog open={detailOpen} onClose={()=>setDetailOpen(false)} title="Detalhes do rastreador" className="max-w-xl" footer={<div className="flex justify-end"><AdminButton variant="secondary" onClick={()=>setDetailOpen(false)}>Fechar</AdminButton></div>}>
          <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-black text-foreground">{selectedUnit.name}</p>
              <p className="text-xs text-muted-foreground">Velocidade atual: {currentSpeedKmh(selectedUnit, now) == null ? "Não disponível" : currentSpeedKmh(selectedUnit, now) + " km/h"}</p>
            </div>
            <AdminButton variant="secondary" onClick={() => setHistoryOpen(value => !value)}>
              {historyOpen ? "Ocultar percurso" : "Consultar percurso"}
            </AdminButton>
          </div>
          {historyOpen && <div className="space-y-3 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <AdminSelect value={String(historyHours)} onValueChange={value => setHistoryHours(Number(value) as 1 | 6 | 24)}
                options={[{ value: "1", label: "Última hora" }, { value: "6", label: "Últimas 6 horas" }, { value: "24", label: "Últimas 24 horas" }]}
                ariaLabel="Período do percurso" />
              <AdminButton variant="secondary" loading={historyQuery.isFetching} onClick={() => void historyQuery.refetch()}>Atualizar</AdminButton>
            </div>
            {historyQuery.isPending ? <p className="text-xs text-muted-foreground">Consultando percurso...</p> :
              historyQuery.isError ? <p role="alert" className="text-sm text-red-600">Não foi possível consultar o percurso. Tente atualizar.</p> :
              trip && historyQuery.data && <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div><p className="text-xs text-muted-foreground">Distância GPS estimada</p><strong className="text-xl text-foreground">{trip.segments.length ? trip.distanceKm.toLocaleString("pt-BR", { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + " km" : "—"}</strong></div>
                  <div><p className="text-xs text-muted-foreground">Pontos recebidos</p><strong className="text-xl text-foreground">{historyQuery.data.points.length}</strong></div>
                  <div><p className="text-xs text-muted-foreground">Lacunas / pontos rejeitados</p><strong className="text-xl text-foreground">{trip.gaps + trip.rejected}</strong></div>
                </div>
                <p className="text-xs text-muted-foreground">Percurso observado, não odômetro. Trechos sem sinal e saltos são ignorados. A distância pode estar incompleta. {historyQuery.data.limited ? "Limite de 1.000 pontos atingido: reduza o período para consultar um trecho mais completo." : ""}</p>
                {!trip.segments.length && <p className="text-xs text-muted-foreground">Não há deslocamento mensurável com os pontos disponíveis.</p>}
              </>}
          </div>}
          </div>
        </AdminDialog>}
        <AdminCard className="relative isolate z-0 flex min-h-0 flex-1 flex-col overflow-hidden p-0">
          <div className="relative z-20 flex shrink-0 flex-col gap-2 border-b border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-black text-foreground">Posições em tempo real</p>
            <div className="grid w-full min-w-0 gap-2 sm:w-auto sm:grid-cols-[220px_180px]">
              <div className="min-w-0">
                <AdminSelect
                  value={typeFilter}
                  onValueChange={setTypeFilter}
                  options={TYPE_OPTIONS}
                  ariaLabel="Filtrar tipo de rastreador"
                  className="min-w-0"
                />
              </div>
              <div className="min-w-0">
                <AdminSelect
                  value={statusFilter}
                  onValueChange={setStatusFilter}
                  options={STATUS_OPTIONS}
                  ariaLabel="Filtrar status do rastreador"
                  className="min-w-0"
                />
              </div>
            </div>
          </div>

          <div className="relative z-0 grid min-h-0 flex-1 grid-rows-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-1">
            <div className="field-tracking-map-shell relative isolate z-0 min-h-0 min-w-0 overflow-hidden border-b border-border lg:border-b-0 lg:border-r">
              <MapContainer
                center={BRAZIL_CENTER}
                zoom={4}
                scrollWheelZoom
                className="field-tracking-map relative z-0 h-full w-full bg-muted"
              >
                <JourneyMapResize/>
                <LogisticsTileLayer org={activeOrganizationId??""}/>
                <MapViewport units={mappedUnits} selectedId={selectedId} />
                {historyOpen && selectedUnit && !historyQuery.isError && trip && <Polyline positions={trip.segments as [number, number][][]} pathOptions={{ color: "#059669", weight: 4, opacity: 0.95, dashArray: "8 10" }} />}
                {mappedUnits.map(unit => {
                  const status = unit.trackingStatus;
                  const color = statusColor(status);
                  const point: [number, number] = [Number(unit.latitude), Number(unit.longitude)];
                  const assignment=vehicleByTracker.get(unit.id);
                  const isVehicle=unit.unit_type==="vehicle"||Boolean(assignment);
                  const live=status==="online"&&Boolean(unit.last_recorded_at&&now-Date.parse(unit.last_recorded_at)<120000);
                  const popup=<Popup>
                        <div className="min-w-[170px]">
                          <strong>{assignment?.driverName??unit.name}</strong>{assignment?.vehicle&&<div>{assignment.vehicle.name} · {assignment.vehicle.plate}</div>}
                          <div>{status === "stationary" ? formatStatusTime(status, unit.last_seen_at, now) : `${fieldTrackingStatusLabel(status)} · ${formatLastSeen(unit.last_seen_at, now)}`}</div>
                          <div>{unit.tracking_provider === "traccar_client" ? "Traccar Client" : unit.tracking_provider === "traccar_server" ? "Traccar Server" : "Navegador"}</div>
                          {currentSpeedKmh(unit, now) != null && <div>Velocidade: {currentSpeedKmh(unit, now)} km/h</div>}
                          {unit.battery_level != null && <div>Bateria: {Math.round(Number(unit.battery_level))}%{unit.charging ? " · carregando" : ""}</div>}
                          {unit.accuracy_m != null && <div>Precisão: ~{Math.round(Number(unit.accuracy_m))} m</div>}
                        </div>
                      </Popup>;
                  return isVehicle?<LiveVehicleMarker key={unit.id} position={point} heading={unit.heading} recordedAt={unit.last_recorded_at} live={live} moving={(currentSpeedKmh(unit,now)??0)>=3} color={assignment?.vehicle?.color_hex} eventHandlers={{click:()=>setSelectedId(unit.id)}}>{popup}</LiveVehicleMarker>:<CircleMarker key={unit.id} center={point} radius={8} eventHandlers={{click:()=>setSelectedId(unit.id)}} pathOptions={{color:"#fff",fillColor:color,fillOpacity:1,weight:3}}>{popup}</CircleMarker>;
                })}
              </MapContainer>

              {mappedUnits.length === 0 && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
                <div className="rounded-xl border border-border bg-card/95 px-5 py-4 text-center shadow-lg backdrop-blur">
                  <MapPinned className="mx-auto text-primary" size={24} />
                  <p className="mt-2 text-sm font-black text-foreground">Nenhuma posição disponível</p>
                  <p className="mt-1 text-xs text-muted-foreground">Ative um dispositivo de campo para o primeiro ponto aparecer no mapa.</p>
                </div>
              </div>}
            </div>

            <aside className="relative z-10 min-h-0 min-w-0 overflow-y-auto overscroll-contain bg-card">
              {canManage && <LiveJourneysPanel data={liveQuery.data} fetchedAt={liveQuery.dataUpdatedAt} selectedId={selectedId} onSelect={selectTracker} />}
              <div className="sticky top-0 z-10 border-b border-border bg-card px-4 py-3">
                <p className="text-xs font-black uppercase tracking-[0.1em] text-muted-foreground">
                  Rastreadores ({visibleUnits.length})
                </p>
              </div>
              <div className="divide-y divide-border">
                {visibleUnits.map(unit => {
                  const Icon = unitIcon(vehicleByTracker.has(unit.id)?"vehicle":unit.unit_type);
                  const status = unit.trackingStatus;
                  return <div
                    key={unit.id}
                    className={cn(
                      "flex items-stretch transition-colors hover:bg-muted",
                      selectedId === unit.id && "bg-primary-soft",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => selectTracker(unit.id)}
                      className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3 text-left"
                    >
                      <span className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">
                        <Icon size={16} />
                        <span
                          className={cn("absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-card", status === "online" && "field-tracking-live-dot")}
                          style={{ backgroundColor: statusColor(status) }}
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-black text-foreground">{vehicleByTracker.get(unit.id)?.driverName??unit.name}</span>
                        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                          {vehicleByTracker.get(unit.id)?.vehicle?`${vehicleByTracker.get(unit.id)?.vehicle?.name} · ${vehicleByTracker.get(unit.id)?.vehicle?.plate}`:unit.identifier_value
                            ? `${unit.identifier_type === "plate" ? "Placa" : unit.identifier_type === "imei" ? "IMEI" : unit.identifier_type === "serial" ? "Série" : "ID"}: ${unit.identifier_value}`
                            : unit.device_label || (unit.unit_type === "vehicle" ? "Veículo" : unit.unit_type === "device" ? "Dispositivo" : "Técnico")}
                        </span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-2">
                          <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-wide", statusClasses(status))}>
                            {fieldTrackingStatusLabel(status)}
                          </span>
                          <span className="text-[9px] font-semibold text-muted-foreground">{status === "stationary" ? formatStatusTime(status, unit.last_seen_at, now) : formatLastSeen(unit.last_seen_at, now)}</span>
                          {currentSpeedKmh(unit, now) != null && <span className="text-[9px] font-semibold text-muted-foreground">{currentSpeedKmh(unit, now)} km/h</span>}
                          {unit.battery_level != null && <span className="text-[9px] font-semibold text-muted-foreground">{Math.round(Number(unit.battery_level))}% bateria</span>}
                        </span>
                      </span>
                      <Crosshair size={14} className="mt-2 shrink-0 text-primary" />
                    </button>
                    {canManage && unit.tracking_provider !== "native" && <button
                      type="button"
                      onClick={() => setIdentifierResetUnit(unit)}
                      title="Reconfigurar Device Identifier do Traccar Client"
                      aria-label={`Reconfigurar ${unit.name} no Traccar Client`}
                      className="flex w-10 shrink-0 items-center justify-center border-l border-border text-muted-foreground transition-colors hover:text-primary"
                    >
                      <Smartphone size={15} />
                    </button>}
                    {canManage && <div className="flex shrink-0 items-center px-2">
                      <AdminIconButton variant="quaternary" ariaLabel="Excluir rastreador" title="Excluir rastreador" onClick={() => setDeleteUnit(unit)}><Trash2 size={15} /></AdminIconButton>
                    </div>}
                  </div>;
                })}
                {visibleUnits.length === 0 && <div className="p-6 text-center text-xs font-semibold text-muted-foreground">
                  Nenhum rastreador corresponde aos filtros.
                </div>}
              </div>
            </aside>
          </div>

          <div
            className="flex shrink-0 items-center gap-x-4 gap-y-2 overflow-x-auto whitespace-nowrap border-t border-border px-4 py-2 text-[11px] font-semibold text-muted-foreground"
            aria-label="Legenda das posições do mapa de campo"
          >
            <span className="font-bold text-foreground">Legenda:</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm bg-[#16a34a]" aria-hidden="true" />
              Recebendo posição
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm bg-[#f59e0b]" aria-hidden="true" />
              Sinal atrasado
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm bg-[#dc2626]" aria-hidden="true" />
              Sem sinal há mais de 15 min
            </span>
            {historyOpen && selectedUnit && <span className="inline-flex items-center gap-1.5"><span className="h-1 w-4 rounded bg-[#0131CD]" aria-hidden="true" />Percurso observado</span>}
          </div>
        </AdminCard>

      </>
    )}
    </div>

    <AdminDialog open={Boolean(deleteUnit)} onClose={()=>{if(!deleting)setDeleteUnit(null);}} title="Excluir rastreador" className="max-w-sm" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={deleting} onClick={()=>setDeleteUnit(null)}>Cancelar</AdminButton><AdminButton loading={deleting} onClick={()=>void confirmDeleteTracker()}>Excluir</AdminButton></div>}>
      <p className="text-sm">Excluir <strong>{deleteUnit?.name}</strong> do mapa de campo? O dispositivo deixará de transmitir ao CRM. O histórico das jornadas será preservado.</p>
    </AdminDialog>

    {calculatorOpen&&canViewCosts&&activeOrganizationId&&<CostCalculatorDialog key={activeOrganizationId} org={activeOrganizationId} onClose={()=>setCalculatorOpen(false)} onCreateJourney={canManage?draft=>{setCalculatorOpen(false);setJourneyDraft(draft);setWorkspace("operations");}:undefined}/>}

    <AdminModalMenu viewKey={settingsView} onBack={settingsView==="menu"?undefined:()=>setSettingsView("menu")} open={settingsOpen} onClose={()=>setSettingsOpen(false)} title={settingsView==="gps"?"GPS do aplicativo":settingsView==="diagnostics"?"Diagnóstico dos aparelhos":settingsView==="notices"?"Notificações do aplicativo":settingsView==="costs"?"Combustíveis e custos":"Configurações do Mapa de Campo"} className="max-w-lg" footer={<div className="flex justify-end"><AdminButton variant="secondary" onClick={()=>setSettingsOpen(false)}>Fechar</AdminButton></div>}>
      {settingsView==="gps"&&activeOrganizationId?<TrackingSettingsForm key={activeOrganizationId} org={activeOrganizationId}/>:settingsView==="diagnostics"?<TrackingDiagnostics data={liveQuery.data} fetchedAt={liveQuery.dataUpdatedAt}/>:settingsView==="notices"&&activeOrganizationId?<AppNotificationsView key={activeOrganizationId} org={activeOrganizationId}/>:settingsView==="costs"&&activeOrganizationId&&canViewCosts?<FuelPricesSettings key={activeOrganizationId} org={activeOrganizationId}/>:<div className="divide-y divide-border">
        {canManage&&<div className="flex items-center justify-between gap-3 py-3 first:pt-0"><div><strong className="text-sm">GPS do aplicativo</strong><p className="text-xs text-muted-foreground">Intervalos, precisão, histórico e alertas.</p></div><AdminButton variant="secondary" onClick={()=>setSettingsView("gps")}>Configurar</AdminButton></div>}
        {canManage&&<div className="flex items-center justify-between gap-3 py-3"><div><strong className="text-sm">Diagnóstico dos aparelhos</strong><p className="text-xs text-muted-foreground">Permissões e GPS de quem está em jornada.</p></div><AdminButton variant="secondary" onClick={()=>setSettingsView("diagnostics")}>Ver</AdminButton></div>}
        {canManage&&<div className="flex items-center justify-between gap-3 py-3"><div><strong className="text-sm">Notificações do aplicativo</strong><p className="text-xs text-muted-foreground">Aviso aos motoristas, aparelhos e envios.</p></div><AdminButton variant="secondary" onClick={()=>setSettingsView("notices")}>Abrir</AdminButton></div>}
        {canViewCosts&&<div className="flex items-center justify-between gap-3 py-3 first:pt-0"><div><strong className="text-sm">Combustíveis e custos</strong><p className="text-xs text-muted-foreground">Preços, histórico e valores por veículo.</p></div><AdminButton variant="secondary" onClick={()=>setSettingsView("costs")}>Configurar</AdminButton></div>}
        {canShare&&<div className="space-y-3 py-3 first:pt-0"><div className="flex items-center justify-between gap-2"><strong className="text-sm">Localização deste dispositivo</strong><LifecycleStatusBadge status={trackingEnabled?"Ativado":"Desativado"}/></div><p className="text-sm text-muted-foreground">Compartilhe a localização pelo navegador enquanto estiver em uso.</p><AdminButton variant={trackingEnabled?"secondary":"primary"} loading={trackingBusy} disabled={locationRequired&&trackingEnabled} onClick={()=>trackingEnabled?void disableTracking():enableTracking()}>{trackingEnabled?<WifiOff size={16}/>:<Navigation size={16}/>} {locationRequired&&trackingEnabled?"Localização obrigatória":trackingEnabled?"Pausar compartilhamento":"Ativar compartilhamento"}</AdminButton></div>}
        {canManage&&<div className="flex items-center justify-between gap-3 py-3"><div><strong className="text-sm">Traccar Server</strong><p className="text-xs text-muted-foreground">Integração de rastreadores externos.</p></div><AdminButton variant="secondary" onClick={()=>{setSettingsOpen(false);void openServerConfig();}}>Configurar</AdminButton></div>}
        <div className="flex items-center justify-between gap-3 py-3"><div><strong className="text-sm">Manual do rastreamento</strong><p className="text-xs text-muted-foreground">Como vincular e configurar dispositivos.</p></div><AdminButton variant="secondary" onClick={()=>{setSettingsOpen(false);setManualDialogOpen(true);}}><BookOpen size={16}/> Abrir</AdminButton></div>
      </div>}
    </AdminModalMenu>

    <AdminDialog
      open={manualDialogOpen}
      onClose={() => setManualDialogOpen(false)}
      title="Manual do Mapa de Campo"
      description="Passo a passo para configurar um celular com o Traccar Client e começar a enviar posições ao Union World."
      className="max-w-2xl"
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="border border-border bg-muted/35 p-4">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">1. Instale o aplicativo</p>
            <p className="mt-1 text-sm leading-6 text-foreground">
              Baixe o Traccar Client no celular que será rastreado.
            </p>
            <a
              href="https://www.traccar.org/client/"
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-primary/25 bg-primary-soft px-4 py-2 text-xs font-black text-primary transition-colors hover:bg-primary hover:text-white"
            >
              Baixar Traccar Client
            </a>
          </div>

          <div className="border border-border bg-muted/35 p-4">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">2. Cadastre o rastreador</p>
            <p className="mt-1 text-sm leading-6 text-foreground">
              Em Mapa de Campo, clique em <strong>Novo rastreador</strong>, informe o nome e o tipo do aparelho e conclua o cadastro.
            </p>
          </div>
        </div>

        <div className="border border-border">
          <div className="border-b border-border bg-muted/70 px-4 py-3">
            <p className="text-xs font-black uppercase tracking-[0.12em] text-foreground">Configuração no Traccar Client</p>
          </div>
          <div className="divide-y divide-border">
            <div className="grid gap-1 px-4 py-3 sm:grid-cols-[28px_minmax(0,1fr)]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-soft text-[10px] font-black text-primary">3</span>
              <p className="text-sm leading-6 text-foreground">
                No CRM, após criar o rastreador, copie exatamente o <strong>Server URL</strong> e o <strong>Device Identifier</strong> exibidos na tela.
              </p>
            </div>
            <div className="grid gap-1 px-4 py-3 sm:grid-cols-[28px_minmax(0,1fr)]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-soft text-[10px] font-black text-primary">4</span>
              <p className="text-sm leading-6 text-foreground">
                Abra o Traccar Client, informe o endereço do servidor no campo de servidor e cole o identificador gerado pelo CRM no campo de identificação do dispositivo.
              </p>
            </div>
            <div className="grid gap-1 px-4 py-3 sm:grid-cols-[28px_minmax(0,1fr)]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-soft text-[10px] font-black text-primary">5</span>
              <p className="text-sm leading-6 text-foreground">
                Permita o acesso à localização em segundo plano e, quando o sistema solicitar, libere o aplicativo das restrições de bateria para evitar que o rastreamento pare.
              </p>
            </div>
            <div className="grid gap-1 px-4 py-3 sm:grid-cols-[28px_minmax(0,1fr)]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-soft text-[10px] font-black text-primary">6</span>
              <p className="text-sm leading-6 text-foreground">
                Como configuração inicial, use <strong>Precisão High</strong>, <strong>Distância 30 m</strong> e <strong>Intervalo 30 s</strong>. Depois ative o serviço de rastreamento no aplicativo.
              </p>
            </div>
            <div className="grid gap-1 px-4 py-3 sm:grid-cols-[28px_minmax(0,1fr)]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-soft text-[10px] font-black text-primary">7</span>
              <p className="text-sm leading-6 text-foreground">
                Volte ao Mapa de Campo. Quando o primeiro envio chegar, o rastreador aparecerá no mapa e o status mudará conforme as posições forem recebidas.
              </p>
            </div>
          </div>
        </div>

        <div className="border border-amber-300/60 bg-amber-50/70 p-4 text-xs leading-5 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/25 dark:text-amber-200">
          Se gerar um novo Device Identifier no CRM, o identificador antigo deixa de funcionar. Nesse caso, atualize também o Traccar Client no aparelho.
        </div>

        <div className="flex justify-end border-t border-border pt-4">
          <AdminButton onClick={() => setManualDialogOpen(false)}>Fechar</AdminButton>
        </div>
      </div>
    </AdminDialog>

    <AdminDialog
      open={Boolean(identifierResetUnit)}
      onClose={() => {
        if (trackerSaving) return;
        setIdentifierResetUnit(null);
      }}
      title="Gerar novo identificador?"
      description={identifierResetUnit ? `Você está prestes a alterar o Device Identifier de ${identifierResetUnit.name}.` : "Confirme a alteração do identificador do rastreador."}
      className="max-w-lg"
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
          <strong className="block font-black">O identificador atual deixará de funcionar imediatamente.</strong>
          <span className="mt-1 block">
            Depois de gerar o novo identificador, será obrigatório atualizar o campo <strong>Device Identifier</strong> no Traccar Client deste aparelho. Enquanto o aplicativo continuar usando o identificador antigo, os envios retornarão erro 404 e a posição não será atualizada no mapa.
          </span>
        </div>

        <p className="text-xs leading-5 text-muted-foreground">
          Use esta opção somente quando precisar reconfigurar o aparelho ou substituir a credencial atual do rastreador.
        </p>

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <AdminButton
            variant="secondary"
            disabled={trackerSaving}
            onClick={() => setIdentifierResetUnit(null)}
          >
            Cancelar
          </AdminButton>
          <AdminButton
            variant="danger"
            loading={trackerSaving}
            loadingText="Gerando..."
            disabled={!identifierResetUnit}
            onClick={() => {
              if (identifierResetUnit) void regenerateTraccarIdentifier(identifierResetUnit);
            }}
          >
            Gerar novo identificador
          </AdminButton>
        </div>
      </div>
    </AdminDialog>

    <AdminDialog
      open={trackerDialogOpen}
      onClose={() => {
        if (trackerSaving) return;
        setTrackerDialogOpen(false);
        setTraccarSetup(null);
      }}
      title={traccarSetup ? `Configurar ${traccarSetup.unit_name}` : "Novo rastreador"}
      description={traccarSetup
        ? "Copie os dados abaixo para o Traccar Client instalado no celular. O identificador é exclusivo deste rastreador."
        : "Cadastre o técnico, veículo ou dispositivo. O CRM gera automaticamente um identificador seguro para o Traccar Client."}
      className="max-w-xl"
    >
      {!traccarSetup ? <div className="space-y-4">
        <FInput
          label="Nome do rastreador"
          value={trackerForm.name}
          disabled={trackerSaving}
          onChange={(event: any) => setTrackerForm(current => ({ ...current, name: event.target.value }))}
          placeholder={trackerForm.unitType === "vehicle" ? "Ex.: Carro 01" : trackerForm.unitType === "technician" ? "Ex.: João - Técnico" : "Ex.: Celular técnico 02"}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FSelect
            label="Tipo"
            value={trackerForm.unitType}
            disabled={trackerSaving}
            onChange={(event: any) => {
              const nextType = event.target.value as "technician" | "vehicle" | "device";
              setTrackerForm(current => ({
                ...current,
                unitType: nextType,
                identifierType: nextType === "vehicle" ? "plate" : "imei",
                identifierValue: "",
              }));
            }}
            options={MANAGED_TYPE_OPTIONS}
          />
          <FSelect
            label="Identificador físico"
            value={trackerForm.identifierType}
            disabled={trackerSaving}
            onChange={(event: any) => setTrackerForm(current => ({
              ...current,
              identifierType: event.target.value,
              identifierValue: "",
            }))}
            options={IDENTIFIER_OPTIONS}
          />
        </div>
        {trackerForm.identifierType && <FInput
          label={trackerForm.identifierType === "imei" ? "IMEI (opcional)" : trackerForm.identifierType === "plate" ? "Placa (opcional)" : trackerForm.identifierType === "serial" ? "Número de série (opcional)" : "Identificador (opcional)"}
          value={trackerForm.identifierValue}
          disabled={trackerSaving}
          onChange={(event: any) => setTrackerForm(current => ({
            ...current,
            identifierValue: trackerForm.identifierType === "imei"
              ? String(event.target.value).replace(/\D/g, "").slice(0, 15)
              : event.target.value,
          }))}
          placeholder={trackerForm.identifierType === "imei" ? "15 dígitos" : trackerForm.identifierType === "plate" ? "ABC1D23" : "Identificação física"}
        />}
        <p className="text-xs leading-5 text-muted-foreground">
          IMEI, placa e série servem apenas para identificar o equipamento. A autenticação do rastreamento usa um ID aleatório gerado pelo Union World.
        </p>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <AdminButton variant="secondary" disabled={trackerSaving} onClick={() => setTrackerDialogOpen(false)}>Cancelar</AdminButton>
          <AdminButton
            loading={trackerSaving}
            loadingText="Criando..."
            disabled={!trackerForm.name.trim()}
            onClick={() => void handleCreateTracker()}
          >
            Criar rastreador
          </AdminButton>
        </div>
      </div> : <div className="space-y-4">
        <div className="rounded-xl border border-primary/20 bg-primary-soft/50 p-4">
          <p className="text-xs font-black text-foreground">No Traccar Client</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Instale o app no celular e preencha exatamente os dois campos abaixo. Depois ative o serviço de rastreamento no aplicativo.
          </p>
        </div>

        <div>
          <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">Server URL</p>
          <div className="flex gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-muted px-3 py-2.5 text-xs text-foreground">{TRACCAR_INGEST_URL}</code>
            <AdminButton variant="secondary" className="shrink-0" onClick={() => void copyValue(TRACCAR_INGEST_URL, "Server URL")}>
              <Copy size={14} />
            </AdminButton>
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">Device identifier</p>
          <div className="flex gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-muted px-3 py-2.5 font-mono text-xs font-black text-foreground">{traccarSetup.device_identifier}</code>
            <AdminButton variant="secondary" className="shrink-0" onClick={() => void copyValue(traccarSetup.device_identifier, "Device identifier")}>
              <Copy size={14} />
            </AdminButton>
          </div>
        </div>

        <div className="rounded-xl border border-border p-4">
          <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Configuração recomendada</p>
          <div className="mt-2 grid gap-2 text-xs text-foreground sm:grid-cols-2">
            <span><strong>Precisão:</strong> High</span>
            <span><strong>Distância:</strong> 30 m</span>
            <span><strong>Intervalo:</strong> 30 s</span>
            <span><strong>Status:</strong> Serviço ligado</span>
          </div>
        </div>

        <p className="text-xs leading-5 text-muted-foreground">
          Guarde o Device Identifier no aplicativo. Por segurança o valor completo não fica visível depois que este modal for fechado; se precisar configurar outro aparelho, gere um novo identificador pelo ícone de celular na lista.
        </p>

        <div className="flex justify-end border-t border-border pt-4">
          <AdminButton onClick={() => {
            setTrackerDialogOpen(false);
            setTraccarSetup(null);
          }}>Concluir</AdminButton>
        </div>
      </div>}
    </AdminDialog>

    <AdminDialog
      open={serverDialogOpen}
      onClose={() => {
        if (serverBusy) return;
        setServerDialogOpen(false);
        setServerToken("");
      }}
      title="Traccar Server"
      description="Opcional. Use quando quiser concentrar celulares e rastreadores GPS físicos em um servidor Traccar antes de encaminhar as posições ao Union World."
      className="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border p-4">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Integração</p>
            <p className="mt-1 text-sm font-black text-foreground">{serverInfo?.configured ? "Configurada" : "Não configurada"}</p>
            {serverInfo?.token_hint && <p className="mt-1 text-xs text-muted-foreground">Token atual termina em •••{serverInfo.token_hint}</p>}
          </div>
          <div className="rounded-xl border border-border p-4">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Última posição recebida</p>
            <p className="mt-1 text-sm font-black text-foreground">
              {serverInfo?.last_received_at
                ? new Date(serverInfo.last_received_at).toLocaleString("pt-BR")
                : "Nenhuma ainda"}
            </p>
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">Forward URL</p>
          <div className="flex gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-muted px-3 py-2.5 text-xs text-foreground">{TRACCAR_INGEST_URL}</code>
            <AdminButton variant="secondary" onClick={() => void copyValue(TRACCAR_INGEST_URL, "Forward URL")}><Copy size={14} /></AdminButton>
          </div>
        </div>

        {serverToken && <div>
          <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">Novo token — copie agora</p>
          <div className="flex gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-muted px-3 py-2.5 font-mono text-xs text-foreground">{serverToken}</code>
            <AdminButton variant="secondary" onClick={() => void copyValue(serverToken, "Token")}><Copy size={14} /></AdminButton>
          </div>
        </div>}

        {traccarForwardSnippet && <div>
          <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground">traccar.xml</p>
          <pre className="max-h-52 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-muted p-4 text-[11px] leading-5 text-foreground">{traccarForwardSnippet}</pre>
          <AdminButton variant="secondary" className="mt-2" onClick={() => void copyValue(traccarForwardSnippet, "Configuração")}>
            <Copy size={14} /> Copiar configuração
          </AdminButton>
        </div>}

        <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-5 text-muted-foreground">
            Gerar um novo token invalida o token anterior e exige atualizar o Traccar Server.
          </p>
          <AdminButton loading={serverBusy} loadingText="Gerando..." onClick={() => void rotateServerToken()}>
            <Server size={14} /> {serverInfo?.configured ? "Gerar novo token" : "Gerar token"}
          </AdminButton>
        </div>
      </div>
    </AdminDialog>
  </div>;
}
