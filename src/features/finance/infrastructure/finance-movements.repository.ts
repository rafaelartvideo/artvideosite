import { supabase } from "@/lib/supabase";
import { financeServiceOrderLabel } from "../domain/finance-origin-label.mjs";
import type {
  FinancialMovement,
  FinancialSettlementDraft,
  FinancialSettlementStatus,
  FinancialTransfer,
  FinancialTransferDraft,
} from "../domain/finance.types";

const MOVEMENT_COLUMNS = "id,organization_id,financial_account_id,direction,movement_type,amount,occurred_at,source_type,source_id,reversal_of_movement_id,cash_session_id,description_snapshot,created_by,created_at";
const TRANSFER_COLUMNS = "id,organization_id,from_account_id,to_account_id,amount,occurred_at,note,transfer_status,reversed_at,reversed_by,reversal_reason,created_by,created_at";

function requiredOrganizationId(organizationId: string) {
  const normalized = String(organizationId || "").trim();
  if (!normalized) throw new Error("Empresa ativa não encontrada.");
  return normalized;
}

function asIso(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Data/hora financeira inválida.");
  return date.toISOString();
}

export async function getFinancialAccountBalances(organizationId: string): Promise<Record<string, number>> {
  const org = requiredOrganizationId(organizationId);
  const { data, error } = await supabase.rpc("get_financial_account_balances", { p_organization_id: org });
  if (error) throw error;
  return Object.fromEntries((data || []).map((row: any) => [String(row.account_id), Number(row.balance || 0)]));
}

export type FinancialMovementListPage = {
  items: FinancialMovement[];
  total: number;
};

