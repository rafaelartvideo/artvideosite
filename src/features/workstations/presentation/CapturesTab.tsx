import { useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image as ImageIcon, Trash2 } from "lucide-react";
import { AdminButton, AdminCard, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { AdminModuleLoading, LoadingSpinner, ConfirmDialog, EmptyState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatBytes, type CaptureItem } from "../domain/screens-format";
import { deleteCaptures, getScreensOverview, listCaptures, viewCaptures, type CaptureFilters } from "../infrastructure/screens.gateway";

const dateTime = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const startOfDay = (value: string) => value ? new Date(`${value}T00:00:00`).toISOString() : null;
const endOfDay = (value: string) => value ? new Date(new Date(`${value}T00:00:00`).getTime() + 86_400_000).toISOString() : null;

/** URLs temporárias (60 s) das capturas visíveis; renovadas quando a lista muda ou perto de expirar. */
function useSignedUrls(organizationId: string, items: CaptureItem[]) {
  const ids = items.map(item => item.id);
  return useQuery({
    queryKey: ["workstations", organizationId, "capture-urls", ids.join(",")], enabled: ids.length > 0, staleTime: 45_000, gcTime: 60_000, retry: 1,
    queryFn: async () => {
      const urls: Record<string, string | null> = {};
      for (let i = 0; i < ids.length; i += 60) for (const entry of (await viewCaptures(organizationId, ids.slice(i, i + 60))).items) urls[entry.id] = entry.url;
      return urls;
    },
  });
}

export function CapturesTab({ organizationId, canDelete }: { organizationId: string; canDelete: boolean }) {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({ workstationId: "", windowsUser: "", from: "", to: "", timeFrom: "", timeTo: "" });
  const [applied, setApplied] = useState(filters);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState<CaptureItem | null>(null);
  const stations = useQuery({ queryKey: ["workstations", organizationId, "screens"], queryFn: () => getScreensOverview(organizationId), staleTime: 30_000 });
  const query = useInfiniteQuery({
    queryKey: ["workstations", organizationId, "captures", applied],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => listCaptures(organizationId, {
      workstationId: applied.workstationId || null, windowsUser: applied.windowsUser, from: startOfDay(applied.from), to: endOfDay(applied.to),
      timeFrom: applied.timeFrom || null, timeTo: applied.timeTo || null, before: pageParam,
    } satisfies CaptureFilters),
    getNextPageParam: page => page.has_more && page.items.length ? page.items[page.items.length - 1].taken_at : undefined,
    staleTime: 20_000,
  });
  const items = useMemo(() => query.data?.pages.flatMap(page => page.items) ?? [], [query.data]);
  const usage = query.data?.pages[0]?.usage;
  const limitMb = query.data?.pages[0]?.storage_limit_mb;
  const urls = useSignedUrls(organizationId, items);
  const remove = useMutation({
    mutationFn: (ids: string[]) => deleteCaptures(organizationId, ids),
    onSuccess: ({ deleted }) => { notifyAdmin(`${deleted} captura${deleted === 1 ? "" : "s"} excluída${deleted === 1 ? "" : "s"}.`); setSelected(new Set()); setOpen(null); void queryClient.invalidateQueries({ queryKey: ["workstations", organizationId, "captures"] }); },
    onError: error => notifyAdmin(systemErrorMessage(error, "Não foi possível excluir."), "error"),
  });
  const set = (patch: Partial<typeof filters>) => setFilters(current => ({ ...current, ...patch }));
  const stationOptions = [{ value: "", label: "Todos os computadores" }, ...(stations.data?.stations ?? []).map(s => ({ value: s.id, label: s.name }))];
  const toggle = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return <div className="flex flex-1 flex-col gap-4">
    <AdminCard className="space-y-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <FSelect label="Computador" value={filters.workstationId} options={stationOptions} onChange={(e: { target: { value: string } }) => set({ workstationId: e.target.value })} />
        <FInput label="Usuário do Windows" value={filters.windowsUser} maxLength={60} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ windowsUser: e.target.value })} />
        <FInput label="Data inicial" type="date" value={filters.from} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ from: e.target.value })} />
        <FInput label="Data final" type="date" value={filters.to} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ to: e.target.value })} />
        <FInput label="Hora inicial" type="time" value={filters.timeFrom} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ timeFrom: e.target.value })} />
        <FInput label="Hora final" type="time" value={filters.timeTo} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ timeTo: e.target.value })} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground" role="status">{usage ? `${usage.count} captura${usage.count === 1 ? "" : "s"} guardada${usage.count === 1 ? "" : "s"} · ${formatBytes(usage.bytes)}${limitMb ? ` de ${formatBytes(limitMb * 1024 * 1024)}` : ""} · retenção de ${query.data?.pages[0]?.retention_days} dias` : ""}</p>
        <div className="flex gap-2">
          {canDelete && selected.size > 0 && <AdminButton size="sm" variant="danger" onClick={() => setConfirm(true)}><Trash2 size={14} /> Excluir {selected.size}</AdminButton>}
          <AdminButton size="sm" variant="secondary" onClick={() => { setApplied({ ...filters }); setSelected(new Set()); }}>Aplicar filtros</AdminButton>
        </div>
      </div>
    </AdminCard>
    {query.isError && <p role="alert" className="text-sm text-red-600">Não foi possível carregar as capturas. <button className="underline" onClick={() => void query.refetch()}>Tentar novamente</button></p>}
    {query.isPending && <AdminModuleLoading className="flex-1" label="Carregando capturas" />}
    {!query.isPending && !query.isError && items.length === 0 && <EmptyState icon={ImageIcon} title="Nenhuma captura encontrada" message="As capturas periódicas aparecem aqui quando a empresa as ativa e os computadores estão online no horário permitido." />}
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map(item => <figure key={item.id} className="min-w-0 space-y-1">
        <div className="relative aspect-video overflow-hidden rounded-md border border-border bg-muted/40">
          {urls.data?.[item.id] ? <button className="block h-full w-full" onClick={() => setOpen(item)} aria-label={`Abrir captura de ${item.workstation_name} às ${dateTime(item.taken_at)}`}><img src={urls.data[item.id]!} alt="" className="h-full w-full object-cover" loading="lazy" /></button>
            : <div className="grid h-full place-items-center text-xs text-muted-foreground">{urls.isPending ? <span role="status" className="flex flex-col items-center gap-2"><span>Carregando captura...</span><span className="text-primary"><LoadingSpinner size="sm" /></span></span> : "Indisponível"}</div>}
          {canDelete && <input type="checkbox" className="absolute left-2 top-2 h-4 w-4" checked={selected.has(item.id)} onChange={() => toggle(item.id)} aria-label="Selecionar captura" />}
        </div>
        <figcaption className="break-words text-xs"><span className="font-medium">{item.workstation_name}</span><br /><span className="text-muted-foreground">{dateTime(item.taken_at)}{item.windows_user ? ` · ${item.windows_user}` : ""}{item.monitor_index > 0 ? ` · monitor ${item.monitor_index + 1}` : ""}</span></figcaption>
      </figure>)}
    </div>
    {query.hasNextPage && <div className="flex justify-center"><AdminButton variant="secondary" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>{query.isFetchingNextPage ? <><LoadingSpinner size="sm" /> Carregando...</> : "Carregar mais"}</AdminButton></div>}
    {open && <ViewerDialog item={open} url={urls.data?.[open.id] ?? null} canDelete={canDelete} onDelete={() => setSelected(new Set([open.id])) } onClose={() => setOpen(null)} onConfirmDelete={() => remove.mutate([open.id])} />}
    {confirm && <ConfirmDialog message={`Excluir ${selected.size} captura${selected.size === 1 ? "" : "s"}? O arquivo é apagado e a ação é registrada na auditoria.`} onCancel={() => setConfirm(false)}
      onConfirm={async () => { setConfirm(false); await remove.mutateAsync([...selected]); }} />}
  </div>;
}

