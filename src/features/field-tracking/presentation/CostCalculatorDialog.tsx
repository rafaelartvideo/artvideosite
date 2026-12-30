import { Save } from "lucide-react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { costSummaryText, countAddresses } from "../domain/cost-formulas.mjs";
import { listFleet } from "../infrastructure/logistics.repository";
import { myShiftJobs } from "../infrastructure/logistics-pilot.repository";
import { listRoutePlans } from "../infrastructure/logistics-routes.repository";
import { deleteSimulation, listSimulations, saveJourneyPlan, type Simulation } from "../infrastructure/logistics-costs.repository";
import { useSavedJourneyRoad } from "./useHeiGITRouting";
import { AssumptionFields, CostResult, DriverVehicleFields, emptyAssumptions, useCostContext } from "./cost-calculator-shared";
import { RouteCostPlanner, type JourneyDraft } from "./RouteCostPlanner";
import { JourneyFinancePanel } from "./JourneyFinancePanel";
import { CostBreakdown, dateTime, decimal, money, optionalNumber } from "./cost-ui";

type Mode = "journey" | "route" | "manual" | "saved";

function JourneyMode({ org }: { org: string }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [shiftId, setShift] = useState("");
  const [assumptions, setAssumptions] = useState(emptyAssumptions);
  const [km, setKm] = useState(""), [minutes, setMinutes] = useState(""), [serviceMinutes, setServiceMinutes] = useState("15");
  const [busy, setBusy] = useState(false);
  const fleet = useQuery({ queryKey: ["logistics-fleet", org], queryFn: () => listFleet(org), staleTime: 60000, retry: false });
  const shifts = [...(fleet.data?.activeShifts ?? []), ...(fleet.data?.recentShifts ?? []).filter(s => !s.cancel_reason)];
  const shift = shifts.find(s => s.id === shiftId);
  const context = useCostContext(org, shift?.driver_id ?? "", shift?.vehicle_id ?? "", assumptions);
  const plans = useQuery({ queryKey: ["logistics-route-plans", org, shiftId], queryFn: () => listRoutePlans(org, shiftId), enabled: Boolean(shiftId), retry: false });
  const road = useSavedJourneyRoad(org, shiftId, plans.data?.[0], Boolean(shiftId));
  const jobs = useQuery({ queryKey: ["logistics-my-jobs", org, shiftId], queryFn: () => myShiftJobs(org, shiftId), enabled: Boolean(shiftId), retry: false });

  const counted = (jobs.data ?? []).filter((job: any) => job.status !== "cancelled");
  const paid = counted.filter((job: any) => job.generates_pay !== false);
  const stopMinutes = counted.length * (optionalNumber(serviceMinutes) ?? 0);
  const plannedKm = optionalNumber(km) ?? (road.data ? road.data.distance_m / 1000 : null);
  const plannedMinutes = optionalNumber(minutes) ?? (road.data ? road.data.duration_s / 60 + stopMinutes : null);
  const result = context.compute({
    km: plannedKm ?? 0, minutes: plannedMinutes,
    pickups: paid.filter((job: any) => !job.is_service && job.kind === "pickup").length,
    deliveries: paid.filter((job: any) => !job.is_service && job.kind === "delivery").length,
    services: paid.filter((job: any) => job.is_service).length,
    addresses: countAddresses(counted.map((job: any) => job.address)),
  });
  const driverName = (id: string) => context.drivers.find(d => d.id === id)?.name ?? "Motorista";
  const vehicleName = (id: string) => context.vehicles.find(v => v.id === id)?.plate ?? "";

  const savePlan = async () => {
    if (busy || !shift) return;
    setBusy(true);
    try {
      const { payItems, warnings, ...planned } = result;
      await saveJourneyPlan(org, shift.id, planned);
      await queryClient.invalidateQueries({ queryKey: ["logistics-journey-finance", org, shift.id] });
      notifyAdmin("Previsão da jornada salva.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return <div className="space-y-4">
    <FSelect label="Jornada" loading={fleet.isFetching} value={shiftId}
      options={[{ value: "", label: shifts.length ? "Selecione uma jornada" : "Nenhuma jornada disponível" }, ...shifts.map(s => ({ value: s.id, label: `${dateTime(s.started_at)} · ${driverName(s.driver_id)} · ${vehicleName(s.vehicle_id)} · ${s.ended_at ? "Encerrada" : "Em andamento"}` }))]}
      onChange={(e: any) => { setShift(e.target.value); setKm(""); setMinutes(""); setAssumptions(emptyAssumptions); }} />
    {shift && <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">
        <JourneyFinancePanel org={org} shiftId={shift.id} />
      </div>
      {shift.ended_at
        ? <p className="text-sm text-muted-foreground">Jornada encerrada: os valores ao lado ficaram registrados no encerramento e não mudam com novos preços ou regras. Para testar outros valores, use a simulação manual.</p>
        : <div className="min-w-0 space-y-4">
        <Section title="Estimativa da jornada" description={counted.length + " operações"}>
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <FInput type="number" min="0" step="0.1" label="Distância (km)" value={km} placeholder={road.data ? decimal(road.data.distance_m / 1000) : "Informe"} onChange={(e: any) => setKm(e.target.value)} />
              <FInput type="number" min="0" step="1" label="Tempo (min)" value={minutes} placeholder={road.data ? String(Math.round(road.data.duration_s / 60 + stopMinutes)) : "Informe"} onChange={(e: any) => setMinutes(e.target.value)} />
              <FInput type="number" min="0" step="1" label="Minutos por parada" value={serviceMinutes} onChange={(e: any) => setServiceMinutes(e.target.value)} />
            </div>
            <p className="text-xs text-muted-foreground">{road.data ? "Distância e tempo pelas ruas, a partir da rota salva da jornada." : road.isFetching || plans.isFetching ? "Calculando a rota salva…" : "Sem rota pelas ruas para esta jornada: informe a distância e o tempo."}</p>
            <AssumptionFields context={context} value={assumptions} onChange={setAssumptions} />
          </div>
        </Section>
        <CostResult org={org} result={result} title={"Jornada de " + driverName(shift.driver_id)} mode="journey" shiftId={shift.id} driverId={shift.driver_id} vehicleId={shift.vehicle_id}
          inputs={{ assumptions, km: plannedKm, minutes: plannedMinutes }}
          actions={hasPermission("field_tracking.manage") && <AdminButton loading={busy} disabled={busy || plannedKm === null} onClick={() => void savePlan()}><Save size={15} aria-hidden="true" />Salvar como previsto</AdminButton>} />
      </div>}
    </div>}
  </div>;
}

function ManualMode({ org }: { org: string }) {
  const [driverId, setDriver] = useState(""), [vehicleId, setVehicle] = useState("");
  const [assumptions, setAssumptions] = useState(emptyAssumptions);
  const [form, setForm] = useState({ km: "", minutes: "", pickups: "", deliveries: "", services: "", addresses: "" });
  const [back, setBack] = useState(false);
  const context = useCostContext(org, driverId, vehicleId, assumptions);
  const factor = back ? 2 : 1;
  const value = (key: keyof typeof form) => optionalNumber(form[key]) ?? 0;
  const operations = value("pickups") + value("deliveries") + value("services");
  const result = context.compute({
    km: value("km") * factor, minutes: form.minutes === "" ? null : value("minutes") * factor,
    pickups: value("pickups"), deliveries: value("deliveries"), services: value("services"),
    addresses: form.addresses === "" ? operations : value("addresses"),
  });
  const number = (key: keyof typeof form, label: string, step = "1", placeholder = "0") =>
    <FInput type="number" min="0" step={step} label={label} placeholder={placeholder} value={form[key]} onChange={(e: any) => setForm({ ...form, [key]: e.target.value })} />;
  return <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
    <div className="min-w-0 space-y-4">
      <DriverVehicleFields context={context} driverId={driverId} vehicleId={vehicleId} onDriver={setDriver} onVehicle={setVehicle} />
      <Section title="Percurso e operações">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {number("km", "Distância (km)", "0.1")}
            {number("minutes", "Tempo (min)")}
            {number("pickups", "Coletas")}
            {number("deliveries", "Entregas")}
            {number("services", "Outros serviços")}
            {number("addresses", "Endereços atendidos", "1", "Um por operação")}
          </div>
          <FToggle label="Somar o retorno à origem (dobra distância e tempo)" checked={back} onChange={setBack} />
        </div>
      </Section>
      <Section title="Combustível e despesas"><AssumptionFields context={context} value={assumptions} onChange={setAssumptions} /></Section>
    </div>
    <div className="min-w-0">
      <CostResult org={org} result={result} title="Simulação manual" mode="manual" driverId={driverId} vehicleId={vehicleId} inputs={{ assumptions, ...form, returnToOrigin: back }} />
    </div>
  </div>;
}

const MODE_LABELS: Record<Simulation["mode"], string> = { journey: "Jornada", route: "Rota", manual: "Manual" };

function SavedSimulations({ org }: { org: string }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["logistics-cost-simulations", org], queryFn: () => listSimulations(org), retry: false });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const remove = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      await deleteSimulation(org, id);
      await queryClient.invalidateQueries({ queryKey: ["logistics-cost-simulations", org] });
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy("");
    }
  };
  const copy = async (item: Simulation) => {
    try {
      await navigator.clipboard.writeText(costSummaryText(item.result, item.name));
      notifyAdmin("Resultado copiado.", "success");
    } catch {
      notifyAdmin("Não foi possível copiar o resultado.", "error");
    }
  };
  if (query.isPending) return <LoadingState text="Consultando simulações..." delayMs={500} />;
  if (query.isError) return <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar as simulações.</p><AdminButton variant="secondary" onClick={() => void query.refetch()}>Tentar novamente</AdminButton></div>;
  if (!query.data.length) return <p className="text-sm text-muted-foreground">Nenhuma simulação salva.</p>;
  return <ul className="space-y-2">{query.data.map(item => <li key={item.id} className="rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0"><strong className="block truncate text-sm">{item.name}</strong><span className="block text-xs text-muted-foreground">{MODE_LABELS[item.mode]} · {dateTime(item.created_at)} · {money(item.result.total)}</span></div>
      <div className="flex gap-2">
        <AdminButton size="sm" variant="secondary" onClick={() => setOpen(open === item.id ? null : item.id)}>{open === item.id ? "Ocultar" : "Ver"}</AdminButton>
        <AdminButton size="sm" variant="secondary" onClick={() => void copy(item)}>Copiar</AdminButton>
        <AdminButton size="sm" variant="secondary" loading={busy === item.id} disabled={Boolean(busy)} onClick={() => void remove(item.id)}>Excluir</AdminButton>
      </div>
    </div>
    {open === item.id && <div className="mt-2"><CostBreakdown result={item.result} /></div>}
  </li>)}</ul>;
}

export function CostCalculatorDialog({ org, onClose, onCreateJourney }: { org: string; onClose: () => void; onCreateJourney?: (draft: JourneyDraft) => void }) {
  const [mode, setMode] = useState<Mode>("journey");
  return <AdminDialog open onClose={onClose} title="Calcular custos" description="Simulações não geram lançamentos financeiros." className="max-w-5xl h-[min(760px,calc(100dvh-2rem))]" bodyClassName="min-h-0 overflow-y-auto overflow-x-hidden"
    footer={<div className="flex justify-end"><AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton></div>}>
    <div className="space-y-4">
      <AdminSubsectionTabs<Mode> centered value={mode} onChange={setMode} ariaLabel="Modo de cálculo" items={[{ id: "journey", label: "Jornada existente" }, { id: "route", label: "Planejar rota" }, { id: "manual", label: "Simulação manual" }, { id: "saved", label: "Salvas" }]} />
      {mode === "journey" ? <JourneyMode org={org} /> : mode === "route" ? <RouteCostPlanner org={org} onCreateJourney={onCreateJourney} /> : mode === "manual" ? <ManualMode org={org} /> : <SavedSimulations org={org} />}
    </div>
  </AdminDialog>;
}