export async function listFinancialMovementsPage(
  organizationId: string,
  page: number,
  pageSize: number,
  search = "",
  accountId = "",
  startAt = "",
  endAt = "",
  document = "",
  os = "",
): Promise<FinancialMovementListPage> {
  const org = requiredOrganizationId(organizationId);
  const { data: pageIndex, error: pageIndexError } = await supabase.rpc(
    document || os ? "search_financial_movement_page_ids_v3" : "search_financial_movement_page_ids_v2",
    {
      p_organization_id: org,
      p_page: Math.max(1, page),
      p_page_size: Math.max(1, pageSize),
      p_search: search,
      p_account_id: accountId || null,
      p_start_at: startAt || null,
      p_end_at: endAt || null,
      ...(document || os ? { p_document: document, p_os: os } : {}),
    },
  );
  if (pageIndexError) throw pageIndexError;

  const rows = (pageIndex || []) as Array<{ id: string; total_count: number | string }>;
  const ids = rows.map(row => row.id);
  const total = rows.length ? Number(rows[0].total_count || 0) : 0;
  if (!ids.length) return { items: [], total };

  const { data, error } = await supabase
    .from("financial_movements")
    .select(MOVEMENT_COLUMNS)
    .eq("organization_id", org)
    .in("id", ids);
  if (error) throw error;

  const byId = new Map(((data || []) as FinancialMovement[]).map(item => [item.id, item]));
  const items = ids.map(id => byId.get(id)).filter(Boolean) as FinancialMovement[];
  const settlementIds = Array.from(new Set(items
    .filter(item => item.source_type === "settlement" || item.source_type === "settlement_reversal")
    .map(item => item.source_id)));
  const originBySettlement = new Map<string, string>();
  const orderIdBySettlement = new Map<string, string>();
  const entryIdBySettlement = new Map<string, string>();
  const settlementActorById = new Map<string, string>();
  const settlementStatusById = new Map<string, FinancialSettlementStatus>();
  const completedActorByOrder = new Map<string, string>();
  const completedAtByOrder = new Map<string, string>();
  const warrantyBySettlement = new Set<string>();

  // A origem real fica no título vinculado à baixa, não no tipo do lançamento bancário.
  // Uma falha na consulta complementar não deve impedir a visualização do extrato.
  if (settlementIds.length) {
    const { data: settlements, error: settlementsError } = await supabase
      .from("financial_settlements")
      .select("id,financial_entry_id,created_by,settlement_status")
      .eq("organization_id", org)
      .in("id", settlementIds);
    if (!settlementsError && settlements?.length) {
      for (const settlement of settlements) {
        if (settlement.created_by) settlementActorById.set(settlement.id, settlement.created_by);
        settlementStatusById.set(settlement.id, settlement.settlement_status as FinancialSettlementStatus);
      }
      const entryIds = Array.from(new Set(settlements.map(item => item.financial_entry_id).filter(Boolean)));
      if (entryIds.length) {
        const { data: entries, error: entriesError } = await supabase
          .from("financial_entries")
          .select("id,origin_type,origin_reference,source_details")
          .eq("organization_id", org)
          .in("id", entryIds);
        if (!entriesError) {
          const entryById = new Map((entries || []).map(item => [item.id, item]));
          for (const settlement of settlements) {
            const entry = entryById.get(settlement.financial_entry_id);
            if (!entry) continue;
            entryIdBySettlement.set(settlement.id, entry.id);
            if ((entry.source_details as Record<string, unknown> | null)?.billing_model === "partner_warranty") warrantyBySettlement.add(settlement.id);
            const osNumber = String((entry.source_details as Record<string, unknown> | null)?.os_number || "").trim();
            const origin = entry.origin_type === "service_order" ? financeServiceOrderLabel(osNumber)
              : entry.origin_type === "inventory_purchase" ? "Compra de estoque"
              : entry.origin_type === "recurring" ? "Recorrência"
              : entry.origin_type === "manual" ? "Lançamento manual"
              : entry.origin_type === "pdv_sale" ? "PDV"
              : entry.origin_type === "sales_order" ? "Vendas"
              : "Lançamento financeiro";
            originBySettlement.set(settlement.id, origin);
            if (entry.origin_type === "service_order" && entry.origin_reference) {
              orderIdBySettlement.set(settlement.id, entry.origin_reference);
            }
          }
        }
      }
    }
  }

  // Resolve a autoria em lote somente para os movimentos desta página.
  // Não confunde o responsável pela OS com quem realmente registrou a baixa.
  const orderIds = [...new Set(orderIdBySettlement.values())];
  if (orderIds.length) {
    const { data: orders, error: ordersError } = await supabase
      .from("service_orders")
      .select("id,completed_by,completed_at")
      .eq("organization_id", org)
      .in("id", orderIds);
    if (!ordersError) {
      for (const order of orders || []) {
        if (order.completed_by) completedActorByOrder.set(order.id, order.completed_by);
        if (order.completed_at) completedAtByOrder.set(order.id, order.completed_at);
      }
    }
  }
  const actorIds = [...new Set([
    ...settlementActorById.values(),
    ...completedActorByOrder.values(),
    ...items.filter(item => item.source_type === "settlement").map(item => item.created_by).filter((id): id is string => Boolean(id)),
  ])];
  const actorNames = new Map<string, string>();
  if (actorIds.length) {
    const [profilesResult, employeesResult] = await Promise.all([
      supabase.from("profiles").select("id,full_name").in("id", actorIds),
      supabase.from("employees").select("profile_id,full_name").eq("organization_id", org).in("profile_id", actorIds),
    ]);
    if (!profilesResult.error) {
      for (const actor of profilesResult.data || []) {
        if (actor.full_name) actorNames.set(actor.id, actor.full_name);
      }
    }
    if (!employeesResult.error) {
      for (const employee of employeesResult.data || []) {
        if (employee.profile_id && employee.full_name) actorNames.set(employee.profile_id, employee.full_name);
      }
    }
  }

  return {
    items: items.map(item => ({
      ...item,
      origin_order_id: orderIdBySettlement.get(item.source_id) || null,
      origin_entry_id: entryIdBySettlement.get(item.source_id) || null,
      settlement_status: settlementStatusById.get(item.source_id) || null,
      completed_at: completedAtByOrder.get(orderIdBySettlement.get(item.source_id) || "") || null,
      is_warranty: warrantyBySettlement.has(item.source_id),
      completed_by_name: actorNames.get(completedActorByOrder.get(orderIdBySettlement.get(item.source_id) || "") || "") || null,
      settlement_by_name: actorNames.get(settlementActorById.get(item.source_id) || "") ||
        (item.source_type === "settlement" ? actorNames.get(item.created_by || "") : null) || null,
      origin_label: originBySettlement.get(item.source_id) || (
        item.source_type === "transfer" || item.source_type === "transfer_reversal" ? "Transferência entre contas"
        : item.source_type === "cash_session" ? "Caixa físico"
        : item.source_type === "opening_balance" ? "Saldo inicial"
        : item.source_type === "settlement_reversal" ? "Estorno de baixa"
        : "Baixa financeira"
      ),
    })),
    total,
  };
}

