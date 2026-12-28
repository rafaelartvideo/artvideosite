import { AdminSearchClearButton, AdminSearchSortMenu } from "@/shared/ui/admin/AdminSearchPanel";
import { cn } from "@/shared/domain/formatters";
import { AdminCard, AdminDialog, AdminPage, AdminStickyToolbar, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import type { useOrderHistory } from "../application/useOrderHistory";

export function OrderHistoryPage({
  open,
  order,
  history,
  canCreate,
  formatDate,
  onClose,
  breadcrumb = "Ordens de Serviço",
}: {
  open: boolean;
  order: any;
  history: Pick<ReturnType<typeof useOrderHistory>, "userFilter" | "setUserFilter" | "authorOptions" | "dateFilter" | "setDateFilter" | "sort" | "setSort" | "clearFilters" | "loading" | "entries" | "modalOpen" | "setModalOpen" | "text" | "setText" | "saving" | "submit">;
  canCreate: boolean;
  formatDate: (value?: string | null, time?: boolean) => string;
  onClose: () => void;
  breadcrumb?: string;
}) {
  const entries = history.entries.filter(item => item.type === "note");
  if (!open) return null;
  return <>
    <AdminPage open onClose={onClose} breadcrumb={`${breadcrumb} > ${order.os_number || "OS"} > Histórico`} title="Histórico da OS" subtitle="Registros da equipe" maxW="max-w-2xl">
      <div className="space-y-4 p-4 sm:p-5">
        <AdminCard className="bg-muted/35 p-3 shadow-none">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <div className="min-w-0 w-full">
              <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Usuário</label>
              <AdminSelect
                value={history.userFilter}
                onValueChange={history.setUserFilter}
                ariaLabel="Usuário"
                className="w-full min-w-0 text-xs font-medium normal-case"
                options={[
                  { value: "", label: "Todos os usuários" },
                  ...history.authorOptions.map(author => ({ value: author.id, label: author.name })),
                ]}
              />
            </div>

            <div className="flex min-w-0 w-full items-end gap-2">
              <label className="min-w-0 flex-1 text-[10px] font-bold uppercase text-muted-foreground">
                Data
                <input type="date" value={history.dateFilter} onChange={event => history.setDateFilter(event.target.value)}
                  className={cn(INPUT, "mt-1 w-full min-w-0 text-xs font-medium normal-case")} />
              </label>
              <AdminSearchSortMenu
                variant="surface"
                value={history.sort}
                onChange={history.setSort}
                label="Ordenação do histórico"
                options={[{ value: "desc", label: "Mais recentes" }, { value: "asc", label: "Mais antigos" }]}
              />
            </div>

            {(history.userFilter || history.dateFilter || history.sort !== "desc") && (
              <div className="flex min-w-0 items-end">
                <AdminSearchClearButton variant="surface" onClick={history.clearFilters} />
              </div>
            )}
          </div>
        </AdminCard>
        {history.loading && entries.length === 0
          ? <LoadingState text="Carregando histórico..." />
          : entries.length === 0
            ? <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nenhum registro encontrado.</div>
            : <div className="space-y-3">{entries.map(item => (
              <AdminCard key={item.id} className="min-w-0 border-primary/15 p-4 shadow-none">
                <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-black text-foreground">{item.author}</p>
                    <p className="mt-0.5 break-words text-[10px] font-bold uppercase text-muted-foreground">{item.title}</p>
                  </div>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{formatDate(item.createdAt, true)}</span>
                </div>
                <p className="mt-3 break-words whitespace-pre-line text-sm leading-relaxed text-foreground">{item.content}</p>
              </AdminCard>
            ))}</div>}
      </div>
      <AdminStickyToolbar className="flex items-center justify-between gap-2 px-3 py-3 sm:px-5 sm:py-4">
        <BtnSecondary onClick={onClose} className="w-auto shrink-0">Voltar</BtnSecondary>
        {canCreate && <BtnPrimary onClick={() => { history.setText(""); history.setModalOpen(true); }} className="ml-auto w-auto shrink-0">Novo</BtnPrimary>}
      </AdminStickyToolbar>
    </AdminPage>
    {history.modalOpen && canCreate && <AdminDialog open={history.modalOpen} onClose={() => { if (!history.saving) history.setModalOpen(false); }} title="Novo registro" description="Adicione uma observação permanente ao histórico" className="max-w-lg" footer={<div className="flex w-full gap-2 sm:justify-end sm:gap-3"><BtnSecondary onClick={() => history.setModalOpen(false)} className="min-w-0 flex-1 sm:flex-none">Cancelar</BtnSecondary><BtnPrimary onClick={history.submit} disabled={!history.text.trim() || history.saving} className="min-w-0 flex-1 sm:flex-none">{history.saving ? "Registrando..." : "Registrar no histórico"}</BtnPrimary></div>}>
      <textarea value={history.text} onChange={(event) => history.setText(event.target.value)} maxLength={2000} rows={6} placeholder="Escreva o que precisa ficar registrado nesta OS..." className={cn(INPUT, "h-auto min-w-0 resize-y text-sm")} />
      <div className="mt-2 flex justify-between gap-3 text-[10px] text-[#5a6a82]"><span>O registro não poderá ser editado ou excluído.</span><span className="shrink-0">{history.text.length}/2000</span></div>
    </AdminDialog>}
  </>;
}
