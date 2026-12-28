export type Role = "member" | "admin";

export interface Company {
  id: string;
  name: string;
}

/** Row of the invoice_claim_status view. */
export interface Invoice {
  id: string;
  company_id: string;
  invoice_no: string;
  posting_date: string; // YYYY-MM-DD
  /** Business Central user who posted the invoice (migration 0042); null on rows uploaded before it. */
  user_id?: string | null;
  vendor_name: string | null;
  external_doc_no: string | null;
  description: string | null;
  amount_lcy: number;
  source_amount: number | null;
  original_invoice: "Yes" | "No" | null;
  manual_claim_month: string | null; // YYYY-MM-DD (first of month)
  manual_not_claimed: boolean;
  /** The invoice document (PDF or scan), when attached (migration 0017). */
  doc_path?: string | null;
  doc_name?: string | null;
  doc_uploaded_at?: string | null;
  updated_at: string;
  updated_by: string | null;
  auto_claim_month: string | null; // YYYY-MM-DD
  claim_month: string | null; // YYYY-MM-DD
  claim_status: "Claimed" | "Not Claimed";
}

/** Manual review of a schedule line against the ledger. "none" = not yet reviewed (default). */
export type LedgerAvailability = "none" | "available" | "not_available";

export const LEDGER_AVAILABILITY_LABEL: Record<LedgerAvailability, string> = {
  none: "None",
  available: "Available in ledger",
  not_available: "Not available in ledger",
};

/** Row of the schedule_line_match view. */
export interface ScheduleLine {
  id: string;
  company_id: string;
  return_month: string; // YYYY-MM-DD
  serial_no: string | null;
  invoice_date: string | null;
  tax_invoice_no: string;
  supplier_tin: string | null;
  supplier_name: string | null;
  description: string | null;
  purchase_value: number;
  vat_amount: number;
  created_at: string;
  created_by: string | null;
  ledger_availability: LedgerAvailability;
  ledger_reference: string | null;
  updated_at: string | null;
  updated_by: string | null;
  ledger_invoice_no: string | null;
}

/**
 * Entered cages of the return held on vat_returns, in return order, with the IRD cage code.
 * Cages 7, 9, 13, 14 and the checks are derived (see reports.ts).
 */
export const CAGES = [
  ["taxable_value", "A"],
  ["taxable_tax", "0"],
  ["wholesale_retail", "B/2"],
  ["suspended_supplies", "C/2A"],
  ["output_tax", "3"],
  ["zero_rated", "D"],
  ["zero_rated_services", "D1"],
  ["exempt", "E"],
  ["excluded_supplies", "E1"],
  ["imports_value", "H"],
  ["imports_deferred", "4"],
  ["imports_upfront", "5"],
  ["local_value", "I"],
  ["local_tax", "6"],
  ["suspended_purchases_value", "J"],
  ["suspended_purchases_tax", "K"],
  ["imports_no_vat", "J2"],
  ["disallowed", "8"],
  ["disallowed_suspended", "8A"],
  ["brought_forward", "10"],
  ["allowable_zero_rated", "11"],
  ["not_group_a", "12"],
  ["gross_refund", "15"],
  ["tax_payable", "16"],
  ["monthly_payments", "Q"],
  ["svat_credit", "R2"],
  ["total_credits", "17"],
  ["net_refund_payable", "18"],
] as const;
export type CageField = (typeof CAGES)[number][0];

export interface VatReturn {
  company_id: string;
  return_month: string; // YYYY-MM-DD
  zero_rated: number;
  exempt: number;
  imports_value: number;
  imports_deferred: number;
  imports_upfront: number;
  local_value: number;
  local_tax: number;
  disallowed: number;
  brought_forward: number;
  // Cages added by migration 0006; absent on rows read before it was run.
  taxable_value?: number;
  taxable_tax?: number;
  wholesale_retail?: number;
  suspended_supplies?: number;
  output_tax?: number;
  zero_rated_services?: number;
  excluded_supplies?: number;
  suspended_purchases_value?: number;
  suspended_purchases_tax?: number;
  imports_no_vat?: number;
  disallowed_suspended?: number;
  allowable_zero_rated?: number;
  not_group_a?: number;
  gross_refund?: number;
  tax_payable?: number;
  monthly_payments?: number;
  svat_credit?: number;
  total_credits?: number;
  net_refund_payable?: number;
  ledger_exports: number;
  ledger_local_sales: number;
  ledger_imports: number;
  /** Date of submission per the IRD acknowledgement, YYYY-MM-DD. */
  submitted_on?: string | null;
  updated_at?: string;
  updated_by?: string | null;
}

export type DocumentKind = "return" | "acknowledgement" | "credit_voucher";

