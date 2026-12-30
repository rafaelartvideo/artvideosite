import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog, Section } from "@/shared/ui/admin/AdminLayout";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { downloadBlobFile } from "@/shared/application/download-file";
import { costReportCsv, summarizeCostReport, summarizePay } from "../domain/cost-report.mjs";
import { costReport, payOverview, type CostReportRow } from "../infrastructure/logistics-costs.repository";
import { JourneyFinancePanel } from "./JourneyFinancePanel";
import { localDate } from "../domain/report-period.mjs";
import { CostPendingNotice } from "./CostPendingNotice";
import { dateTime, decimal, duration, money, Stat } from "./cost-ui";

function Groups({ title, groups, onPick, selected }: { title: string; groups: any[]; onPick: (id: string) => void; selected: string }) {
  return <Section title={title}>
    {groups.length === 0 ? <p className="text-sm text-muted-foreground">Sem jornadas no período.</p>
      : <ul className="divide-y divide-border text-sm">{groups.map(group => <li key={group.id}>
        <button type="button" aria-pressed={selected === group.id} className={"flex w-full items-center justify-between gap-3 py-2 text-left motion-interactive hover:bg-muted " + (selected === group.id ? "font-semibold text-primary" : "")} onClick={() => onPick(selected === group.id ? "" : group.id)}>
          <span className="min-w-0"><span className="block truncate">{group.label}</span><span className="block text-xs font-normal text-muted-foreground">{group.journeys} jornada(s) · {decimal(group.km)} km · {money(group.costPerKm)}/km</span></span>
          <strong className="shrink-0 tabular-nums">{money(group.total)}</strong>
        </button>
      </li>)}</ul>}
  </Section>;
}

