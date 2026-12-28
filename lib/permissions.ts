/**
 * Modules and per-tab permissions (migrations 0014 and 0023).
 *
 * The app has three modules, chosen at the top level: Registers, VAT and TIEP. A company uses a module
 * only when an admin has switched it on (company_modules). Within a module, admins may do everything;
 * a member's access is set tab by tab: no access (tab hidden, data unreadable) or view, plus any of
 * upload, edit and delete. The database enforces all of it through RLS and the upload_* functions; the
 * UI only mirrors it.
 */

export type ModuleKey = "registers" | "vat" | "tiep";

export type TabKey =
  // VAT
  | "summary"
  | "invoices"
  | "schedule"
  | "exports"
  | "imports"
  | "returns"
  | "filing"
  | "ird_status"
  | "submissions"
  | "cusdecs"
  // Registers
  | "reg_imports"
  | "reg_exports"
  | "reg_local"
  | "reg_local_purchases"
  // TIEP
  | "tiep_summary"
  | "tiep_register"
  | "tiep_exports"
  | "tiep_local"
  | "tiep_ledger"
  // TIEP Status sub-tabs (migration 0027)
  | "tiep_status_entries"
  | "tiep_status_cancels"
  | "tiep_status_post"
  | "tiep_status_local"
  | "tiep_status_logbook"
  // TIEP Settings sub-tabs (migration 0027)
  | "tiep_settings_standards"
  | "tiep_settings_items"
  | "tiep_settings_tiep_items"
  | "tiep_settings_confirm"
  | "tiep_settings_mapmud"
  | "tiep_settings_general"
  | "tiep_settings_documents"
  // migration 0031
  | "tiep_settings_feedmap";

export type Action = "upload" | "edit" | "delete";

export interface Perm {
  view: boolean;
  upload: boolean;
  edit: boolean;
  delete: boolean;
}

/** Row of company_member_permissions as the app reads and writes it. A row grants view. */
export interface TabPermRow {
  tab: TabKey;
  can_upload: boolean;
  can_edit: boolean;
  can_delete: boolean;
}

export interface ModuleDef {
  key: ModuleKey;
  label: string;
  /** Longer name, for the header and the home page. */
  title: string;
  /** Path prefix of the module's pages. */
  base: string;
  description: string;
}

/** Modules in the order the top level shows them. */
export const MODULES: ModuleDef[] = [
  {
    key: "registers",
    label: "Registers",
    title: "Registers",
    base: "/registers",
    description: "Upload the Import, Export and Local Sales registers once. VAT and TIEP both read them from here.",
  },
  {
    key: "vat",
    label: "VAT",
    title: "VAT Input Claims Register",
    base: "/vat",
    description: "Invoice listing, IRD schedules, export and VAT reconciliation, return filing and IRD status.",
  },
  {
    key: "tiep",
    label: "TIEP",
    title: "TIEP Import Register",
    base: "/tiep",
    description: "Duty-suspended imports under TIEP and their cancellation against exports and local sales.",
  },
];

/** A tab of the module bar that opens a strip of sub-tabs, each with its own permission. */
export interface TabGroup {
  key: "tiep_status" | "tiep_settings";
  label: string;
  /** Path prefix of its sub-tabs. */
  base: string;
}

export const TAB_GROUPS: TabGroup[] = [
  { key: "tiep_status", label: "TIEP Status", base: "/tiep/status" },
  { key: "tiep_settings", label: "Settings", base: "/tiep/settings" },
];

export interface TabDef {
  key: TabKey;
  module: ModuleKey;
  href: string;
  label: string;
  actions: Action[];
  /** Set on a sub-tab: the module-bar tab it sits under. */
  group?: TabGroup["key"];
}

/**
 * Tabs, grouped by module, in the order the app shows them. The actions each tab offers must agree with
 * tab_allows() in migration 0023.
 */