function ViewerDialog({ item, url, canDelete, onClose, onConfirmDelete }: { item: CaptureItem; url: string | null; canDelete: boolean; onDelete: () => void; onClose: () => void; onConfirmDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  return <AdminDialog open title={`${item.workstation_name} · ${dateTime(item.taken_at)}`} onClose={onClose} className="!max-w-[1100px]"
    footer={<div className="flex w-full justify-between gap-2"><span className="text-xs text-muted-foreground">{item.width}×{item.height} · {formatBytes(item.bytes)}{item.windows_user ? ` · ${item.windows_user}` : ""}</span>
      <div className="flex gap-2">{canDelete && <AdminButton variant="danger" onClick={() => setAsking(true)}><Trash2 size={14} /> Excluir</AdminButton>}<AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton></div></div>}>
    {url ? <img src={url} alt={`Captura de ${item.workstation_name}`} className="max-h-[75vh] w-full rounded-md object-contain" /> : <p className="py-8 text-center text-sm text-muted-foreground">A captura não está mais disponível.</p>}
    {asking && <ConfirmDialog message="Excluir esta captura? A ação é registrada na auditoria." onCancel={() => setAsking(false)} onConfirm={async () => { setAsking(false); onConfirmDelete(); }} />}
  </AdminDialog>;
}
