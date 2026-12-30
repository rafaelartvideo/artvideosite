import { supabase } from "@/lib/supabase";

/** Só vai no reenvio da fila: o banco recusa se o cartão já for de outro atendimento. */
export type Resend = { expectedTabId: string | null; ageSeconds: number };
export type Launched = { total_cents: number; tab_id: string };
export type ComandaItem = {
  id: string; kind: "plate_weight" | "plate_buffet" | "plate_child" | "product"; description: string;
  quantity: number; total_cents: number; created_at: string; by: string; cancelled: boolean; cancel_reason: string | null;
};
export type ComandaTab = { id: string; table: number | null; opened_at: string; bill_requested_at: string | null; paid_cents: number; items: ComandaItem[] };
export type ComandaCard = { number: number; token: string; blocked: boolean; tab: ComandaTab | null };
export type ComandaProduct = { id: string; name: string; price_cents: number; category: "drink" | "beer" | "dessert" | "snack" | "other"; available: number; min_quantity: number };
export type ComandaSettings = {
  price_per_kg_cents?: number; buffet_price_cents?: number; child_price_cents?: number; tare_grams?: number; cap_at_buffet?: boolean;
  manual_receipt_enabled?: boolean; restaurant_name?: string; pix_key?: string; pix_merchant_name?: string; pix_city?: string;
};
export type ComandaBoard = { settings: ComandaSettings; tables: { number: number; seats: number }[]; cards: ComandaCard[]; products: ComandaProduct[] };
export type StockItem = { id: string; name: string; category: ComandaProduct["category"]; price_cents: number; quantity: number; min_quantity: number; is_active: boolean };
export type StockMovement = { id: string; name: string; kind: "in" | "adjust" | "sale" | "cancel"; delta: number; resulting: number; note: string | null; created_at: string; by: string };
export type Stock = { items: StockItem[]; movements: StockMovement[] };
export type StockItemInput = Omit<StockItem, "id" | "quantity"> & { id: string | null; initial_quantity: number };
export type ComandaReport = {
  received: { method: string; count: number; cents: number }[];
  exit_alerts?: { card: number; note: string; closed_at: string; total: number; paid: number }[];
  closed_tabs: number;
  needs_review: { card: number; cents: number; confirmed_at: string }[];
  items: { name: string; quantity: number; cents: number; grams: number | null }[];
  staff: { name: string; launches: number; cents: number }[];
  cancelled: { description: string; cents: number; reason: string; by: string; cancelled_at: string }[];
};
export type ExitResult = {
  status: "blocked" | "empty" | "owes" | "refund" | "check" | "ok"; total_cents?: number; paid_cents?: number;
  table?: number | null; opened_at?: string; closed_at?: string | null; repeated?: boolean;
};
export type PublicComanda = {
  restaurant_name: string; number: number; blocked: boolean; total_cents: number; paid_cents: number;
  items: { description: string; quantity: number; total_cents: number }[];
  pix: { key: string; merchant_name: string; city: string } | null;
};

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const request = (supabase as any).rpc(name, args);
  // Wi-Fi sem internet não pode prender a tela: sem resposta, o lançamento vai para a fila.
  if (typeof AbortSignal.timeout === "function") request.abortSignal?.(AbortSignal.timeout(12_000));
  const { data, error } = await request;
  if (error) throw error;
  return data as T;
}

const resendArgs = (resend?: Resend) => (resend ? { p_expected_tab: resend.expectedTabId, p_age_seconds: resend.ageSeconds } : {});

export const comandasRepository = (organizationId: string) => {
  const org = { p_organization_id: organizationId };
  return {
    board: () => rpc<ComandaBoard>("comanda_board_v1", org),
    saveSettings: (settings: ComandaSettings) => rpc<void>("comanda_save_settings_v1", { ...org, p_settings: settings }),
    setup: (cards: number, tables: number) => rpc<void>("comanda_setup_v1", { ...org, p_cards: cards, p_tables: tables }),
    setSeats: (table: number, seats: number) => rpc<void>("comanda_set_seats_v1", { ...org, p_table_number: table, p_seats: seats }),
    stock: () => rpc<Stock>("comanda_stock_v1", org),
    saveStockItem: (item: StockItemInput) => rpc<string>("comanda_save_stock_item_v1", {
      ...org, p_product_id: item.id, p_name: item.name, p_category: item.category, p_price_cents: item.price_cents,
      p_min_quantity: item.min_quantity, p_is_active: item.is_active, p_initial_quantity: item.initial_quantity,
    }),
    stockMove: (productId: string, kind: "in" | "adjust", quantity: number, requestId: string, note: string | null, expectedQuantity: number) =>
      rpc<number>("comanda_stock_move_v1", {
        ...org, p_product_id: productId, p_kind: kind, p_quantity: quantity, p_request_id: requestId, p_note: note, p_expected_quantity: expectedQuantity,
      }),
    launchPlate: (card: number, mode: string, grams: number | null, requestId: string, resend?: Resend) =>
      rpc<Launched>("comanda_launch_plate_v1", { ...org, p_card_number: card, p_mode: mode, p_grams: grams, p_request_id: requestId, ...resendArgs(resend) }),
    addProduct: (card: number, itemId: string, quantity: number, requestId: string, resend?: Resend) =>
      rpc<Launched>("comanda_add_item_v1", { ...org, p_card_number: card, p_product_id: itemId, p_quantity: quantity, p_request_id: requestId, ...resendArgs(resend) }),
    setTable: (card: number, table: number | null) => rpc<void>("comanda_set_table_v1", { ...org, p_card_number: card, p_table_number: table }),
    requestBill: (table: number) => rpc<number>("comanda_request_bill_v1", { ...org, p_table_number: table }),
    cancelItem: (itemId: string, reason: string) => rpc<void>("comanda_cancel_item_v1", { ...org, p_item_id: itemId, p_reason: reason }),
    registerPayment: (cards: number[], method: "pix_key" | "cash" | "debit" | "credit", expectedCents: number) =>
      rpc<{ received_cents: number }>("comanda_register_payment_v1", { ...org, p_card_numbers: cards, p_method: method, p_expected_cents: expectedCents }),
    /** Confere e, se está paga, já libera o cartão. */
    exit: (card: number) => rpc<ExitResult>("comanda_exit_v1", { ...org, p_card_number: card }),
    blockCard: (card: number, transferTo: number | null) => rpc<void>("comanda_block_card_v1", { ...org, p_card_number: card, p_transfer_to: transferTo }),
    unblockCard: (card: number) => rpc<void>("comanda_unblock_card_v1", { ...org, p_card_number: card }),
    report: (day: string) => rpc<ComandaReport>("comanda_report_v1", { ...org, p_day: day }),
  };
};

/** Página do cliente: sem login, pela Edge Function com limite de taxa. `null` = cartão inexistente. */
export async function fetchPublicComanda(token: string): Promise<PublicComanda | null> {
  const { data, error } = await supabase.functions.invoke("comanda-public", { body: { token } });
  if (error) {
    if ((error as { context?: Response }).context?.status === 404) return null;
    throw error;
  }
  return data as PublicComanda;
}