export const TABS: TabDef[] = [
  { key: "reg_imports", module: "registers", href: "/registers/imports", label: "Import Register", actions: ["upload", "edit", "delete"] },
  { key: "reg_exports", module: "registers", href: "/registers/exports", label: "Export Register", actions: ["upload", "edit", "delete"] },
  { key: "reg_local", module: "registers", href: "/registers/local-sales", label: "Local Sales Register", actions: ["upload", "edit", "delete"] },
  { key: "reg_local_purchases", module: "registers", href: "/registers/local-purchases", label: "Local Purchase Register", actions: ["upload", "edit", "delete"] },

  { key: "summary", module: "vat", href: "/vat/summary", label: "Summary", actions: [] },
  { key: "invoices", module: "vat", href: "/vat/invoices", label: "Invoice listing", actions: ["upload", "edit", "delete"] },
  { key: "schedule", module: "vat", href: "/vat/schedule", label: "IRD input schedule", actions: ["upload", "edit", "delete"] },
  { key: "exports", module: "vat", href: "/vat/exports", label: "Export reconciliation", actions: ["upload", "edit", "delete"] },
  { key: "imports", module: "vat", href: "/vat/imports", label: "Import Register", actions: ["upload", "edit", "delete"] },
  { key: "returns", module: "vat", href: "/vat/returns", label: "VAT reconciliation", actions: ["upload", "edit", "delete"] },
  { key: "filing", module: "vat", href: "/vat/filing", label: "Return filing", actions: ["upload", "delete"] },
  { key: "ird_status", module: "vat", href: "/vat/ird-status", label: "IRD status", actions: ["upload", "edit", "delete"] },
  { key: "submissions", module: "vat", href: "/vat/submissions", label: "Schedule submissions", actions: ["upload", "edit", "delete"] },
  { key: "cusdecs", module: "vat", href: "/vat/cusdecs", label: "CusDecs", actions: ["upload", "edit", "delete"] },

  { key: "tiep_summary", module: "tiep", href: "/tiep/summary", label: "Summary", actions: [] },
  { key: "tiep_status_entries", module: "tiep", group: "tiep_status", href: "/tiep/status/entries", label: "By customs entry", actions: [] },
  { key: "tiep_status_cancels", module: "tiep", group: "tiep_status", href: "/tiep/status/cancels", label: "By cancellation entry", actions: [] },
  { key: "tiep_status_post", module: "tiep", group: "tiep_status", href: "/tiep/status/post", label: "Post cancellation", actions: ["edit"] },
  { key: "tiep_status_local", module: "tiep", group: "tiep_status", href: "/tiep/status/local", label: "Local sales batches", actions: ["edit", "delete"] },
  { key: "tiep_status_logbook", module: "tiep", group: "tiep_status", href: "/tiep/status/logbook", label: "Logbook check", actions: [] },
  { key: "tiep_register", module: "tiep", href: "/tiep/register", label: "Import Register", actions: ["upload", "edit", "delete"] },
  { key: "tiep_exports", module: "tiep", href: "/tiep/exports", label: "Exports Register", actions: ["upload", "edit", "delete"] },
  { key: "tiep_local", module: "tiep", href: "/tiep/local", label: "Local Sales Register", actions: ["upload", "edit", "delete"] },
  { key: "tiep_ledger", module: "tiep", href: "/tiep/ledger", label: "Cancellation Ledger", actions: ["edit", "delete"] },
  { key: "tiep_settings_standards", module: "tiep", group: "tiep_settings", href: "/tiep/settings/standards", label: "Conversion standards", actions: ["edit", "delete"] },
  { key: "tiep_settings_feedmap", module: "tiep", group: "tiep_settings", href: "/tiep/settings/feed-mapping", label: "Fish feed item mapping", actions: ["edit"] },
  { key: "tiep_settings_items", module: "tiep", group: "tiep_settings", href: "/tiep/settings/items", label: "System items & mapping", actions: ["edit", "delete"] },
  { key: "tiep_settings_tiep_items", module: "tiep", group: "tiep_settings", href: "/tiep/settings/tiep-items", label: "TIEP items", actions: ["edit", "delete"] },
  { key: "tiep_settings_confirm", module: "tiep", group: "tiep_settings", href: "/tiep/settings/confirm-mapping", label: "Confirm export mapping", actions: ["edit"] },
  { key: "tiep_settings_mapmud", module: "tiep", group: "tiep_settings", href: "/tiep/settings/mapping-vs-mud", label: "Item mapping vs MUD", actions: ["edit", "delete"] },
  { key: "tiep_settings_general", module: "tiep", group: "tiep_settings", href: "/tiep/settings/general", label: "General", actions: ["edit"] },
  { key: "tiep_settings_documents", module: "tiep", group: "tiep_settings", href: "/tiep/settings/documents", label: "Documents", actions: ["upload", "edit", "delete"] },
];

/**
 * Pages shown as a tab of their own that hold no data of their own: each is opened with the view permission of
 * another tab, so it has no row in the Members grid, no permission rows and no change log tab. With several tabs
 * in `viewAs` the page opens when any one of them may be viewed, and shows only what belongs to those tabs.
 */
export interface LinkTab {
  key: string;
  module: ModuleKey;
  href: string;
  label: string;
  viewAs: TabKey | readonly TabKey[];
  /** Shown first in the module bar instead of last. */
  first?: boolean;
}
export const LINK_TABS: LinkTab[] = [
  { key: "dashboard", module: "vat", href: "/vat/dashboard", label: "Dashboard", viewAs: "invoices", first: true },
  { key: "ird_report", module: "vat", href: "/vat/ird-report", label: "IRD status report", viewAs: "ird_status" },
  {
    key: "data_uploads",
    module: "vat",
    href: "/vat/data",
    label: "Data & uploads",
    viewAs: ["invoices", "schedule", "returns", "submissions", "cusdecs", "exports", "imports", "reg_exports", "reg_imports"],
  },
];

const linkViewKeys = (l: LinkTab): readonly TabKey[] => (typeof l.viewAs === "string" ? [l.viewAs] : l.viewAs);
/** A link tab opens when the user may view any of its tabs. */
export const canOpenLink = (l: LinkTab, perms: PermMap): boolean => linkViewKeys(l).some((k) => perms[k].view);
/** The link tab a path belongs to, if any. */
export const linkTabOfPath = (pathname: string): LinkTab | null =>
  LINK_TABS.find((x) => pathname === x.href || pathname.startsWith(x.href + "/")) ?? null;

