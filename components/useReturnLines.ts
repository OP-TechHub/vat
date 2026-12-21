"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useApp } from "./AppShell";
import { ALL_YEARS } from "@/lib/format";
import { loadCustomsEntries, loadExportSales, loadInvoices, loadScheduleLines } from "@/lib/data";
import { retCalc, type ReturnCalc } from "@/lib/reports";
import { RET_BY, type PeriodRow, type RetKey } from "@/lib/irdPeriods";
import type { CustomsEntry, ExportSale, Invoice, ReturnField, ScheduleLine } from "@/lib/types";

interface Ledger {
  company: string;
  invoices: Invoice[];
  schedule: ScheduleLine[];
  exports: ExportSale[];
  imports: CustomsEntry[];
}

/**
 * The VAT reconciliation lines of each period (retCalc). The lines comparing the return with the ledger, schedule,
 * Export reconciliation and Import Register need those of every year: they load once `needsLedger` is true and
 * are null until then.
 */
export function useReturnLines(rows: PeriodRow[], needsLedger: boolean) {
  const { supabase, company } = useApp();
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  useEffect(() => {
    if (!needsLedger || !company || ledger?.company === company.id) return;
    let live = true;
    setLedgerLoading(true);
    const none = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
    void Promise.all([
      none(loadInvoices(supabase, company.id, ALL_YEARS)),
      none(loadScheduleLines(supabase, company.id, ALL_YEARS)),
      none(loadExportSales(supabase, company.id, ALL_YEARS)),
      none(loadCustomsEntries(supabase, "import", company.id)),
    ]).then(([invoices, schedule, exports, imports]) => {
      if (!live) return;
      setLedger({ company: company.id, invoices, schedule, exports, imports });
      setLedgerLoading(false);
    });
    return () => {
      live = false;
    };
  }, [needsLedger, company, supabase, ledger?.company]);

  const current = ledger && ledger.company === company?.id ? ledger : null;
  const calcs = useMemo(() => {
    const m = new Map<string, ReturnCalc>();
    for (const row of rows)
      if (row.ret)
        m.set(row.month, retCalc(row.ret, current?.schedule ?? [], current?.invoices ?? [], current?.exports ?? [], current?.imports ?? []));
    return m;
  }, [rows, current]);

  /** A line's value for a period: null without return data (or while the data it needs loads). */
  const retValue = useCallback(
    (row: PeriodRow, k: RetKey): number | null => {
      if (!row.ret) return null;
      if (k.startsWith("r_")) return +(row.ret[k.slice(2) as ReturnField] ?? 0) || 0;
      if (RET_BY.get(k)?.ledger && !current) return null;
      const v = calcs.get(row.month)?.[k.slice(2) as keyof ReturnCalc];
      return v == null ? null : +v;
    },
    [calcs, current],
  );

  return { retValue, ledgerLoading, ledger: current };
}
