import { useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { locateServiceOrder } from "../infrastructure/future-opportunities.repository";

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
  const search = async () => {
    const value = number.trim();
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
      <FInput label="Número da OS" required maxLength={60} value={number} disabled={busy}
        onChange={event => { setNumber(event.target.value); setError(""); }}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void search(); } }} />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  </AdminDialog>;
}