export const ACTION_LABEL: Record<Action, string> = { upload: "Upload", edit: "Edit", delete: "Delete" };

export const NO_ACCESS: Perm = { view: false, upload: false, edit: false, delete: false };
export const FULL_ACCESS: Perm = { view: true, upload: true, edit: true, delete: true };

export type PermMap = Record<TabKey, Perm>;

export const moduleDef = (m: ModuleKey): ModuleDef => MODULES.find((x) => x.key === m)!;
export const tabsOf = (m: ModuleKey): TabDef[] => TABS.filter((t) => t.module === m);
export const groupDef = (g: TabGroup["key"]): TabGroup => TAB_GROUPS.find((x) => x.key === g)!;

/** Full name of a tab: "TIEP Status › Post cancellation" for a sub-tab. */
export const tabTitle = (t: TabDef): string => (t.group ? `${groupDef(t.group).label} › ${t.label}` : t.label);

/** An entry of the module bar: a tab, or a group of sub-tabs opening at the first one the user may view. */
export interface NavTab {
  key: string;
  href: string;
  label: string;
  /** Path prefix that marks the entry as current. */
  base: string;
}

/** The module bar of a module for a user: tabs they may view; a group shows when they may view one of its sub-tabs. */
export function navTabs(m: ModuleKey, perms: PermMap): NavTab[] {
  const out: NavTab[] = [];
  for (const t of tabsOf(m)) {
    if (!perms[t.key].view) continue;
    if (!t.group) {
      out.push({ key: t.key, href: t.href, label: t.label, base: t.href });
      continue;
    }
    if (out.some((x) => x.key === t.group)) continue;
    const g = groupDef(t.group);
    out.push({ key: g.key, href: t.href, label: g.label, base: g.base });
  }
  const links = LINK_TABS.filter((l) => l.module === m && canOpenLink(l, perms)).map((l) => ({
    tab: { key: l.key, href: l.href, label: l.label, base: l.href },
    first: !!l.first,
  }));
  return [...links.filter((l) => l.first).map((l) => l.tab), ...out, ...links.filter((l) => !l.first).map((l) => l.tab)];
}

/** Sub-tabs of a group the user may view, in order. */
export const groupTabs = (g: TabGroup["key"], perms: PermMap): TabDef[] =>
  TABS.filter((t) => t.group === g && perms[t.key].view);

/** Access per tab from the member's role and permission rows. */
export function permMap(isAdmin: boolean, rows: TabPermRow[]): PermMap {
  const out = {} as PermMap;
  for (const t of TABS) {
    if (isAdmin) {
      out[t.key] = FULL_ACCESS;
      continue;
    }
    const r = rows.find((x) => x.tab === t.key);
    out[t.key] = r
      ? {
          view: true,
          upload: r.can_upload && t.actions.includes("upload"),
          edit: r.can_edit && t.actions.includes("edit"),
          delete: r.can_delete && t.actions.includes("delete"),
        }
      : NO_ACCESS;
  }
  return out;
}

/**
 * The tab a path belongs to, if any (home, Members and unknown paths have none). A link tab's path gives its tab
 * when it has one; one with several tabs gives none (see `canOpenLink`).
 */
export function tabOfPath(pathname: string): TabKey | null {
  const t = TABS.find((x) => pathname === x.href || pathname.startsWith(x.href + "/"));
  if (t) return t.key;
  const l = linkTabOfPath(pathname);
  return l && typeof l.viewAs === "string" ? l.viewAs : null;
}

/** The module a path belongs to, if any. */
export function moduleOfPath(pathname: string): ModuleKey | null {
  const m = MODULES.find((x) => pathname === x.base || pathname.startsWith(x.base + "/"));
  return m?.key ?? null;
}

/** Modules the user can open: switched on for the company, with at least one tab they may view. */
export function visibleModules(enabled: ModuleKey[], perms: PermMap): ModuleKey[] {
  return MODULES.filter((m) => enabled.includes(m.key) && tabsOf(m.key).some((t) => perms[t.key].view)).map(
    (m) => m.key,
  );
}

/**
 * Access to customs entries of a direction (migration 0024): the VAT tab of the direction or its Registers
 * tab, whichever allows more.
 */
export function customsPerm(perm: (tab: TabKey) => Perm, direction: "export" | "import"): Perm {
  const a = perm(direction === "export" ? "exports" : "imports");
  const b = perm(direction === "export" ? "reg_exports" : "reg_imports");
  return { view: a.view || b.view, upload: a.upload || b.upload, edit: a.edit || b.edit, delete: a.delete || b.delete };
}

/** Permission rows for a preset: view on every tab, or everything on every tab. */
export function presetRows(preset: "viewer" | "editor"): TabPermRow[] {
  return TABS.map((t) => ({
    tab: t.key,
    can_upload: preset === "editor" && t.actions.includes("upload"),
    can_edit: preset === "editor" && t.actions.includes("edit"),
    can_delete: preset === "editor" && t.actions.includes("delete"),
  }));
}
