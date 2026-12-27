export type FinanceSection = "overview" | "receivables" | "payables" | "cancelled" | "movements" | "accounts" | "losses" | "reports" | "registries";
export type FinanceRegistrySection = "categories" | "cost-centers" | "payment-methods" | "settings";
export type FinancialAccountType = "cash" | "bank" | "pix" | "other";
export type FinancialCategoryNature = "revenue" | "expense";
export type FinancialPaymentMethodType = "cash" | "pix" | "debit_card" | "credit_card" | "boleto" | "transfer" | "other";
export type FinancialEntryType = "receivable" | "payable";
export type FinancialApprovalStatus = "draft" | "pending" | "approved" | "rejected" | "cancelled" | "reversed";
export type FinancialApprovalAction = "approve" | "reject";
export type FinancialEntryOriginType = "manual" | "service_order" | "inventory_purchase" | "recurring" | "other";
export type FinancialOperationalStatus = "open" | "partial" | "settled" | "overdue" | "cancelled";
export type FinancialAllocationMode = "amount" | "percentage";
export type FinancialSettlementStatus = "scheduled" | "posted" | "reversed";
export type FinancialMovementDirection = "credit" | "debit";
export type FinancialMovementType = "opening_balance" | "receipt" | "payment" | "fee" | "transfer_in" | "transfer_out" | "reversal" | "supply" | "withdraw" | "cash_adjustment";
export type FinancialMovementSourceType = "opening_balance" | "settlement" | "transfer" | "settlement_reversal" | "transfer_reversal" | "cash_session";
export type FinancialTransferStatus = "posted" | "reversed";

export interface FinancialAccount {
  id: string;
  warranty_partner_id?: string | null;
  organization_id: string;
  name: string;
  account_type: FinancialAccountType;
  description: string | null;
  bank_name: string | null;
  agency: string | null;
  account_number: string | null;
  pix_key: string | null;
  allows_cash_session: boolean;
  opening_balance_configured_at?: string | null;
  opening_balance_configured_by?: string | null;
  balance?: number;
  is_active: boolean;
}

export interface FinancialCategory {
  id: string;
  organization_id: string;
  name: string;
  nature: FinancialCategoryNature;
  parent_category_id: string | null;
  report_group: string | null;
  description: string | null;
  is_active: boolean;
}

export interface FinancialCostCenter {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  is_active: boolean;
}

export interface FinancialPaymentMethod {
  id: string;
  organization_id: string;
  name: string;
  method_type: FinancialPaymentMethodType;
  percentage_fee: number;
  fixed_fee: number;
  settlement_days: number;
  requires_financial_account: boolean;
  creates_future_settlement: boolean;
  default_financial_account_id: string | null;
  is_active: boolean;
}

export interface FinancialSettings {
  organization_id: string;
  second_approval_threshold: number | null;
  cash_session_enabled: boolean;
  default_receivable_category_id: string | null;
  default_payable_category_id: string | null;
  default_cost_center_id: string | null;
}

export interface FinancialEntry {
  id: string;
  organization_id: string;
  entry_type: FinancialEntryType;
  description: string;
  issue_date: string;
  competence_date: string;
  original_amount: number;
  approval_status: FinancialApprovalStatus;
  required_approvals: number;
  approval_cycle: number;
  approved_at?: string | null;
  rejected_at?: string | null;
  cancelled_at?: string | null;
  reversed_at?: string | null;
  counterpart_entity_id: string | null;
  counterpart_name_snapshot: string | null;
  counterpart_document_snapshot: string | null;
  origin_type: FinancialEntryOriginType;
  origin_reference: string | null;
  source_details?: Record<string, unknown>;
  notes: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  next_due_date?: string | null;
  operational_status?: FinancialOperationalStatus;
  approval_count?: number;
  /** Payment methods already used in recorded settlements; not a promised payment method. */
  payment_method_summary?: string | null;
  settled_amount?: number;
  remaining_amount?: number;
}

export interface FinancialInstallment {
  id: string;
  organization_id: string;
  financial_entry_id: string;
  installment_number: number;
  total_installments: number;
  due_date: string;
  original_amount: number;
  settled_amount: number;
  settled_at: string | null;
  created_at: string;
}

export interface FinancialAllocation {
  id: string;
  organization_id: string;
  financial_entry_id: string;
  category_id: string;
  category_name_snapshot: string;
  category_nature_snapshot: FinancialCategoryNature;
  cost_center_id: string | null;
  cost_center_name_snapshot: string | null;
  allocation_mode: FinancialAllocationMode;
  percentage: number | null;
  amount: number;
  created_at: string;
}

