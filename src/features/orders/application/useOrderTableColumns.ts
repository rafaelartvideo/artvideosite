import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { DEFAULT_ORDER_TABLE_COLUMNS, normalizeOrderTableColumns, type OrderTableColumn } from "../domain/order-table-columns.mjs";

export function useOrderTableColumns(organizationId: string | null | undefined, enabled: boolean) {
  const qc = useQueryClient();
  const key = ["orders-table-columns", organizationId] as const;
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(organizationId && enabled),
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("order_table_column_settings")
        .select("visible_columns").eq("organization_id", organizationId).maybeSingle();
      if (error) throw error;
      return normalizeOrderTableColumns(data?.visible_columns);
    },
  });
  const mutation = useMutation({
    mutationFn: async (value: readonly OrderTableColumn[]) => {
      if (!organizationId || !enabled) throw new Error("Empresa indisponível.");
      const columns = normalizeOrderTableColumns(value);
      const { data, error } = await (supabase as any).from("order_table_column_settings")
        .upsert({ organization_id: organizationId, visible_columns: columns }, { onConflict: "organization_id" })
        .select("visible_columns").single();
      if (error) throw error;
      const saved = normalizeOrderTableColumns(data?.visible_columns);
      if (JSON.stringify(saved) !== JSON.stringify(columns)) throw new Error("Não foi possível confirmar as colunas salvas.");
      return saved;
    },
    onSuccess: data => qc.setQueryData(key, data),
  });
  return { columns: query.data ?? DEFAULT_ORDER_TABLE_COLUMNS, loading: enabled && query.isPending, error: query.error, retry: query.refetch, save: mutation.mutateAsync };
}
