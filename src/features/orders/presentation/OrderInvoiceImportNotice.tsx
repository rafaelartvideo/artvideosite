import { useQuery } from "@tanstack/react-query";
import { FileCheck2 } from "lucide-react";
import { formatCurrency, formatDateOnly, formatDateTime } from "@/shared/domain/formatters";
import { loadOrderInvoiceUsage } from "../infrastructure/order-invoice.gateway";

const SOURCE_LABEL: Record<string, string> = {
  typed: "digitação da chave", pasted: "chave colada", usb_scanner: "leitor USB", camera: "câmera do aparelho",
  phone: "celular conectado", xml_upload: "XML anexado",
};

/** Mostra, na aba de anexos, quem importou a nota fiscal da OS, quando e por qual origem. Some quando não há importação. */
export function OrderInvoiceImportNotice({ organizationId, orderId }: { organizationId: string; orderId: string }) {
  const query = useQuery({
    queryKey: ["orders", "invoice-usage", organizationId, orderId],
    enabled: Boolean(organizationId && orderId),
    staleTime: 60_000,
    queryFn: () => loadOrderInvoiceUsage(organizationId, orderId),
  });
  const rows = query.data ?? [];
  if (!rows.length) return null;
  return (
    <div className="space-y-2" data-order-invoice-import>
      {rows.map(row => (
        <div key={row.usage_id} className="flex min-w-0 items-start gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs">
          <FileCheck2 size={16} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <p className="break-words font-semibold text-foreground">
              {row.model === "65" ? "NFC-e" : "NF-e"}{row.invoice_number ? ` ${row.invoice_number}` : ""}{row.emitter_name ? ` · ${row.emitter_name}` : ""}
              {row.total_value != null ? ` · ${formatCurrency(row.total_value)}` : ""}
            </p>
            <p className="break-all font-mono text-[10px] text-muted-foreground">{row.access_key}</p>
            <p className="text-muted-foreground">
              Importada{row.used_by_name ? ` por ${row.used_by_name}` : ""} em {formatDateTime(row.used_at)}
              {row.source ? ` · origem: ${SOURCE_LABEL[row.source] ?? row.source}` : ""}
              {row.warranty_ends_on ? ` · garantia até ${formatDateOnly(row.warranty_ends_on)}` : ""}
            </p>
            {row.exception_reason && <p className="text-amber-700 dark:text-amber-400">Exceção autorizada: {row.exception_reason}</p>}
          </div>
        </div>
      ))}
    </div>
  );
}