export type ScheduledFinancialSettlementPage = {
  items: any[];
  total: number;
};

export async function listScheduledFinancialSettlementsPage(
  organizationId: string,
  page: number,
  pageSize: number,
): Promise<ScheduledFinancialSettlementPage> {
  const org = requiredOrganizationId(organizationId);
  const { data: pageIndex, error: pageIndexError } = await supabase.rpc(
    "search_scheduled_financial_settlement_page_ids_v1",
    {
      p_organization_id: org,
      p_page: Math.max(1, page),
      p_page_size: Math.max(1, pageSize),
    },
  );
  if (pageIndexError) throw pageIndexError;

  const rows = (pageIndex || []) as Array<{ id: string; total_count: number | string }>;
  const ids = rows.map(row => row.id);
  const total = rows.length ? Number(rows[0].total_count || 0) : 0;
  if (!ids.length) return { items: [], total };

  const { data, error } = await supabase
    .from("financial_settlements")
    .select("id,organization_id,financial_entry_id,financial_installment_id,entry_type,payment_method_id,payment_method_name_snapshot,financial_account_id,financial_account_name_snapshot,principal_amount,interest_amount,penalty_amount,other_additions,discount_amount,gross_amount,percentage_fee_snapshot,fixed_fee_snapshot,fee_amount,net_amount,occurred_at,expected_settlement_at,settlement_status,posted_at,reversed_at,reversed_by,reversal_reason,created_by,created_at")
    .eq("organization_id", org)
    .in("id", ids);
  if (error) throw error;

  const byId = new Map((data || []).map((item: any) => [item.id, item]));
  return {
    items: ids.map(id => byId.get(id)).filter(Boolean),
    total,
  };
}

