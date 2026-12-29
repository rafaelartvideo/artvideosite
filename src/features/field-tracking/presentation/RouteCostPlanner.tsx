import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, MapPin, Trash2, Plus } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminIconButton, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { countAddresses } from "../domain/cost-formulas.mjs";
import { stopNumbers } from "../domain/route-optimization.mjs";
import { optimizeSequence, vroomOptimizer } from "./routeOptimizer";
import type { RouteOptimizationInput } from "../infrastructure/logistics-costs.repository";
import { hasLogisticsSchedule, jobReference, listJobs, type LogisticsJob } from "../infrastructure/logistics-jobs.repository";
import type { JourneyDestination, RoutePoint } from "../infrastructure/logistics-routes.repository";
import { useHeiGITLocations, useHeiGITRoute } from "./useHeiGITRouting";
import { InitialJourneyMap, routePointFromAddress } from "./JourneyOriginFields";
import { SavedOriginField } from "./JourneyLocations";
import { ManualJobDialog } from "./ManualJobDialog";
import { AssumptionFields, CostResult, DriverVehicleFields, emptyAssumptions, useCostContext } from "./cost-calculator-shared";
import { decimal, duration, money, optionalNumber } from "./cost-ui";

export type JourneyDraft = {
  driver: string; vehicle: string; departure: string; origin: string; originPoint: RoutePoint | null; destination: JourneyDestination;
  jobIds: string[]; stopPoints: Record<string, RoutePoint>; planned: Record<string, unknown>;
  optimization: Omit<RouteOptimizationInput, "shift_id"> | null;
};
type PlanStop = { id: string; jobId?: string; label: string; address: string; kind: "pickup" | "delivery" | "service"; priority: number; dependsKey?: string; manual?: RoutePoint; window_start?: string | null; window_end?: string | null };

const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const jobKind = (job: any): PlanStop["kind"] => job.is_service ? "service" : job.kind;
const KIND_LABELS = { pickup: "Coleta", delivery: "Entrega", service: "Serviço" };
const fromJob = (job: any): PlanStop => ({
  id: job.id, jobId: job.id, label: jobReference(job), address: job.address, kind: jobKind(job), priority: Number(job.priority ?? 0),
  dependsKey: job.order_id ?? undefined, window_start: job.window_start, window_end: job.window_end,
});

