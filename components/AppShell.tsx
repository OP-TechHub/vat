"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import Logo from "./Logo";
import { usePathname } from "next/navigation";
import type { Db } from "@/lib/supabase/schema";
import { createClient } from "@/lib/supabase/client";
import {
  loadAccess,
  loadCustomsEntries,
  loadExportSales,
  loadInvoices,
  loadModules,
  loadReturns,
  loadScheduleLines,
} from "@/lib/data";
import {
  MODULES,
  NO_ACCESS,
  moduleDef,
  moduleOfPath,
  navTabs,
  permMap,
  canOpenLink,
  linkTabOfPath,
  tabOfPath,
  tabsOf,
  visibleModules,
  type ModuleKey,
  type Perm,
  type TabKey,
  type TabPermRow,
} from "@/lib/permissions";
import { runHousekeeping } from "@/lib/changeLog";
import { BUCKET } from "@/lib/documents";
import { ALL_YEARS, FIRST_TAX_YEAR, monthKey, monthsFor, taxYearOf, yearLabel } from "@/lib/format";
import { customsEntryMonth } from "@/lib/matchDocuments";
import { cm, pm } from "@/lib/reports";
import { tiepAllWorkbook, vatAllWorkbook } from "@/lib/exportAll";
import { downloadWorkbook } from "@/lib/download";
import type { Company, CustomsEntry, ExportSale, Invoice, Role, ScheduleLine, VatReturn } from "@/lib/types";

export interface YearData {
  /** Invoices posted in the year, plus ones from other years claimed in this year. */
  invoices: Invoice[];
  schedule: ScheduleLine[];
  returns: VatReturn[];
  /** Export reconciliation rows for sales-report months in the year. */
  exports: ExportSale[];
  /** Import customs entries (CusDec lines) of the company, all years: the Import Register. */
  importEntries: CustomsEntry[];
}

