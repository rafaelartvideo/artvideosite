import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { Popover, PopoverAnchor, PopoverContent } from "@/shared/ui/primitives/popover";
import { locateServiceOrder, searchServiceOrders } from "../infrastructure/future-opportunities.repository";

export type OrderContactOwner = { id: string; name: string };

/** Localiza o cadastro do cliente da OS informada. As políticas de acesso (RLS) da empresa continuam valendo. */
export async function findOrderContactOwner(organizationId: string, orderNumber: string): Promise<{ orderNumber: string; owner: OrderContactOwner } | null> {
  const order = await locateServiceOrder(organizationId, orderNumber);
  if (!order) return null;
  const { data: row, error } = await supabase.from("service_orders").select("customer_id")
    .eq("organization_id", organizationId).eq("id", order.id).maybeSingle();
  if (error) throw error;
  if (!row?.customer_id) return null;
  const { data: entity, error: entityError } = await supabase.from("entities").select("id,name")
    .eq("organization_id", organizationId).eq("legacy_customer_id", row.customer_id).maybeSingle();
  if (entityError) throw entityError;
  return entity ? { orderNumber: order.os_number, owner: { id: String(entity.id), name: String(entity.name || "Cliente") } } : null;
}

/**
 * Primeiro passo de "Vincular a uma OS" num cartão de contato: identifica o cliente da OS.
 * O salvamento do contato continua no formulário compartilhado, validado também no servidor (crm_contact_save).
 */
export function ContactCardOrderLinkDialog({ organizationId, contactName, onClose, onFound }: {
  organizationId: string; contactName: string; onClose: () => void;
  onFound: (owner: OrderContactOwner, orderNumber: string) => void;
}) {
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const gate = useRef(false);
  const [term, setTerm] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const typed = number.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(typed), 300);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const orders = useQuery({
    queryKey: ["contact-card-order-search", organizationId, term],
    enabled: Boolean(organizationId && term),
    staleTime: 30_000,
    retry: false,
    queryFn: () => searchServiceOrders(organizationId, term),
  });
  const searching = Boolean(typed) && (term !== typed || orders.isFetching);
  const settled = Boolean(typed) && !searching;
  const search = async (chosen?: string) => {
    const value = (chosen ?? number).trim();
    if (!value || gate.current) return;
    gate.current = true; setBusy(true); setError("");
    try {
      const found = await findOrderContactOwner(organizationId, value);
      if (!found) { setError("OS não encontrada nesta empresa ou sem cadastro de cliente vinculado."); return; }
      onFound(found.owner, found.orderNumber);
    } catch (reason) {
      setError(systemErrorMessage(reason, "Não foi possível localizar a OS."));
    } finally {
      gate.current = false; setBusy(false);
    }
  };
  return <AdminDialog open title="Vincular a uma OS" description={"Informe a OS para adicionar " + (contactName || "o contato") + " ao cadastro do cliente."}
    onClose={() => { if (!busy) onClose(); }} className="max-w-md"
    footer={<div className="flex justify-end gap-2">
      <AdminButton variant="secondary" disabled={busy} onClick={onClose}>Cancelar</AdminButton>
      <AdminButton disabled={!number.trim() || busy} loading={busy} onClick={() => void search()}>Continuar</AdminButton>
    </div>}>
    <div className="space-y-3">
      <Popover open={listOpen && settled && !busy} onOpenChange={setListOpen}>
        <PopoverAnchor asChild>
          <div ref={anchorRef}>
            <FInput label="Número da OS" required maxLength={60} value={number} disabled={busy} loading={searching || busy}
              autoComplete="off" placeholder="Digite o número da OS"
              onFocus={() => setListOpen(true)}
              onChange={event => { setNumber(event.target.value); setError(""); setListOpen(true); }}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); setListOpen(false); void search(); } }} />
          </div>
        </PopoverAnchor>
        <PopoverContent align="center" side="bottom" sideOffset={4} collisionPadding={12}
          onOpenAutoFocus={event => event.preventDefault()}
          onInteractOutside={event => { if (anchorRef.current?.contains(event.target as Node)) event.preventDefault(); }}
          className="z-[220] w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-32px)] border-border bg-popover p-1 text-popover-foreground shadow-xl">
          <div className="max-h-48 overflow-y-auto overscroll-contain"
            onWheelCapture={event => event.stopPropagation()} onTouchMoveCapture={event => event.stopPropagation()}>
            {orders.isError ? <p role="alert" className="px-3 py-2.5 text-xs text-destructive">Não foi possível consultar as ordens de serviço.</p>
              : !orders.data?.length ? <p className="px-3 py-2.5 text-xs text-muted-foreground">Nenhuma OS encontrada.</p>
              : orders.data.map(order => <button key={order.id} type="button"
                className="block w-full rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted"
                onClick={() => { setNumber(order.os_number); setError(""); setListOpen(false); void search(order.os_number); }}>
                <span className="font-semibold text-foreground">OS {order.os_number}</span>
                {order.customer_name && <span className="ml-2 text-xs text-muted-foreground">{order.customer_name}</span>}
              </button>)}
          </div>
        </PopoverContent>
      </Popover>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  </AdminDialog>;
}