export async function listFinancialTransfers(organizationId: string): Promise<FinancialTransfer[]> {
  const org = requiredOrganizationId(organizationId);
  const { data, error } = await supabase
    .from("financial_transfers")
    .select(TRANSFER_COLUMNS)
    .eq("organization_id", org)
    .order("occurred_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw error;
  return (data || []) as FinancialTransfer[];
}

export async function registerFinancialSettlement(organizationId: string, draft: FinancialSettlementDraft) {
  const org = requiredOrganizationId(organizationId);
  if (draft.settle_all && draft.settlement_parts?.length) {
    const { data, error } = await supabase.rpc("register_financial_multi_settlement" as any, {
      p_organization_id: org, p_entry_id: draft.entry_id,
      p_parts: draft.settlement_parts.map(part => ({ ...part, occurred_at: asIso(part.occurred_at) })),
    });
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase.rpc(draft.settle_all
    ? "register_financial_bulk_settlement"
    : "register_financial_settlement", {
    p_organization_id: org,
    p_entry_id: draft.entry_id,
    ...(!draft.settle_all ? { p_installment_id: draft.installment_id } : {}),
    p_principal_amount: Number(draft.principal_amount),
    p_interest_amount: Number(draft.interest_amount || 0),
    p_penalty_amount: Number(draft.penalty_amount || 0),
    p_other_additions: Number(draft.other_additions || 0),
    p_discount_amount: Number(draft.discount_amount || 0),
    p_payment_method_id: draft.payment_method_id,
    p_financial_account_id: draft.financial_account_id,
    p_occurred_at: asIso(draft.occurred_at),
  });
  if (error) throw error;
  return data as { id: string; status: string; remaining: number; gross: number; fee: number; net: number; expected_settlement_at: string };
}

export async function adjustFinancialInstallmentForecast(
  organizationId: string, installmentId: string, newAmount: number, reason: string,
): Promise<{ entry_id: string; installment_id: string; old_amount: number; new_amount: number }> {
  const org = requiredOrganizationId(organizationId);
  if (!Number.isFinite(newAmount) || newAmount <= 0) throw new Error("Informe um novo valor válido.");
  if (!String(reason || "").trim()) throw new Error("Informe o motivo da alteração.");
  const { data, error } = await supabase.rpc("adjust_financial_installment_forecast", {
    p_organization_id: org,
    p_installment_id: installmentId,
    p_new_amount: newAmount,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data;
}

export async function confirmFinancialSettlement(organizationId: string, settlementId: string, postedAt = new Date().toISOString()) {
  const org = requiredOrganizationId(organizationId);
  const { data, error } = await supabase.rpc("confirm_financial_settlement", {
    p_organization_id: org,
    p_settlement_id: settlementId,
    p_posted_at: asIso(postedAt),
  });
  if (error) throw error;
  return data;
}

export async function reverseFinancialSettlement(organizationId: string, settlementId: string, reason: string, password: string) {
  const org = requiredOrganizationId(organizationId);
  const normalizedReason = String(reason || "").trim();
  if (!normalizedReason) throw new Error("Informe o motivo do estorno.");
  const { data, error } = await (supabase as any).rpc("cancel_financial_settlement_v1", {
    p_organization_id: org,
    p_settlement_id: settlementId,
    p_reason: normalizedReason,
    p_password: password,
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || "Não foi possível cancelar a baixa.");
  return data;
}

export async function transferFinancialFunds(organizationId: string, draft: FinancialTransferDraft): Promise<string> {
  const org = requiredOrganizationId(organizationId);
  const { data, error } = await supabase.rpc("transfer_financial_funds", {
    p_organization_id: org,
    p_from_account_id: draft.from_account_id,
    p_to_account_id: draft.to_account_id,
    p_amount: Number(draft.amount),
    p_occurred_at: asIso(draft.occurred_at),
    p_note: String(draft.note || "").trim() || null,
  });
  if (error) throw error;
  if (!data) throw new Error("A transferência não retornou identificador.");
  return String(data);
}

export async function reverseFinancialTransfer(organizationId: string, transferId: string, reason: string): Promise<string> {
  const org = requiredOrganizationId(organizationId);
  const normalizedReason = String(reason || "").trim();
  if (!normalizedReason) throw new Error("Informe o motivo do estorno.");
  const { data, error } = await supabase.rpc("reverse_financial_transfer", {
    p_organization_id: org,
    p_transfer_id: transferId,
    p_reason: normalizedReason,
  });
  if (error) throw error;
  return String(data);
}

export async function configureFinancialOpeningBalance(organizationId: string, accountId: string, amount: number, note?: string | null): Promise<number> {
  const org = requiredOrganizationId(organizationId);
  const { data, error } = await supabase.rpc("configure_financial_opening_balance", {
    p_organization_id: org,
    p_account_id: accountId,
    p_amount: Number(amount || 0),
    p_note: String(note || "").trim() || null,
  });
  if (error) throw error;
  return Number(data || 0);
}

/** Only fetched for an opened statement movement; never fan out across the list. */
export async function getFinancialSettlementMovementDetails(organizationId: string, settlementId: string) {
  const org = requiredOrganizationId(organizationId);
  type Installment = { installment_number: number; total_installments: number };
  type Allocation = { principal_amount: number; installment: Installment | null };
  type SettlementDetails = {
    settlement_status: FinancialSettlementStatus; created_at: string; payment_method_name_snapshot: string; principal_amount: number; interest_amount: number; penalty_amount: number; other_additions: number; discount_amount: number; gross_amount: number; fee_amount: number; net_amount: number;
    installment: Installment | null; allocations: Allocation[];
  };
  // Evita relações PostgREST ambíguas/truncadas; os vínculos são consultados com o mesmo escopo.
  const {data,error}=await supabase.from("financial_settlements")
    .select("id,financial_installment_id,payment_method_name_snapshot,principal_amount,interest_amount,penalty_amount,other_additions,discount_amount,gross_amount,fee_amount,net_amount,settlement_status,created_at")
    .eq("organization_id",org).eq("id",settlementId).maybeSingle();
  if(error)throw error;
  if(!data)return null;
  const allocationsResult=await supabase.from("financial_settlement_allocations")
    .select("financial_installment_id,principal_amount").eq("organization_id",org).eq("financial_settlement_id",settlementId);
  const allocations=allocationsResult.data||[];
  const ids=[...new Set([data.financial_installment_id,...allocations.map(a=>a.financial_installment_id)].filter((id):id is string=>Boolean(id)))];
  const installmentsResult=ids.length ? await supabase.from("financial_installments").select("id,installment_number,total_installments").eq("organization_id",org).in("id",ids) : {data:[]};
  const byId=new Map<string,Installment>((installmentsResult.data||[]).map(i=>[i.id,{installment_number:i.installment_number,total_installments:i.total_installments}]));
  const installment=byId.get(data.financial_installment_id||"")||null;
  return {...data,installment,allocations:allocations.length?allocations.map(a=>({principal_amount:a.principal_amount,installment:byId.get(a.financial_installment_id||"")||null})):[{principal_amount:data.principal_amount,installment}]} as SettlementDetails;
}
