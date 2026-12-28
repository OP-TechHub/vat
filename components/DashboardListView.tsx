"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import * as XLSX from "xlsx";
import { useApp } from "./AppShell";
import { fetchAll } from "@/lib/data";
import { downloadWorkbook } from "@/lib/download";
import { MN, mLabel, monthKey } from "@/lib/format";
import { PART_LABEL, inDrill, money, parseDrill, partOf, type DashInvoice } from "@/lib/dashboard";

interface ListInvoice extends DashInvoice {
  id: string;
  invoice_no: string;
  external_doc_no: string | null;
  description: string | null;
  claim_month: string | null;
  doc_name?: string | null;
}

const BASE = "id,invoice_no,posting_date,vendor_name,external_doc_no,description,amount_lcy,original_invoice,claim_status,claim_month,doc_name";

type Col = { key: string; head: string; get: (r: ListInvoice) => string | number | null; num?: boolean };
const COLS: Col[] = [
  { key: "invoice_no", head: "Invoice no.", get: (r) => r.invoice_no },
  { key: "posting_date", head: "Posting date", get: (r) => r.posting_date },
  { key: "user_id", head: "User ID", get: (r) => r.user_id ?? null },
  { key: "vendor_name", head: "Vendor", get: (r) => r.vendor_name ?? null },
  { key: "external_doc_no", head: "External doc. no.", get: (r) => r.external_doc_no },
  { key: "description", head: "Description", get: (r) => r.description },
  { key: "amount_lcy", head: "Amount (LCY)", get: (r) => Number(r.amount_lcy), num: true },
  { key: "original_invoice", head: "Original VAT invoice", get: (r) => r.original_invoice ?? "Not marked" },
  { key: "status", head: "Status", get: (r) => (partOf(r) === "claimed" ? "Claimed" : "Not claimed") },
  { key: "claim_month", head: "Claimed month", get: (r) => (r.claim_month ? mLabel(monthKey(r.claim_month)) : null) },
  { key: "doc", head: "Invoice document", get: (r) => r.doc_name ?? null },
];