export interface AppState {
  supabase: Db;
  user: { id: string; email: string };
  companies: Company[];
  company: Company | null;
  setCompany: (id: string) => void;
  year: number;
  setYear: (y: number) => void;
  /** Month keys of the selected tax year, April to March. */
  months: string[];
  role: Role | null;
  isAdmin: boolean;
  /** What the user may do on a tab of the selected company. */
  perm: (tab: TabKey) => Perm;
  /** Modules switched on for the selected company. */
  enabledModules: ModuleKey[];
  /** Modules the user can open: switched on, with at least one tab they may view. */
  modules: ModuleKey[];
  /** Module of the current page, if any (null on the home page, Members and Log). */
  module: ModuleKey | null;
  data: YearData;
  /** Only the invoices posted within the selected tax year. */
  yearInvoices: Invoice[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  patchInvoice: (inv: Invoice) => void;
  patchScheduleLine: (line: ScheduleLine) => void;
  patchExportSale: (row: ExportSale) => void;
  patchReturn: (r: VatReturn) => void;
  flash: (text: string | null, err?: boolean) => void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppShell");
  return v;
}

const EMPTY: YearData = { invoices: [], schedule: [], returns: [], exports: [], importEntries: [] };
const LS_COMPANY = "vat.company";
// A new key, so that everyone starts on "All" once; the choice is then remembered as before.
const LS_YEAR = "vat.year.v2";

const currentTaxYear = () => taxYearOf(new Date().toISOString().slice(0, 10));

/** PostgREST's error when a table, view or column from an unapplied migration is queried. */
const isMissingTable = (e: unknown) =>
  e instanceof Error && /schema cache|does not exist|relation .* not found/i.test(e.message);

/** Tabs only admins see. */
const ADMIN_TABS = [
  { href: "/members", label: "Members" },
  { href: "/log", label: "Log" },
];

export default function AppShell({
  user,
  companies,
  loadError,
  children,
}: {
  user: { id: string; email: string };
  companies: Company[];
  loadError: string | null;
  children: ReactNode;
}) {
  const supabase = useMemo(() => createClient(), []);
  const pathname = usePathname();
  const currentModule = moduleOfPath(pathname);
  // The VAT year data is only needed inside the VAT module; other modules load their own.
  const inVat = currentModule === "vat";
  // Registers shows the Import Register (the import customs entries) and works by tax year too.
  const inRegisters = currentModule === "registers";
  const byYear = inVat || inRegisters;

  const [ready, setReady] = useState(false);
  const [companyId, setCompanyId] = useState<string>(companies[0]?.id ?? "");
  const [year, setYearState] = useState<number>(ALL_YEARS);
  const [role, setRole] = useState<Role | null>(null);
  const [permRows, setPermRows] = useState<TabPermRow[]>([]);
  const [enabledModules, setEnabledModules] = useState<ModuleKey[]>([]);
  const [data, setData] = useState<YearData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(loadError);
  const [flashMsg, setFlashMsg] = useState<{ text: string; err: boolean } | null>(null);
  const reqId = useRef(0);

  // Restore the last company and tax year from this browser.
  useEffect(() => {
    try {
      const c = localStorage.getItem(LS_COMPANY);
      if (c && companies.some((x) => x.id === c)) setCompanyId(c);
      const stored = localStorage.getItem(LS_YEAR);
      const y = Number(stored);
      if (stored != null && (y === ALL_YEARS || (y >= 2000 && y <= 2100))) setYearState(y);
    } catch {
      /* storage unavailable */
    }
    setReady(true);
  }, [companies]);

  const setCompany = useCallback((id: string) => {
    setCompanyId(id);
    try {
      localStorage.setItem(LS_COMPANY, id);
    } catch {
      /* ignore */
    }
  }, []);
  const setYear = useCallback((y: number) => {
    setYearState(y);
    try {
      localStorage.setItem(LS_YEAR, String(y));
    } catch {
      /* ignore */
    }
  }, []);

  const reload = useCallback(async () => {
    if (!companyId) {
      setData(EMPTY);
      setRole(null);
      setPermRows([]);
      setEnabledModules([]);
      setLoading(false);
      return;
    }
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      // Tables added by later migrations must not take the whole app down when a project has not
      // run them yet: load them separately and fall back to an empty list with a notice.
      const missing: string[] = [];
      const optional = <T,>(p: Promise<T[]>, name: string) =>
        p.catch((e: unknown) => {
          if (isMissingTable(e)) {
            missing.push(name);
            return [] as T[];
          }
          throw e;
        });
      // Tables the user has no access to come back empty (row level security), which is what the
      // Summary and VAT reconciliation should then show for them.
      const vatData = inVat
        ? Promise.all([
            loadInvoices(supabase, companyId, year),
            loadScheduleLines(supabase, companyId, year),
            loadReturns(supabase, companyId, year),
            optional(loadExportSales(supabase, companyId, year), "0004_export_sales.sql"),
          ])
        : null;
      const importsData = byYear
        ? optional(loadCustomsEntries(supabase, "import", companyId), "0008_customs_entries.sql")
        : null;
      const [vat, importEntries, mods, access] = await Promise.all([
        vatData,
        importsData,
        // Before 0023 there were no modules: the app was VAT only.
        loadModules(supabase, companyId).catch((e: unknown) => {
          if (isMissingTable(e)) {
            missing.push("0023_modules.sql");
            return ["vat"] as ModuleKey[];
          }
          throw e;
        }),
        loadAccess(supabase, companyId, user.id).catch((e: unknown) => {
          if (isMissingTable(e)) {
            missing.push("0014_tab_permissions.sql");
            return { role: null, perms: [] };
          }
          throw e;
        }),
      ]);
      if (id !== reqId.current) return;
      if (vat || importEntries) {
        setData((d) => {
          const next = { ...d };
          if (vat) [next.invoices, next.schedule, next.returns, next.exports] = vat;
          if (importEntries) next.importEntries = importEntries;
          return next;
        });
      }
      setEnabledModules(mods);
      setRole(access.role);
      setPermRows(access.perms);
      if (missing.length)
        setError(
          `This Supabase project is missing newer database objects. Run ${missing.join(", ")} from supabase/migrations in the SQL Editor (see README step 2). Until then the affected tab shows no data.`,
        );
    } catch (e) {
      if (id !== reqId.current) return;
      setError(e instanceof Error ? e.message : "Could not load records.");
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [supabase, companyId, year, user.id, inVat, byYear]);

  useEffect(() => {
    if (ready) void reload();
  }, [ready, reload]);

  // Clear any flash message when switching tabs.
  useEffect(() => {
    setFlashMsg(null);
  }, [pathname]);

  const patchInvoice = useCallback((inv: Invoice) => {
    // Replaces the invoice, or adds it (an invoice of another year now claimed in this one).
    setData((d) => ({
      ...d,
      invoices: d.invoices.some((x) => x.id === inv.id) ? d.invoices.map((x) => (x.id === inv.id ? inv : x)) : [...d.invoices, inv],
    }));
  }, []);
  const patchScheduleLine = useCallback((line: ScheduleLine) => {
    setData((d) => ({ ...d, schedule: d.schedule.map((x) => (x.id === line.id ? line : x)) }));
  }, []);
  const patchExportSale = useCallback((row: ExportSale) => {
    setData((d) => ({ ...d, exports: d.exports.map((x) => (x.id === row.id ? row : x)) }));
  }, []);
  const patchReturn = useCallback((r: VatReturn) => {
    setData((d) => {
      const others = d.returns.filter((x) => x.return_month !== r.return_month);
      return { ...d, returns: [...others, r].sort((a, b) => a.return_month.localeCompare(b.return_month)) };
    });
  }, []);
  const flash = useCallback((text: string | null, err = false) => {
    setFlashMsg(text ? { text, err } : null);
  }, []);

  const company = companies.find((c) => c.id === companyId) ?? null;
  const isAdmin = role === "admin";
  const perms = useMemo(() => permMap(isAdmin, permRows), [isAdmin, permRows]);
  const perm = useCallback((tab: TabKey) => perms[tab] ?? NO_ACCESS, [perms]);
  const modules = useMemo(() => visibleModules(enabledModules, perms), [enabledModules, perms]);
  const firstTabOf = (m: ModuleKey) => tabsOf(m).find((t) => perms[t.key].view);
  const moduleTabs = currentModule ? navTabs(currentModule, perms) : [];
  const currentTab = tabOfPath(pathname);
  const moduleOff = !loading && !!company && currentModule != null && !enabledModules.includes(currentModule);
  const currentLink = linkTabOfPath(pathname);
  const blocked =
    !loading && !!company && !moduleOff &&
    ((currentTab != null && !perms[currentTab].view) || (currentTab == null && currentLink != null && !canOpenLink(currentLink, perms)));

  // Once per company and session, an admin's browser deletes archived documents whose 30 days are up
  // and log entries older than 5 years. Failures are ignored; the next admin visit tries again.
  const housekept = useRef(new Set<string>());
  useEffect(() => {
    if (!isAdmin || !companyId || housekept.current.has(companyId)) return;
    housekept.current.add(companyId);
    runHousekeeping(supabase, companyId, BUCKET).catch(() => {});
  }, [isAdmin, companyId, supabase]);
  // A tax year’s months; for All, every tax year from the earliest to the latest month of the data held.
  const months = useMemo(
    () =>
      year === ALL_YEARS
        ? monthsFor(year, [
            ...data.invoices.map(pm),
            ...data.invoices.map(cm),
            ...data.schedule.map((s) => monthKey(s.return_month)),
            ...data.returns.map((s) => monthKey(s.return_month)),
            ...data.exports.map((e) => monthKey(e.sales_month)),
            ...data.importEntries.map((e) => customsEntryMonth(e)),
          ])
        : monthsFor(year),
    [year, data],
  );
  const yearInvoices = useMemo(() => data.invoices.filter((r) => months.includes(pm(r))), [data.invoices, months]);

  // Tax years from 2019/20 (the filing register starts Jan 2020) to next year.
  const years = useMemo(() => {
    const cur = currentTaxYear();
    const ys: number[] = [];
    const sel = year === ALL_YEARS ? cur : year;
    for (let y = Math.min(FIRST_TAX_YEAR, sel); y <= Math.max(cur + 1, sel); y++) ys.push(y);
    return ys;
  }, [year]);

  // "Download VAT data" / "Download TIEP data": every tab of the module in one workbook, loaded afresh.
  const [downloading, setDownloading] = useState<ModuleKey | null>(null);
  async function downloadAll(m: "vat" | "tiep") {
    if (!company || downloading) return;
    setDownloading(m);
    setFlashMsg(null);
    try {
      const { wb, filename } =
        m === "vat"
          ? await vatAllWorkbook(supabase, company.id, company.name, year, (t) => perm(t).view)
          : await tiepAllWorkbook(supabase, company.id, company.name, perm);
      downloadWorkbook(wb, filename);
    } catch (e) {
      setFlashMsg({ text: `Could not prepare the ${m.toUpperCase()} workbook: ${e instanceof Error ? e.message : String(e)}`, err: true });
    } finally {
      setDownloading(null);
    }
  }

  const state: AppState = {
    supabase,
    user,
    companies,
    company,
    setCompany,
    year,
    setYear,
    months,
    role,
    isAdmin,
    perm,
    enabledModules,
    modules,
    module: currentModule,
    data,
    yearInvoices,
    loading,
    error,
    reload,
    patchInvoice,
    patchScheduleLine,
    patchExportSale,
    patchReturn,
    flash,
  };

  const adminLinks = isAdmin ? ADMIN_TABS : [];
  const here = (href: string) => pathname === href || pathname.startsWith(href + "/");
  const title = currentModule ? moduleDef(currentModule).title : (company?.name ?? "Registers, VAT and TIEP");

  return (
    <Ctx.Provider value={state}>
      <div className="max-w-[1280px] mx-auto px-4 pt-5 pb-12 flex flex-col gap-4">
        <header className="flex flex-wrap gap-3 items-end justify-between">
          <div>
            <h1 className="text-[22px] font-semibold m-0">
              <Link href="/" className="no-underline text-inherit inline-flex items-center gap-2.5" title="Home">
                <Logo size={34} className="shrink-0" />
                {title}
              </Link>
            </h1>
            <div className="note">
              {loading
                ? "Loading records…"
                : !company
                  ? "You are not a member of any company yet."
                  : inVat
                    ? `${yearInvoices.length} ledger invoices held for ${year === ALL_YEARS ? "all years" : yearLabel(year)}` + (role ? ` · ${role}` : "")
                    : company.name + (role ? ` · ${role}` : "")}
            </div>
          </div>
          <div className="bar">
            <label className="field">
              Company
              <select
                className="control"
                value={companyId}
                onChange={(e) => setCompany(e.target.value)}
                disabled={!companies.length}
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {!companies.length && <option value="">No companies</option>}
              </select>
            </label>
            {byYear && (
              <label className="field">
                Tax year
                <select className="control" value={year} onChange={(e) => setYear(+e.target.value)}>
                  <option value={ALL_YEARS}>All</option>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {yearLabel(y)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {modules.includes("vat") && (
              <button
                className="btn"
                type="button"
                onClick={() => void downloadAll("vat")}
                disabled={loading || !company || downloading != null}
                title={`Every VAT tab in one Excel workbook: the ${yearLabel(year)} tabs, plus Return filing, IRD status and Schedule submissions for all periods`}
              >
                {downloading === "vat" ? "Preparing…" : `Download VAT data ${yearLabel(year)}`}
              </button>
            )}
            {modules.includes("tiep") && (
              <button
                className="btn"
                type="button"
                onClick={() => void downloadAll("tiep")}
                disabled={loading || !company || downloading != null}
                title="Every TIEP tab in one Excel workbook"
              >
                {downloading === "tiep" ? "Preparing…" : "Download TIEP data"}
              </button>
            )}
            <form action="/auth/signout" method="post" className="flex flex-col gap-1 items-end">
              <span className="text-xs text-muted truncate max-w-[200px]" title={user.email}>
                {user.email}
              </span>
              <button className="btn" type="submit">
                Sign out
              </button>
            </form>
          </div>
        </header>

        {/* Top level: the modules, then the admin pages. */}
        <nav className="flex flex-wrap gap-1 border-b border-line" aria-label="Modules">
          {MODULES.filter((m) => modules.includes(m.key)).map((m) => (
            <Link
              key={m.key}
              href={firstTabOf(m.key)?.href ?? m.base}
              className="tab module-tab"
              aria-current={currentModule === m.key ? "page" : undefined}
            >
              {m.label}
            </Link>
          ))}
          {adminLinks.length > 0 && <span className="flex-1" />}
          {adminLinks.map((t) => (
            <Link key={t.href} href={t.href} className="tab" aria-current={here(t.href) ? "page" : undefined}>
              {t.label}
            </Link>
          ))}
        </nav>

        {/* Second level: the tabs of the open module. */}
        {currentModule && moduleTabs.length > 0 && !moduleOff && (
          <nav className="flex flex-wrap gap-1 border-b border-line -mt-2" aria-label={`${moduleDef(currentModule).label} tabs`}>
            {moduleTabs.map((t) => (
              <Link key={t.key} href={t.href} className="tab" aria-current={here(t.base) ? "page" : undefined}>
                {t.label}
              </Link>
            ))}
          </nav>
        )}

        {error && <div className="msg msg-err">{error}</div>}
        {flashMsg && (
          <div className={"msg" + (flashMsg.err ? " msg-err" : "")} role="status">
            {flashMsg.text}
          </div>
        )}

        <main className="flex flex-col gap-4">
          {moduleOff ? (
            <div className="panel note">
              {moduleDef(currentModule!).title} is not switched on for {company?.name}.
              {isAdmin ? " Switch it on in Members › Modules." : " Ask a company admin to switch it on."}{" "}
              <Link href="/" className="underline">
                Back to home
              </Link>
              .
            </div>
          ) : blocked ? (
            <div className="panel note">
              You do not have access to this tab for {company?.name}.
              {moduleTabs.length ? (
                <>
                  {" "}
                  Go to{" "}
                  <Link href={moduleTabs[0].href} className="underline">
                    {moduleTabs[0].label}
                  </Link>
                  .
                </>
              ) : (
                " Ask a company admin to give you access."
              )}
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </Ctx.Provider>
  );
}
