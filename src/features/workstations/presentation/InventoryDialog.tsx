import { AdminModuleLoading } from "@/shared/ui/admin/AdminFeedback";
import { useQuery } from "@tanstack/react-query";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { getWorkstationInventory } from "../infrastructure/workstations.gateway";

export function InventoryDialog({ workstation, onClose }: { workstation: { id: string; name: string }; onClose: () => void }) {
  const query = useQuery({ queryKey: ["workstations", "inventory", workstation.id], queryFn: () => getWorkstationInventory(workstation.id), staleTime: 60_000 });
  const entries = Object.entries(query.data?.data ?? {});
  return <AdminDialog open title={`Inventário · ${workstation.name}`} onClose={onClose} className="!max-w-[520px]" footer={<div className="flex w-full justify-end"><AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton></div>}>
    {query.isPending ? <AdminModuleLoading label="Carregando inventário" />
      : query.isError ? <p role="alert" className="text-sm text-red-600">Não foi possível consultar o inventário.</p>
      : !query.data?.available ? <p className="text-sm text-muted-foreground">Sem inventário. Ele só é coletado quando o monitoramento está ativo na política da empresa.</p>
      : <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">{entries.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{String(v)}</dd></div>)}</dl>}
  </AdminDialog>;
}