export interface FinancialApproval {
  id: string;
  organization_id: string;
  financial_entry_id: string;
  approval_cycle: number;
  approver_user_id: string;
  approver_name_snapshot: string;
  action: FinancialApprovalAction;
  approval_order: number | null;
  note: string | null;
  created_at: string;
}

export interface FinancialSettlement {
  id: string;
  organization_id: string;
  financial_entry_id: string;
  financial_installment_id: string;
  entry_type: FinancialEntryType;
  payment_method_id: string;
  payment_method_name_snapshot: string;
  financial_account_id: string;
  financial_account_name_snapshot: string;
  principal_amount: number;
  interest_amount: number;
  penalty_amount: number;
  other_additions: number;
  discount_amount: number;
  gross_amount: number;
  percentage_fee_snapshot: number;
  fixed_fee_snapshot: number;
  fee_amount: number;
  net_amount: number;
  occurred_at: string;
  expected_settlement_at: string;
  settlement_status: FinancialSettlementStatus;
  posted_at: string | null;
  reversed_at: string | null;
  reversed_by: string | null;
  reversal_reason: string | null;
  created_by: string | null;
  created_at: string;
}

export interface FinancialMovement {
  id: string;
  organization_id: string;
  financial_account_id: string;
  direction: FinancialMovementDirection;
  movement_type: FinancialMovementType;
  amount: number;
  occurred_at: string;
  source_type: FinancialMovementSourceType;
  source_id: string;
  origin_label?: string;
  /** Identificador real da OS vinculada à baixa, quando existir. */
  origin_order_id?: string | null;
  /** Título financeiro que originou a movimentação, usado para ver o comprovante. */
  origin_entry_id?: string | null;
  /** Funcionário que concluiu a OS vinculada, se identificável. */
  completed_by_name?: string | null;
  completed_at?: string | null;
  is_warranty?: boolean;
  /** Funcionário que registrou a baixa financeira. */
  settlement_by_name?: string | null;
  settlement_status?: FinancialSettlementStatus | null;
  reversal_of_movement_id: string | null;
  cash_session_id?: string | null;
  description_snapshot: string;
  created_by: string | null;
  created_at: string;
}

export interface FinancialTransfer {
  id: string;
  organization_id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  occurred_at: string;
  note: string | null;
  transfer_status: FinancialTransferStatus;
  reversed_at: string | null;
  reversed_by: string | null;
  reversal_reason: string | null;
  created_by: string | null;
  created_at: string;
}

export type FinancialCashSessionStatus = "open" | "closed";
export type FinancialRecurringFrequency = "weekly" | "monthly" | "yearly" | "custom";
export type FinancialAttachmentType = "invoice" | "boleto" | "receipt" | "proof" | "other";
export type FinancialCollectionChannel = "phone" | "whatsapp" | "email" | "sms" | "in_person" | "other";

export interface FinancialCashSession {
  id: string;
  organization_id: string;
  financial_account_id: string;
  status: FinancialCashSessionStatus;
  opening_expected_amount: number;
  opening_counted_amount: number;
  opening_difference: number;
  opening_note: string | null;
  opened_at: string;
  opened_by: string | null;
  closing_expected_amount: number | null;
  closing_counted_amount: number | null;
  closing_difference: number | null;
  closing_reason: string | null;
  closed_at: string | null;
  closed_by: string | null;
  created_at: string;
}