const fmtDay = (d: string) => `${+d.slice(8)} ${MN[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * VAT › Dashboard › list: the invoices behind a figure clicked on the Dashboard (`?from&to&part&user&vendor&title`,
 * `lib/dashboard.ts` drillHref), chosen by the same rules the charts count by (`inDrill`), with a search box,
 * sortable headings, a total and Download Excel (the list plus a sheet of the filters).
 */
export default function DashboardListView() {
  const { supabase, company } = useApp();
  const params = useSearchParams();
  const drill = useMemo(() => parseDrill(new URLSearchParams(params.toString())), [params]);
  const [rows, setRows] = useState<ListInvoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "posting_date", dir: 1 });

  const load = useCallback(async () => {
    if (!company || !drill) return setRows([]);
    const query = (cols: string) =>
      fetchAll<ListInvoice>((a, b) => {
        let s = supabase.from("invoice_claim_status").select(cols).eq("company_id", company.id).gte("posting_date", drill.from).lte("posting_date", drill.to);
        if (drill.part === "claimed") s = s.eq("claim_status", "Claimed");
        else if (drill.part) s = s.neq("claim_status", "Claimed");
        return s.order("posting_date").order("invoice_no").range(a, b) as unknown as PromiseLike<{
          data: ListInvoice[] | null;
          error: { message: string } | null;
        }>;
      });
    try {
      let got: ListInvoice[];
      try {
        got = await query(BASE + ",user_id");
      } catch (e) {
        if (!(e instanceof Error && /user_id/.test(e.message))) throw e;
        got = await query(BASE); // before migration 0042
      }
      // The same rules as the charts, so the list always matches the figure clicked.
      setRows(got.filter((r) => inDrill(drill, r)));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRows([]);
    }
  }, [supabase, company, drill]);
  useEffect(() => {
    setRows(null);
    void load();
  }, [load]);

  const shown = useMemo(() => {
    if (!rows) return [];
    const s = q.trim().toLowerCase();
    const r = s ? rows.filter((x) => COLS.some((c) => String(c.get(x) ?? "").toLowerCase().includes(s))) : rows;
    const col = COLS.find((c) => c.key === sort.key)!;
    return [...r].sort((a, b) => {
      const x = col.get(a);
      const y = col.get(b);
      if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
      const c = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
      return c * sort.dir || collator.compare(a.invoice_no, b.invoice_no);
    });
  }, [rows, q, sort]);
  const sum = shown.reduce((t, r) => t + Number(r.amount_lcy), 0);

  if (!drill)
    return (
      <div className="dash-card">
        <div className="msg msg-err">This link does not say which invoices to list.</div>
        <Link href="/vat/dashboard" className="btn self-start">
          ← Back to the dashboard
        </Link>
      </div>
    );

  const filters: [string, string][] = [
    ["Period", `${fmtDay(drill.from)} – ${fmtDay(drill.to)}`],
    ...(drill.part ? [["Status", PART_LABEL[drill.part]] as [string, string]] : []),
    ...(drill.user != null ? [["User ID", drill.user] as [string, string]] : []),
    ...(drill.vendor != null ? [["Vendor", drill.vendor] as [string, string]] : []),
    ...(q.trim() ? [["Search", q.trim()] as [string, string]] : []),
  ];
  const title = drill.title || "Invoices";

  function download() {
    const head = COLS.map((c) => c.head);
    const body = shown.map((r) => COLS.map((c) => c.get(r) ?? ""));
    const ws = XLSX.utils.aoa_to_sheet([head, ...body, [], ["Total", "", "", "", "", `${shown.length} invoices`, Math.round(sum * 100) / 100]]);
    ws["!cols"] = head.map((h, i) => ({ wch: i === 5 ? 40 : Math.max(12, h.length + 2) }));
    const fs = XLSX.utils.aoa_to_sheet([["Filter", "Value"], ...filters, ["Company", company?.name ?? ""], ["Downloaded", new Date().toLocaleString("en-GB")]]);
    fs["!cols"] = [{ wch: 14 }, { wch: 60 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Invoices");
    XLSX.utils.book_append_sheet(wb, fs, "Filters");
    const name = `${title} ${company?.name ?? ""} ${new Date().toISOString().slice(0, 10)}`.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
    downloadWorkbook(wb, name.slice(0, 150) + ".xlsx");
  }

  const Head = ({ c, children }: { c: Col; children: ReactNode }) => {
    const on = sort.key === c.key ? sort.dir : 0;
    return (
      <th className={c.num ? "num" : undefined} aria-sort={on === 1 ? "ascending" : on === -1 ? "descending" : undefined}>
        <button type="button" className="sort-head" onClick={() => setSort((s) => (s.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 }))}>
          {children}
          <span aria-hidden="true" className={on ? "" : "opacity-30"}>
            {on === 1 ? " ▲" : on === -1 ? " ▼" : " ↕"}
          </span>
        </button>
      </th>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <header className="dash-hero">
        <div className="min-w-0">
          <Link href="/vat/dashboard" className="text-[12px] text-accent font-semibold no-underline hover:underline">
            ← Dashboard
          </Link>
          <h1 className="text-[22px] leading-tight font-semibold m-0 mt-1">{title}</h1>
          <div className="flex flex-wrap gap-1.5 mt-2.5">
            {filters.map(([k, v]) => (
              <span key={k} className="dash-chip cursor-default">
                <span className="text-muted mr-1">{k}:</span> {v}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="text-right">
            <div className="text-[22px] font-semibold tabular-nums leading-tight">LKR {money(sum)}</div>
            <div className="text-xs text-muted">{rows ? `${shown.length.toLocaleString("en-LK")} invoices` : "Loading…"}</div>
          </div>
          <button className="btn btn-primary" type="button" onClick={download} disabled={!shown.length}>
            Download Excel
          </button>
        </div>
      </header>
      {error && <div className="msg msg-err">Could not load the invoices: {error}</div>}

      <div className="bar">
        <label className="field">
          Search the list
          <input className="control w-[280px]" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Invoice, vendor, user, document no." />
        </label>
      </div>

      <div className="scroll">
        <table className="tbl">
          <thead>
            <tr>
              {COLS.map((c) => (
                <Head key={c.key} c={c}>
                  {c.head}
                </Head>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows ? (
              <tr>
                <td colSpan={COLS.length} className="note">
                  Loading invoices…
                </td>
              </tr>
            ) : !shown.length ? (
              <tr>
                <td colSpan={COLS.length} className="note">
                  No invoices match.
                </td>
              </tr>
            ) : (
              <>
                {shown.map((r) => {
                  const claimed = partOf(r) === "claimed";
                  return (
                    <tr key={r.id}>
                      <td>{r.invoice_no}</td>
                      <td>{r.posting_date}</td>
                      <td>{r.user_id ?? <span className="text-muted">–</span>}</td>
                      <td className="wrapc">{r.vendor_name}</td>
                      <td>{r.external_doc_no}</td>
                      <td className="wrapc">{r.description}</td>
                      <td className="num">{money(Number(r.amount_lcy))}</td>
                      <td>
                        {r.original_invoice === "Yes" ? (
                          <span className="pill pill-good">Yes</span>
                        ) : r.original_invoice === "No" ? (
                          <span className="pill pill-bad">No</span>
                        ) : (
                          <span className="pill pill-grey">Not marked</span>
                        )}
                      </td>
                      <td>
                        <span className={"pill " + (claimed ? "pill-good" : "pill-warn")}>{claimed ? "Claimed" : "Not claimed"}</span>
                      </td>
                      <td>{r.claim_month ? mLabel(monthKey(r.claim_month)) : ""}</td>
                      <td>{r.doc_name ?? <span className="text-muted">None</span>}</td>
                    </tr>
                  );
                })}
                <tr className="total">
                  <td colSpan={6}>Total · {shown.length.toLocaleString("en-LK")} invoices</td>
                  <td className="num">{money(sum)}</td>
                  <td colSpan={4}></td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