/** The IRD statuses every company has. */
export type IrdBuiltinStatus = "received" | "pending" | "submission" | "rmi";
export const IRD_STATUS_LABEL: Record<IrdBuiltinStatus, string> = {
  received: "Credit voucher received",
  pending: "Credit voucher pending",
  submission: "Information under submission",
  rmi: "RMI Form Received",
};
/** A built-in status key, or the id of one of the company's own ird_status_options (migration 0022). */
export type IrdStatusValue = string;

/** Row of ird_status_options: an extra IRD status added by a company admin. */
export interface IrdStatusOption {
  id: string;
  company_id: string;
  label: string;
  created_at?: string;
}

/** Row of ird_status: credit voucher position of one taxable period. */
export interface IrdStatus {
  company_id: string;
  return_month: string; // YYYY-MM-DD
  status: IrdStatusValue | null;
  voucher_date: string | null; // YYYY-MM-DD
  voucher_value: number | null;
  /** Free-text remarks on the period (migration 0021). */
  remarks?: string | null;
  /** Item ticks of the period pop-up's Submissions view, e.g. {"sch3": true} (migration 0038). */
  done?: Record<string, boolean> | null;
  updated_at?: string;
  updated_by?: string | null;
}

/** Row of return_documents: a filed return or IRD acknowledgement held in storage for a period. */
export interface ReturnDocument {
  company_id: string;
  return_month: string; // YYYY-MM-DD
  kind: DocumentKind;
  path: string;
  filename: string;
  uploaded_at: string;
  uploaded_by: string | null;
}

/** Cage figures of one taxable period parsed from the "VAT Return_Upload" workbook, ready to upsert. */
export type ReturnPeriodRow = {
  return_month: string; // YYYY-MM-DD
  submitted_on: string | null;
} & Record<CageField, number>;

export type ReturnField = Exclude<
  keyof VatReturn,
  "company_id" | "return_month" | "submitted_on" | "updated_at" | "updated_by"
>;

export type CurrencyType = "USD" | "EUR";

/** Export sales or import purchases: the two reconciliation tables share one shape. */
export type ReconDirection = "export" | "import";

/**
 * Row of export_sales or import_purchases: one invoice per report month (sales_month is the
 * purchase-ledger month for imports). custom_vat_amount exists on import_purchases only.
 */
export interface ExportSale {
  id: string;
  company_id: string;
  sales_month: string; // YYYY-MM-DD (first of month)
  invoice_no: string;
  amount_fc: number;
  ex_rate: number | null;
  net_sales: number;
  cusdec_no: string | null;
  cusdec_date: string | null;
  cusdec_month: string | null;
  currency_type: CurrencyType;
  custom_ex_rate: number | null;
  custom_invoice_value: number | null;
  custom_value: number | null;
  custom_vat_base?: number | null; // imports: value on which customs charged VAT (VTD tax base)
  custom_vat_amount?: number | null;
  short_shipment: number | null;
  sales_reversed: number | null;
  updated_in_custom_report: string | null;
  /** Export Register invoice this row belongs to (migration 0024). */
  sales_invoice_id?: string | null;
  /** The row was added by the Export Register and follows its figures; otherwise it came from the old monthly upload. */
  from_register?: boolean;
  created_at: string;
  created_by: string | null;
  updated_at: string | null;
  updated_by: string | null;
}

/** Fields of an export sale / import purchase that editors may change inline. */
export type ExportEditable = Pick<
  ExportSale,
  | "cusdec_no"
  | "cusdec_date"
  | "cusdec_month"
  | "currency_type"
  | "custom_ex_rate"
  | "custom_invoice_value"
  | "custom_value"
  | "custom_vat_base"
  | "custom_vat_amount"
  | "short_shipment"
  | "sales_reversed"
  | "updated_in_custom_report"
>;

/** Fields of an export sale / import purchase that came from the uploaded report: admins may correct them. */
export type ExportReportEditable = Pick<ExportSale, "invoice_no" | "sales_month" | "amount_fc" | "ex_rate" | "net_sales">;