/** Custos das jornadas encerradas no período, com detalhamento e exportação. */
export function CostReportWorkspace({ org, range }: { org: string; range: { from: string; to: string } }) {
  const { hasPermission } = useAuth();
  const canViewPay = hasPermission("field_tracking.pay.view");
  const [driver, setDriver] = useState(""), [vehicle, setVehicle] = useState("");
  const [detail, setDetail] = useState<CostReportRow | null>(null);
  const [limit, setLimit] = useState(30);
  const report = useQuery({ queryKey: ["logistics-cost-report", org, range.from, range.to], queryFn: () => costReport(org, range.from, range.to), retry: false, staleTime: 60000 });
  const pay = useQuery({ queryKey: ["logistics-pay-overview", org, range.from, range.to, ""], queryFn: () => payOverview(org, range.from, range.to), enabled: canViewPay, retry: false, staleTime: 30000 });

  const all = report.data?.rows ?? [];
  const rows = all.filter(row => (!driver || row.driver_id === driver) && (!vehicle || row.vehicle_id === vehicle));
  const summary: any = summarizeCostReport(rows);
  const groups: any = summarizeCostReport(all);
  const payItems = (pay.data?.items ?? []).filter(item => !driver || item.driver_id === driver);
  const pending: any = summarizePay(payItems, (pay.data?.entries ?? []).filter(entry => payItems.some(item => item.financial_entry_id === entry.id)));
  const exportCsv = () => downloadBlobFile(new Blob(["﻿" + costReportCsv(rows, Boolean(report.data?.pay_visible))], { type: "text/csv;charset=utf-8" }), `custos-logistica-${localDate(new Date(range.from))}-a-${localDate(new Date(Date.parse(range.to) - 1))}.csv`);

  return <div className="space-y-4">
    <CostPendingNotice org={org} />
    <div className="flex flex-wrap justify-end gap-2">
      <div className="flex gap-2">
        <AdminButton variant="secondary" loading={report.isFetching} onClick={() => { void report.refetch(); if (canViewPay) void pay.refetch(); }}>Atualizar</AdminButton>
        <AdminButton variant="secondary" disabled={!rows.length} onClick={exportCsv}>Exportar CSV</AdminButton>
      </div>
    </div>
    {report.isPending ? <LoadingState text="Calculando custos do período..." delayMs={500} />
      : report.isError ? <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar os custos.</p><AdminButton variant="secondary" onClick={() => void report.refetch()}>Tentar novamente</AdminButton></div>
      : <>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Stat label="Custo total" value={money(summary.total)} hint={summary.journeys + " jornada(s) encerrada(s)"} />
          <Stat label="Distância" value={decimal(summary.km) + " km"} hint={money(summary.costPerKm) + " por km"} />
          <Stat label="Combustível estimado" value={money(summary.fuel)} hint={summary.incomplete ? summary.incomplete + " jornada(s) sem consumo ou preço" : undefined} tone={summary.incomplete ? "warning" : undefined} />
          <Stat label="Despesas operacionais" value={money(summary.expenses)} />
          <Stat label="Média por operação" value={money(summary.costPerOperation)} hint={`${summary.pickups} coletas · ${summary.deliveries} entregas`} />
          {report.data.pay_visible && <Stat label="Remuneração" value={money(summary.pay)} />}
          {summary.optimization.journeys > 0 && <Stat label="Economia das rotas otimizadas" value={decimal(summary.optimization.km) + " km"} tone="positive"
            hint={`${duration(summary.optimization.minutes)}${summary.optimization.cost === null ? "" : " · " + money(summary.optimization.cost)} em ${summary.optimization.journeys} jornada(s)`} />}
          {canViewPay && pay.data && <Stat label="Remuneração pendente" value={money(pending.awaiting + pending.toReceive)} hint={money(pending.awaiting) + " aguardando aprovação"} tone={pending.awaiting + pending.toReceive > 0 ? "warning" : undefined} />}
          <Stat label="Previsto x realizado" value={summary.comparison.difference === null ? "—" : (summary.comparison.difference > 0 ? "+" : "") + money(summary.comparison.difference)}
            hint={summary.comparison.journeys ? `${summary.comparison.journeys} jornada(s) com previsão${summary.comparison.percent === null ? "" : ` · ${decimal(summary.comparison.percent)}%`}` : "Nenhuma previsão salva"} />
        </div>
        {report.data.journeys > all.length && <p className="text-xs text-amber-700 dark:text-amber-300">O período tem {report.data.journeys} jornadas; os totais consideram as {all.length} mais recentes. Reduza o período para ver todas.</p>}
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Groups title="Por motorista" groups={groups.byDriver} selected={driver} onPick={id => { setDriver(id); setLimit(30); }} />
          <Groups title="Por veículo" groups={groups.byVehicle} selected={vehicle} onPick={id => { setVehicle(id); setLimit(30); }} />
        </div>
        <Section title={`Jornadas (${rows.length})`} description={driver || vehicle ? "Filtrado pela seleção acima." : undefined}>
          <ul className="divide-y divide-border text-sm">{rows.slice(0, limit).map(row => <li key={row.shift_id}>
            <button type="button" className="flex w-full items-center justify-between gap-3 py-2 text-left motion-interactive hover:bg-muted" onClick={() => setDetail(row)}>
              <span className="min-w-0"><span className="block truncate">{row.driver ?? "Motorista"} · {row.plate ?? row.vehicle ?? "Veículo"}</span><span className="block text-xs text-muted-foreground">{dateTime(row.ended_at)} · {row.cost.km == null ? "sem distância" : decimal(row.cost.km) + " km"}{row.cost.incomplete ? " · sem combustível" : ""}</span></span>
              <strong className="shrink-0 tabular-nums">{money(row.cost.total)}</strong>
            </button>
          </li>)}</ul>
          {rows.length > limit && <div className="mt-2 flex justify-center"><AdminButton size="sm" variant="secondary" onClick={() => setLimit(n => n + 30)}>Ver mais</AdminButton></div>}
        </Section>
      </>}
    {detail && <AdminDialog open onClose={() => setDetail(null)} title={"Custos · " + (detail.driver ?? "Motorista")} description={dateTime(detail.ended_at)} className="max-w-2xl h-[min(640px,calc(100dvh-2rem))]" footer={<div className="flex justify-end"><AdminButton variant="secondary" onClick={() => setDetail(null)}>Fechar</AdminButton></div>}>
      <JourneyFinancePanel org={org} shiftId={detail.shift_id} />
    </AdminDialog>}
  </div>;
}
