import { useEffect, useRef, useState } from "react";
import { CircleAlert } from "lucide-react";
import { formatPhone } from "@/shared/domain/formatters";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { operateWhatsAppChannel, type WhatsAppChannel } from "../infrastructure/whatsapp-channels.repository";
import { disconnectedServiceChannel, serviceChannelToCheck } from "../domain/whatsapp-connection-health";

const CHECK_INTERVAL = 120_000;

function formatNoticePhone(value: string | null | undefined): string {
  if (!value) return "—";
  const digits = value.split("@")[0].replace(/\D/g, "");
  const national = digits.startsWith("55") && (digits.length === 12 || digits.length === 13)
    ? digits.slice(2) : digits;
  return national.length === 10 || national.length === 11 ? formatPhone(national) : value;
}

export function WhatsAppConnectionNotice({ organizationId, onOpenConnections }: {
  organizationId: string;
  onOpenConnections: () => void;
}) {
  const [disconnected, setDisconnected] = useState<WhatsAppChannel | null>(null);
  const notified = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let running = false;
    let timer: number | undefined;
    notified.current = null;
    setDisconnected(null);

    const schedule = () => {
      if (!cancelled && document.visibilityState === "visible") {
        timer = window.setTimeout(() => void check(), CHECK_INTERVAL);
      }
    };

    const check = async () => {
      if (cancelled || running || document.visibilityState !== "visible") return;
      if (timer !== undefined) window.clearTimeout(timer);
      running = true;
      try {
        const result = await operateWhatsAppChannel(organizationId, "list");
        if (cancelled) return;
        let rows = (result.channels ?? (result.channel ? [result.channel] : []))
          .filter(channel => channel.organization_id === organizationId);
        const active = serviceChannelToCheck(rows, Date.now());
        // Não consultar sessões pausadas; o último status é partilhado entre
        // usuários, reduzindo requisições à WuzAPI quando outro já o verificou.
        if (active) {
          const status = await operateWhatsAppChannel(organizationId, "status", active.id);
          if (cancelled) return;
          if (status.channel?.id === active.id && status.channel.organization_id === organizationId) {
            const refreshed = status.channel;
            rows = rows.map(channel => channel.id === refreshed.id ? refreshed : channel);
          }
        }
        const offline = disconnectedServiceChannel(rows);
        setDisconnected(offline);
        if (!offline) {
          notified.current = null;
        } else if (notified.current !== offline.id) {
          notified.current = offline.id;
          notifyAdmin(`WhatsApp desconectado: ${offline.display_name} (${formatNoticePhone(offline.phone)}). Verifique as conexões.`, "error");
        }
      } catch {
        // Falha de consulta não comprova desconexão do número.
        // Preserva o último estado confirmado e tenta novamente depois.
      } finally {
        running = false;
        schedule();
      }
    };

    const visibilityChanged = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", visibilityChanged);
    void check();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [organizationId]);

  if (!disconnected || disconnected.organization_id !== organizationId) return null;
  return <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-foreground sm:px-6">
    <div className="flex min-w-0 items-center gap-2">
      <CircleAlert size={18} className="shrink-0 text-amber-600 dark:text-amber-400" />
      <span><strong>WhatsApp desconectado:</strong> {disconnected.display_name} ({formatNoticePhone(disconnected.phone)}).</span>
    </div>
    <AdminButton variant="secondary" size="sm" onClick={onOpenConnections}>Ver conexões</AdminButton>
  </div>;
}
