import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Receipt } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { OrderImageLightbox, type OrderImage } from "@/features/orders/presentation/OrderImages";
import { expenseReceiptUrl, listExpenses } from "../infrastructure/logistics-pilot.repository";

/** Abre o comprovante da despesa no visualizador padrão. Sem comprovante, não mostra nada. */
export function ExpenseReceiptButton({ path }: { path: string | null }) {
  const [image, setImage] = useState<OrderImage | null>(null);
  const [error, setError] = useState("");
  if (!path) return null;
  const view = async () => {
    setError("");
    try {
      setImage({ key: path, name: "Comprovante de despesa." + path.split(".").pop(), url: await expenseReceiptUrl(path) });
    } catch (cause) {
      setError(systemErrorMessage(cause));
    }
  };
  return (
    <>
      <AdminButton variant="secondary" size="sm" onClick={view}>
        <Receipt size={15} /> Ver comprovante
      </AdminButton>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      {image && <OrderImageLightbox image={image} onClose={() => setImage(null)} />}
    </>
  );
}

/** Despesas de uma jornada encerrada, cada uma com o seu comprovante. */
export function JourneyExpenseList({ org, shift, rows, labels }: { org: string; shift: string; rows: { id: string; category: string; description: string; amount: number; created_at: string }[]; labels: Record<string, string> }) {
  const q = useQuery({ queryKey: ["logistics-expenses", org, shift], queryFn: () => listExpenses(org, shift), retry: false, refetchOnWindowFocus: false });
  const receipt = new Map((q.data ?? []).map((expense) => [expense.id, expense.receipt_path]));
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nenhuma despesa registrada.</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.slice(0, 500).map((expense) => (
        <li key={expense.id} className="flex items-start justify-between gap-2 py-2 text-sm">
          <div className="min-w-0">
            {labels[expense.category] ?? expense.category} · {expense.description}
            <p className="text-xs text-muted-foreground">{new Date(expense.created_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <strong className="tabular-nums">{Number(expense.amount).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</strong>
            <ExpenseReceiptButton path={receipt.get(expense.id) ?? null} />
          </div>
        </li>
      ))}
    </ul>
  );
}
