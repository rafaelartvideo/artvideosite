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
export function JourneyExpenseList({ org, shift }: { org: string; shift: string }) {
  const q = useQuery({ queryKey: ["logistics-expenses", org, shift], queryFn: () => listExpenses(org, shift), retry: false, refetchOnWindowFocus: false });
  if (q.isError) return <p role="alert" className="text-sm">Não foi possível consultar as despesas.</p>;
  if (!q.data?.length) return null;
  return (
    <ul className="space-y-2">
      {q.data.slice(0, 500).map((expense) => (
        <li key={expense.id} className="flex items-start justify-between gap-2 border-b border-border pb-2 text-sm">
          <div className="min-w-0">
            {expense.description}
            <p className="text-xs text-muted-foreground">{new Date(expense.created_at).toLocaleString("pt-BR")}</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <span>{Number(expense.amount).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</span>
            <ExpenseReceiptButton path={expense.receipt_path} />
          </div>
        </li>
      ))}
    </ul>
  );
}
