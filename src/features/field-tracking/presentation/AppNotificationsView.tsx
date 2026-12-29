import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { cn } from "@/shared/domain/formatters";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { getNotificationHistory, sendDriverNotice, type AppNotificationRow } from "../infrastructure/tracking-live.repository";
import { notificationStatus } from "../domain/app-notifications.mjs";

/** Aviso manual, aparelhos registrados e histórico de envios das notificações do aplicativo. */
export function AppNotificationsView({ org, onClose }: { org: string; onClose: () => void }) {
  const formId = useId();
  const query = useQuery({ queryKey: ["app-notifications", org], queryFn: () => getNotificationHistory(org), retry: false, refetchInterval: 15_000 });
  const [driverId, setDriverId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const drivers = query.data?.drivers ?? [], rows = query.data?.rows ?? [];
  const selected = drivers.find(d => d.driver_id === driverId);
  const invalid = !selected || message.trim().length < 3 || message.trim().length > 300;
  const send = async () => {
    if (busy || invalid) return;
    setBusy(true);
    try {
      await sendDriverNotice(org, driverId, message.trim());
      setMessage("");
      notifyAdmin("Aviso registrado. O envio acontece em instantes.", "success");
      await query.refetch();
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };
  const withoutDevice = drivers.filter(d => !d.devices).length;
  return <AdminDialog open onClose={onClose} title="Notificações do aplicativo" className="max-w-lg h-[min(640px,calc(100dvh-2rem))]"
    footer={<AdminButton type="submit" form={formId} loading={busy} disabled={busy || invalid}>Enviar aviso</AdminButton>}>
    {query.isError ? <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar as notificações.</p><AdminButton variant="secondary" onClick={() => void query.refetch()}>Tentar novamente</AdminButton></div>
    : !query.data ? <LoadingState text="Consultando notificações..." />
    : <div className="space-y-4">
    <form id={formId} className="space-y-2" onSubmit={event => { event.preventDefault(); void send(); }}>
      <FSelect label="Motorista" value={driverId} options={[{ value: "", label: "Escolha o motorista" }, ...drivers.map(d => ({ value: d.driver_id, label: d.devices ? d.driver_name : `${d.driver_name} (sem aparelho)` }))]} onChange={(e: any) => setDriverId(e.target.value)} />
      <FInput label="Aviso" hint="De 3 a 300 caracteres" maxLength={300} value={message} onChange={(e: any) => setMessage(e.target.value)} />
      {selected && !selected.devices && <p className="text-xs text-amber-700 dark:text-amber-300">Este motorista ainda não tem aparelho registrado; o aviso não chegará.</p>}
    </form>
    {drivers.length > 0 && withoutDevice > 0 && <p className="text-xs text-muted-foreground">{withoutDevice} de {drivers.length} motoristas sem aparelho registrado. O registro acontece ao abrir o aplicativo atualizado.</p>}
    <section aria-label="Últimos envios" className="space-y-2">
      <strong className="text-sm">Últimos envios</strong>
      {!rows.length && <p className="text-sm text-muted-foreground">Nenhuma notificação nos últimos 30 dias.</p>}
      <div className="space-y-2">{rows.map(row => <NotificationRow key={row.id} row={row} />)}</div>
    </section>
  </div>}
  </AdminDialog>;
}

function NotificationRow({ row }: { row: AppNotificationRow }) {
  const status = notificationStatus(row.status, row.last_error);
  return <div className="rounded-lg border border-border p-2.5 text-xs">
    <div className="flex items-center justify-between gap-2">
      <strong className="truncate">{row.title}</strong>
      <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold", STATUS_TONE_CLASSES[status.tone as keyof typeof STATUS_TONE_CLASSES].badge)}>{status.label}</span>
    </div>
    <p className="truncate text-muted-foreground">{row.recipient} · {new Date(row.created_at).toLocaleString("pt-BR")}</p>
    {row.body && <p className="truncate">{row.body}</p>}
    {status.detail && <p className="text-muted-foreground">{status.detail}</p>}
  </div>;
}