/** Planejamento de rota com custo. Distância e tempo só vêm do roteamento pelas ruas. */
export function RouteCostPlanner({ org, onCreateJourney }: { org: string; onCreateJourney?: (draft: JourneyDraft) => void }) {
  const { hasPermission } = useAuth();
  const canManage = hasPermission("field_tracking.manage");
  const [driverId, setDriver] = useState(""), [vehicleId, setVehicle] = useState("");
  const [assumptions, setAssumptions] = useState(emptyAssumptions);
  const context = useCostContext(org, driverId, vehicleId, assumptions);
  const [departure, setDeparture] = useState(localNow);
  const [serviceMinutes, setServiceMinutes] = useState("15");
  const [origin, setOrigin] = useState(""), [originManual, setOriginManual] = useState<RoutePoint | null>(null);
  const [back, setBack] = useState(true);
  const [destination, setDestination] = useState(""), [destinationManual, setDestinationManual] = useState<RoutePoint | null>(null);
  const [stops, setStops] = useState<PlanStop[]>([]);
  const [newAddress, setNewAddress] = useState(""), [newKind, setNewKind] = useState<PlanStop["kind"]>("delivery");
  const [manualKm, setManualKm] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const [manualJob, setManualJob] = useState<{ stopId?: string; address: string; operation: PlanStop["kind"] } | null>(null);
  const [before, setBefore] = useState<{ id: string; order: string[]; km: number; minutes: number; total: number; road: { km: number; minutes: number } | null; notes: string[] } | null>(null);
  const [optimizing, setOptimizing] = useState(false);

  const jobs = useQuery({ queryKey: ["logistics-jobs", org], queryFn: () => listJobs(org), staleTime: 30000, retry: false });
  const pendingJobs = (jobs.data ?? []).filter((job: LogisticsJob) => job.status === "requested" && !job.shift_id && hasLogisticsSchedule(job) && !stops.some(stop => stop.jobId === job.id));

  const locations = useHeiGITLocations(org, [origin, back ? "" : destination, ...stops.filter(s => !s.manual).map(s => s.address)].filter(Boolean), true);
  const resolve = (address: string, manual?: RoutePoint | null) => {
    if (manual) return { point: manual, approximate: false };
    const direct = routePointFromAddress(address);
    if (direct) return { point: direct, approximate: false };
    const exact = locations.point(address);
    if (exact) return { point: { latitude: exact.latitude, longitude: exact.longitude }, approximate: false };
    const near = locations.approximatePoint(address);
    return near ? { point: { latitude: near.latitude, longitude: near.longitude }, approximate: true } : { point: null, approximate: false };
  };
  const originPoint = origin || originManual ? resolve(origin, originManual) : { point: null, approximate: false };
  const destinationPoint = !back && (destination || destinationManual) ? resolve(destination, destinationManual) : { point: null, approximate: false };
  const stopPoints = stops.map(stop => resolve(stop.address, stop.manual));
  const finalPoint = back ? originPoint.point : destinationPoint.point;
  const complete = Boolean(originPoint.point) && stopPoints.every(s => s.point) && (stops.length > 0 || Boolean(destinationPoint.point));
  const road = useHeiGITRoute(org, [originPoint.point, ...stopPoints.map(s => s.point), ...(finalPoint ? [finalPoint] : [])], complete && locations.enabled && !locations.loading);
  const roadData = complete ? road.data : undefined;

  const km = roadData ? roadData.distance_m / 1000 : optionalNumber(manualKm) ?? 0;
  const stopMinutes = stops.length * (optionalNumber(serviceMinutes) ?? 0);
  const minutes = roadData ? roadData.duration_s / 60 + stopMinutes : null;
  const count = (kind: PlanStop["kind"]) => stops.filter(s => s.kind === kind).length;
  const result = context.compute({ km, minutes, pickups: count("pickup"), deliveries: count("delivery"), services: count("service"), addresses: countAddresses(stops.map(s => s.address)) });
  const numbers = stopNumbers(stops.map((stop, i) => ({ ...stop, ...(stopPoints[i].point ?? {}) })));

  const changeStops = (next: PlanStop[]) => { setStops(next); setBefore(null); };
  const move = (index: number, delta: number) => {
    const next = [...stops];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    changeStops(next);
  };
  const addAddress = () => {
    const address = newAddress.trim();
    if (address.length < 5) return;
    changeStops([...stops, { id: crypto.randomUUID(), label: address.split(",")[0].slice(0, 40), address, kind: newKind, priority: 0 }]);
    setNewAddress("");
  };
  const pick = (point: RoutePoint) => {
    if (target === "origin") setOriginManual(point);
    else if (target === "destination") setDestinationManual(point);
    else setStops(old => old.map(stop => stop.id === target ? { ...stop, manual: point } : stop));
    setBefore(null);
    setTarget(null);
  };
  const optimize = async () => {
    if (optimizing || !complete || stops.length < 2 || !originPoint.point) return;
    setOptimizing(true);
    try {
      const start = new Date(departure).toISOString();
      const answer = await optimizeSequence(org, {
        origin: originPoint.point, departure: start, returnToOrigin: back, destination: back ? undefined : destinationPoint.point ?? undefined,
        stops: stops.map((stop, i) => ({ ...stop, point: stopPoints[i].point!, serviceMinutes: optionalNumber(serviceMinutes) ?? 15 })),
      });
      setBefore({ id: crypto.randomUUID(), order: stops.map(s => s.id), km, minutes: minutes ?? 0, total: result.total, road: roadData ? { km: roadData.distance_m / 1000, minutes: roadData.duration_s / 60 } : null, notes: answer.notes });
      setStops(answer.ids.flatMap(id => stops.filter(stop => stop.id === id)));
      notifyAdmin("Sequência otimizada pelas ruas.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setOptimizing(false);
    }
  };
  const undo = () => {
    if (!before) return;
    setStops(old => before.order.flatMap(id => old.filter(stop => stop.id === id)));
    setBefore(null);
  };

  const linked = stops.filter(stop => stop.jobId);
  // Só há economia a registrar quando os dois trajetos foram medidos pelas ruas.
  const compared = before?.road && roadData ? { originalKm: before.road.km, originalMinutes: before.road.minutes, originalCost: before.total, optimizedKm: km, optimizedMinutes: roadData.duration_s / 60, optimizedCost: result.total } : null;
  const createJourney = () => {
    const final: JourneyDestination = back ? { mode: "origin" } : destinationPoint.point && destination.trim()
      ? { mode: "address", name: destination.trim().split(",")[0].slice(0, 120), address: destination.trim(), ...destinationPoint.point } : { mode: "none" };
    const { payItems, warnings, ...planned } = result;
    onCreateJourney?.({
      driver: driverId, vehicle: vehicleId, departure, origin: origin.trim(), originPoint: originPoint.point, destination: final,
      jobIds: linked.map(stop => stop.jobId!),
      stopPoints: Object.fromEntries(stops.flatMap((stop, i) => stop.jobId && stopPoints[i].point ? [[stop.jobId, stopPoints[i].point!]] : [])),
      planned,
      // Paradas sem operação ficam fora da jornada: nesse caso a comparação não representaria o percurso.
      optimization: compared && before && linked.length === stops.length ? {
        id: before.id, driver_id: driverId, vehicle_id: vehicleId, source: "cost_planner", provider: vroomOptimizer.id,
        original_km: compared.originalKm, optimized_km: compared.optimizedKm, original_minutes: compared.originalMinutes, optimized_minutes: compared.optimizedMinutes,
        stops_original: before.order, stops_optimized: stops.map(stop => stop.id),
      } : null,
    });
  };

  const center: [number, number] = originPoint.point ? [originPoint.point.latitude, originPoint.point.longitude] : [-14.235, -51.9253];
  const markers = [
    ...stops.flatMap((stop, i) => stopPoints[i].point ? [{ id: stop.id, point: stopPoints[i].point!, label: `${numbers[i]} · ${KIND_LABELS[stop.kind]}`, approximate: stopPoints[i].approximate }] : []),
    ...(destinationPoint.point ? [{ id: "destination", point: destinationPoint.point, label: "Destino", approximate: destinationPoint.approximate }] : []),
  ];

  return <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
    <div className="min-w-0 space-y-4">
      <DriverVehicleFields context={context} driverId={driverId} vehicleId={vehicleId} onDriver={setDriver} onVehicle={setVehicle} />
      <Section title="Origem e destino">
        <div className="space-y-3">
          <SavedOriginField org={org} onSelect={place => { setOrigin(place.address); setOriginManual({ latitude: place.latitude, longitude: place.longitude }); setBefore(null); }} />
          <FInput label="Endereço de origem" value={origin} placeholder="Rua, número, bairro, cidade, UF, CEP" onChange={(e: any) => { setOrigin(e.target.value); setOriginManual(null); setBefore(null); }} />
          <AdminButton size="sm" variant="secondary" onClick={() => setTarget("origin")}><MapPin size={14} /> Marcar origem no mapa</AdminButton>
          <FToggle label="Retornar à origem" checked={back} onChange={value => { setBack(value); setBefore(null); }} />
          {!back && <>
            <FInput label="Destino final (opcional)" value={destination} onChange={(e: any) => { setDestination(e.target.value); setDestinationManual(null); setBefore(null); }} />
            <AdminButton size="sm" variant="secondary" onClick={() => setTarget("destination")}><MapPin size={14} /> Marcar destino no mapa</AdminButton>
          </>}
          <div className="grid gap-3 sm:grid-cols-2">
            <FInput type="datetime-local" label="Saída prevista" value={departure} onChange={(e: any) => setDeparture(e.target.value)} />
            <FInput type="number" min="0" step="1" label="Minutos por parada" value={serviceMinutes} onChange={(e: any) => setServiceMinutes(e.target.value)} />
          </div>
        </div>
      </Section>
      <Section title={`Paradas (${stops.length})`}>
        <div className="space-y-3">
          {stops.length === 0 && <p className="text-sm text-muted-foreground">Adicione operações pendentes ou endereços.</p>}
          <ol className="space-y-2">{stops.map((stop, i) => <li key={stop.id} className="flex items-start gap-2 rounded-lg border border-border p-2">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">{numbers[i]}</span>
            <div className="min-w-0 flex-1 text-sm">
              <strong className="block truncate">{KIND_LABELS[stop.kind]} · {stop.label}{stop.priority >= 2 ? " · Urgente" : ""}</strong>
              <span className="block truncate text-xs text-muted-foreground" title={stop.address}>{stop.address}</span>
              <span className={"block text-[11px] " + (stopPoints[i].point ? "text-muted-foreground" : "text-amber-700 dark:text-amber-300")}>
                {stopPoints[i].point ? stopPoints[i].approximate ? "Ponto aproximado: confira no mapa" : stop.jobId ? "Operação registrada" : "Sem operação registrada" : locations.loading ? "Localizando…" : "Sem ponto no mapa"}
              </span>
              <span className="mt-1 flex flex-wrap gap-2">
                <AdminButton size="sm" variant="secondary" onClick={() => setTarget(stop.id)}>Ajustar ponto</AdminButton>
                {!stop.jobId && canManage && <AdminButton size="sm" variant="secondary" onClick={() => setManualJob({ stopId: stop.id, address: stop.address, operation: stop.kind })}>Criar operação</AdminButton>}
              </span>
            </div>
            <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
              <AdminIconButton ariaLabel="Subir parada" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></AdminIconButton>
              <AdminIconButton ariaLabel="Descer parada" disabled={i === stops.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></AdminIconButton>
              <AdminIconButton ariaLabel="Remover parada" onClick={() => changeStops(stops.filter(s => s.id !== stop.id))}><Trash2 size={14} /></AdminIconButton>
            </div>
          </li>)}</ol>
          <FSelect label="Operação pendente" loading={jobs.isFetching} value="" options={[{ value: "", label: pendingJobs.length ? "Adicionar operação pendente" : "Nenhuma operação pendente" }, ...pendingJobs.map(job => ({ value: job.id, label: `${KIND_LABELS[jobKind(job)]} · ${jobReference(job)} · ${job.address.slice(0, 50)}` }))]} onChange={(e: any) => { const job = pendingJobs.find(item => item.id === e.target.value); if (job) changeStops([...stops, fromJob(job)]); }} />
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_140px]">
            <FInput label="Ou um endereço" value={newAddress} placeholder="Rua, número, bairro, cidade, UF, CEP" onChange={(e: any) => setNewAddress(e.target.value)} onKeyDown={(e: any) => { if (e.key === "Enter") { e.preventDefault(); addAddress(); } }} />
            <FSelect label="Tipo" value={newKind} options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))} onChange={(e: any) => setNewKind(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <AdminButton size="sm" variant="secondary" disabled={newAddress.trim().length < 5} onClick={addAddress}>Adicionar parada</AdminButton>
            {canManage && <AdminButton size="sm" variant="secondary" onClick={() => setManualJob({ address: newAddress.trim(), operation: newKind })}>Nova operação manual</AdminButton>}
          </div>
        </div>
      </Section>
      <Section title="Valores desta simulação"><AssumptionFields context={context} value={assumptions} onChange={setAssumptions} /></Section>
    </div>
    <div className="min-w-0 space-y-4">
      <InitialJourneyMap org={org} origin={originPoint.point} center={center} target={target} onPick={pick} onCancelPick={() => setTarget(null)} road={roadData} hasReturn={back}
        points={markers.filter(m => !m.approximate)} approximatePoints={markers.filter(m => m.approximate)} />
      {!roadData && <div className="space-y-2 rounded-lg border border-dashed border-border p-3 text-sm">
        <p>{!locations.enabled ? "Sem serviço de roteamento ativo. A distância pelas ruas não está disponível: informe a distância para calcular." : road.isFetching || locations.loading ? "Calculando a rota pelas ruas…" : road.isError ? systemErrorMessage(road.error) : "Informe a origem e as paradas para calcular a rota pelas ruas."}</p>
        <FInput type="number" min="0" step="0.1" label="Distância informada (km)" value={manualKm} onChange={(e: any) => setManualKm(e.target.value)} />
      </div>}
      {roadData && <p className="text-xs text-muted-foreground">Rota pelas ruas: {decimal(km)} km e {duration(roadData.duration_s / 60)} de direção. {roadData.attribution}</p>}
      {locations.enabled && locations.status.data?.optimizationEnabled === false && <p className="text-xs text-muted-foreground">Otimização automática não liberada para esta empresa: ordene as paradas com as setas. A distância e o custo continuam calculados pelas ruas.</p>}
      {locations.enabled && locations.status.data?.optimizationEnabled !== false && <div className="flex flex-wrap gap-2">
        <AdminButton variant="secondary" loading={optimizing} disabled={optimizing || !complete || stops.length < 2} onClick={() => void optimize()}>Otimizar sequência</AdminButton>
        {before && <AdminButton variant="secondary" onClick={undo}>Voltar à ordem original</AdminButton>}
      </div>}
      {before && roadData && <Section title="Original x otimizada">
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between gap-3"><dt>Distância</dt><dd>{decimal(before.km)} → <strong>{decimal(km)} km</strong></dd></div>
          <div className="flex justify-between gap-3"><dt>Tempo</dt><dd>{duration(before.minutes)} → <strong>{duration(minutes)}</strong></dd></div>
          <div className="flex justify-between gap-3"><dt>Custo</dt><dd>{money(before.total)} → <strong>{money(result.total)}</strong></dd></div>
        </dl>
        {before.notes.map(note => <p key={note} className="mt-1 text-xs text-muted-foreground">{note}</p>)}
      </Section>}
      <CostResult org={org} result={result} title="Rota planejada" mode="route" driverId={driverId} vehicleId={vehicleId}
        inputs={{ assumptions, departure, origin, back, destination, serviceMinutes, roadDistance: Boolean(roadData), stops: stops.map(({ manual, ...stop }) => stop), optimization: compared }}
        actions={onCreateJourney && canManage && <AdminButton disabled={!linked.length || !driverId || !vehicleId} onClick={createJourney}><Plus size={15} aria-hidden="true" />Criar jornada com este plano</AdminButton>} />
      {onCreateJourney && canManage && <p className="text-xs text-muted-foreground">{!linked.length || !driverId || !vehicleId ? "Para criar a jornada, escolha motorista, veículo e ao menos uma operação registrada." : stops.length > linked.length ? `${stops.length - linked.length} parada(s) sem operação registrada ficam fora da jornada.` : ""}</p>}
    </div>
    {manualJob && <ManualJobDialog org={org} preset={{ address: manualJob.address, operation: manualJob.operation }} onClose={() => setManualJob(null)} onCreated={(id, job) => {
      const stop: PlanStop = { id, jobId: id, label: job.contact, address: job.address, kind: job.operation, priority: job.priority, window_start: job.window_start, window_end: job.window_end };
      setStops(old => manualJob.stopId ? old.map(item => item.id === manualJob.stopId ? { ...stop, manual: item.manual } : item) : [...old, stop]);
      setNewAddress("");
      setBefore(null);
    }} />}
  </div>;
}