export interface FinancialRecurringRule {
  id: string;
  organization_id: string;
  entry_type: FinancialEntryType;
  description: string;
  original_amount: number;
  counterpart_entity_id: string | null;
  counterpart_name_snapshot: string | null;
  counterpart_document_snapshot: string | null;
  frequency: FinancialRecurringFrequency;
  interval_value: number;
  custom_days: number | null;
  start_date: string;
  end_date: string | null;
  next_occurrence_date: string;
  installment_count: number;
  first_due_offset_days: number;
  allocations: FinancialAllocationDraft[];
  notes: string | null;
  is_active: boolean;
  last_generated_at: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FinancialAttachment {
  id: string;
  rotation_degrees?: number;
  organization_id: string;
  financial_entry_id: string;
  financial_settlement_id: string | null;
  attachment_type: FinancialAttachmentType;
  file_name: string;
  storage_path: string;
  storage_bucket?: "financial-documents" | "service-images" | "logistics-evidence";
  source_media_id?: string | null;
  /** Classificação do anexo compartilhado com a OS, sem duplicar o arquivo. */
  source_document_kind?: "payment_proof" | "delivery_evidence" | null;
  mime_type: string | null;
  size_bytes: number | null;
  created_by: string | null;
  created_at: string;
  archived_at: string | null;
  archived_by: string | null;
  archive_reason: string | null;
}

export interface FinancialCollectionLog {
  id: string;
  organization_id: string;
  financial_entry_id: string;
  financial_installment_id: string | null;
  channel: FinancialCollectionChannel;
  note: string;
  contacted_at: string;
  next_follow_up_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface FinancialEvent {
  id: string;
  organization_id: string;
  financial_entry_id: string;
  event_type: string;
  event_data: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
}

export interface FinancialEntryDetail extends FinancialEntry {
  created_by_name?: string | null;
  updated_by_name?: string | null;
  last_settlement_by_name?: string | null;
  concluded_by_name?: string | null;
  actor_names?: Record<string, string>;
  installments: FinancialInstallment[];
  allocations: FinancialAllocation[];
  approvals: FinancialApproval[];
  settlements: FinancialSettlement[];
  events: FinancialEvent[];
}

export interface FinancialInstallmentDraft {
  installment_number: number;
  due_date: string;
  amount: number;
}

export interface FinancialAllocationDraft {
  category_id: string;
  cost_center_id?: string | null;
  mode: FinancialAllocationMode;
  value: number;
  amount: number;
}

export interface FinancialEntryDraft {
  id?: string | null;
  entry_type: FinancialEntryType;
  description: string;
  issue_date: string;
  competence_date: string;
  original_amount: number;
  counterpart_entity_id?: string | null;
  counterpart_name?: string | null;
  counterpart_document?: string | null;
  notes?: string | null;
  installments: FinancialInstallmentDraft[];
  allocations: FinancialAllocationDraft[];
  payment_plan?: Array<{ payment_method_id: string; amount: number }>;
}

export interface FinancialDecisionResult {
  status: "pending" | "approved" | "rejected";
  approvals: number;
  required_approvals: number;
  approval_cycle: number;
}

export interface FinancialSettlementDraft {
  entry_id: string;
  settle_all?: boolean;
  settlement_parts?: Array<Omit<FinancialSettlementDraft, "entry_id" | "settle_all" | "settlement_parts">>;
  installment_id: string;
  principal_amount: number;
  interest_amount: number;
  penalty_amount: number;
  other_additions: number;
  discount_amount: number;
  payment_method_id: string;
  financial_account_id: string;
  occurred_at: string;
}

export interface FinancialTransferDraft {
  from_account_id: string;
  to_account_id: string;
  amount: number;
  occurred_at: string;
  note?: string | null;
}


export interface FinancialReportFilters {
  from: string;
  to: string;
  category_id?: string | null;
  cost_center_id?: string | null;
  origin_type?: FinancialEntryOriginType | null;
  account_id?: string | null;
  payment_method_id?: string | null;
}

export interface FinancialDashboardVisibility {
  balance: boolean;
  receivables: boolean;
  payables: boolean;
  result: boolean;
  approvals: boolean;
  collections: boolean;
  scheduled_settlements: boolean;
}

export interface FinancialDashboardVisibility {
  balance: boolean;
  receivables: boolean;
  payables: boolean;
  result: boolean;
  approvals: boolean;
  collections: boolean;
  scheduled_settlements: boolean;
}

export interface FinancialDashboardSummary {
  from: string;
  to: string;
  visibility: FinancialDashboardVisibility;
  visibility: FinancialDashboardVisibility;
  available_balance: number;
  receivable_open: number;
  payable_open: number;
  overdue_receivable: number;
  overdue_payable: number;
  due_today_receivable: number;
  due_today_payable: number;
  upcoming_receivable: number;
  upcoming_payable: number;
  period_revenue: number;
  period_expense: number;
  period_result: number;
  pending_approvals: number;
  collection_followups: number;
  overdue_scheduled_settlements: number;
}

export interface FinancialDreRow {
  competence_month: string;
  category_id: string;
  category_name: string;
  nature: FinancialCategoryNature;
  report_group: string;
  cost_center_id: string | null;
  cost_center_name: string;
  origin_type: FinancialEntryOriginType;
  amount: number;
}

export interface FinancialDreReport {
  from: string;
  to: string;
  rows: FinancialDreRow[];
  totals: {
    revenue: number;
    expense: number;
    result: number;
  };
}

export interface FinancialCashFlowRow {
  date: string;
  forecast_in: number;
  forecast_out: number;
  forecast_net: number;
  realized_in: number;
  realized_out: number;
  realized_net: number;
}

export interface FinancialCashFlowReport {
  from: string;
  to: string;
  rows: FinancialCashFlowRow[];
  totals: {
    forecast_in: number;
    forecast_out: number;
    forecast_net: number;
    realized_in: number;
    realized_out: number;
    realized_net: number;
  };
}

export interface FinancialPaymentCorrectionDraft {
 entryId:string;
 expectedUpdatedAt:string;
 lockedCount:number;
 reason:string;
 rows:Array<{amount:number;due_date:string;payment_method_id:string;financial_account_id:string;received:boolean;occurred_at:string|null}>;
}