/** Row of customs_entries: one customs declaration line as stored. */
export interface CustomsEntry {
  id: string;
  company_id: string;
  direction: ReconDirection;
  cusdec_no: string;
  cusdec_date: string | null;
  cusdec_month: string | null;
  invoice_no: string;
  currency_type: string | null;
  ex_rate: number | null;
  invoice_value: number | null;
  customs_value: number | null;
  vat_base: number | null;
  vat_amount: number | null;
  party: string | null;
  description: string | null;
  /** Item (HS code line) of the declaration: 1 on a single-item CusDec. */
  item_no: number;
  hs_code: string | null;
  uom: string | null;
  quantity: number | null;
  cid_amount: number | null;
  cid_code: string | null;
  pal_amount: number | null;
  pal_code: string | null;
  sscl_amount: number | null;
  sscl_code: string | null;
  /** VTD (deferred) or VAT (upfront), as printed on the tax line. */
  vat_type: string | null;
  vat_code: string | null;
  /** Name of the CusDec file ("IMP 173"), from the spreadsheet's File name column or the uploaded PDF. */
  file_name?: string | null;
  /** The CusDec document in the vat-claims bucket, when one has been kept. */
  doc_path?: string | null;
  doc_name?: string | null;
  doc_uploaded_at?: string | null;
  /** The commercial invoice of the declaration, when kept. */
  invoice_doc_path?: string | null;
  invoice_doc_name?: string | null;
  invoice_doc_uploaded_at?: string | null;
  /** Other documents of the declaration (packing list, bill of lading...), when kept. */
  other_doc_path?: string | null;
  other_doc_name?: string | null;
  other_doc_uploaded_at?: string | null;
  /** The whole bundle of documents, when kept. */
  all_doc_path?: string | null;
  all_doc_name?: string | null;
  all_doc_uploaded_at?: string | null;
  /**
   * Tagged "to complete" (migration 0019): loaded from a logbook rather than read from the CusDec, so the CusDec
   * still has to be uploaded and blank or worked-out fields completed. Kept on every line of the declaration.
   */
  to_complete?: boolean;
  /** Free-text note on the line (source of the figures, what to check). */
  remarks?: string | null;
  created_at: string;
  created_by: string | null;
}

/** Fields of a stored customs entry that admins may correct after the upload. */
export type CustomsEditable = Omit<
  CustomsEntry,
  | "id"
  | "company_id"
  | "direction"
  | "doc_path"
  | "doc_name"
  | "doc_uploaded_at"
  | "invoice_doc_path"
  | "invoice_doc_name"
  | "invoice_doc_uploaded_at"
  | "other_doc_path"
  | "other_doc_name"
  | "other_doc_uploaded_at"
  | "all_doc_path"
  | "all_doc_name"
  | "all_doc_uploaded_at"
  | "created_at"
  | "created_by"
>;

/** Parsed customs entry (one CusDec item line) ready for replace_customs_entries. Null = not in the file. */
export interface CustomsUploadRow {
  cusdec_no: string;
  cusdec_date: string;
  cusdec_month: string | null;
  invoice_no: string;
  currency_type: string;
  ex_rate: number | null;
  invoice_value: number | null;
  customs_value: number | null;
  vat_base: number | null;
  vat_amount: number | null;
  party: string;
  description: string;
  /** Item (HS code line) of the declaration: 1 on a single-item CusDec. */
  item_no: number;
  hs_code: string | null;
  uom: string | null;
  quantity: number | null;
  cid_amount: number | null;
  cid_code: string | null;
  pal_amount: number | null;
  pal_code: string | null;
  sscl_amount: number | null;
  sscl_code: string | null;
  /** VTD (deferred) or VAT (upfront), as printed on the tax line. */
  vat_type: string | null;
  vat_code: string | null;
  /** Name of the CusDec file ("IMP 173"), from the spreadsheet's File name column or the uploaded PDF. */
  file_name?: string | null;
  /** From the spreadsheet's To Complete column; PDF rows are complete. */
  to_complete?: boolean;
  remarks?: string | null;
}

/** Parsed export-reconciliation row ready for replace_export_month. Null = not given in the file. */
export interface ExportUploadRow {
  invoice_no: string;
  amount_fc: number;
  ex_rate: number | null;
  net_sales: number;
  cusdec_no: string;
  cusdec_date: string;
  cusdec_month: string;
  currency_type: string;
  custom_ex_rate: number | null;
  custom_invoice_value: number | null;
  custom_value: number | null;
  custom_vat_base?: number | null;
  custom_vat_amount?: number | null;
  short_shipment: number | null;
  sales_reversed: number | null;
  updated_in_custom_report: string;
}

/** Parsed ledger row ready for replace_ledger_month. */
export interface LedgerUploadRow {
  invoice_no: string;
  posting_date: string;
  user_id: string;
  vendor_name: string;
  external_doc_no: string;
  description: string;
  amount_lcy: number;
  source_amount: number;
}

/** Parsed schedule row ready for replace_schedule_month. */
export interface ScheduleUploadRow {
  serial_no: string;
  invoice_date: string;
  tax_invoice_no: string;
  supplier_tin: string;
  supplier_name: string;
  description: string;
  purchase_value: number;
  vat_amount: number;
}
