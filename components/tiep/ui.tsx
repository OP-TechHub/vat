"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { LineStatus, Req, TiepLine } from "@/lib/tiep/model";
import { useApp } from "@/components/AppShell";
import { TABS, type TabGroup } from "@/lib/permissions";

const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Whole number, "–" for zero / blank. */
export const n0 = (v: number | null | undefined) => (v ? nf0.format(Math.round(v)) : "–");
/** Two decimals, "–" for zero / blank. */
export const n2 = (v: number | null | undefined) => (v ? nf2.format(v) : "–");
export const mil = (v: number) => "LKR " + (v / 1e6).toFixed(1) + "M";
export const count = (v: number) => nf0.format(v);

const STATUS_CLASS: Partial<Record<LineStatus, string>> = {
  Open: "chip-open",
  "Partially cancelled": "chip-part",
  "Fully cancelled": "chip-full",
  "Over-cancelled": "chip-bad",
  "Over-planned": "chip-bad",
  "Partly planned": "chip-plan",
  "Fully planned": "chip-plan",
  "Details pending": "chip-pend",
};

export function StatusChip({ line }: { line: Pick<TiepLine, "status" | "overdue"> }) {
  return (
    <>
      <span className={"chip " + (STATUS_CLASS[line.status] ?? "")}>{line.status}</span>
      {line.overdue && <span className="chip chip-bad ml-1">Overdue</span>}
    </>
  );
}

export function PostingChip({ status }: { status: string }) {
  return status === "Planned" ? <span className="chip chip-plan">Planned</span> : <span className="chip chip-done">Completed</span>;
}

export function ReqChip({ req }: { req: Req }) {
  return <span className={"chip " + (req === "Confirm" ? "chip-plan" : "")}>{req}</span>;
}

export function Progress({ pct }: { pct: number | null }) {
  if (pct == null) return null;
  const p = Math.max(0, Math.min(1, pct)) * 100;
  return (
    <div className="pbar" title={p.toFixed(1) + "%"}>
      <i style={{ width: p.toFixed(1) + "%" }} />
    </div>
  );
}

export function Tiles({ items }: { items: { k: string; v: string; x?: string; tone?: "a" | "w" | "b" | "" }[] }) {
  return (
    <div className="tiles">
      {items.map((t) => (
        <div key={t.k} className={"tile " + (t.tone ?? "")}>
          <div className="k">{t.k}</div>
          <div className="v">{t.v}</div>
          {t.x && <div className="x">{t.x}</div>}
        </div>
      ))}
    </div>
  );
}

/** Sub-tabs inside a TIEP tab (TIEP Status, Settings). */
export function SubNav({ items }: { items: { href: string; label: string }[] }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-wrap gap-1.5" aria-label="Sub-views">
      {items.map((i) => {
        const on = pathname === i.href || pathname.startsWith(i.href + "/");
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={on ? "page" : undefined}
            className={
              "px-3 py-1 rounded-full text-[13px] font-medium border " +
              (on ? "bg-accent text-accent-ink border-accent" : "border-line text-ink hover:border-accent")
            }
          >
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Sub-tab strip of TIEP Status or Settings: the sub-tabs the user may view. */
export function GroupSubNav({ group }: { group: TabGroup["key"] }) {
  const { perm } = useApp();
  const items = TABS.filter((t) => t.group === group && perm(t.key).view).map((t) => ({ href: t.href, label: t.label }));
  return <SubNav items={items} />;
}

/** Index page of TIEP Status or Settings: opens the first sub-tab the user may view. */
export function GroupIndex({ group }: { group: TabGroup["key"] }) {
  const { perm, loading } = useApp();
  const router = useRouter();
  const first = TABS.find((t) => t.group === group && perm(t.key).view);
  useEffect(() => {
    if (first) router.replace(first.href);
  }, [first, router]);
  if (loading || first) return null;
  return <div className="panel note">You have no access to any part of this tab. Ask a company admin to give you access.</div>;
}

/** A modal dialog, open while mounted. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  mid,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** 860 px wide (the VAT period pop-up and return viewer). */
  mid?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={"modal" + (wide ? " wide" : mid ? " mid" : "")}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="flex justify-between items-center gap-3 px-4 py-3 border-b border-line">
        <h2 className="text-[15px] font-semibold m-0">{title}</h2>
        <button className="btn py-0" type="button" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <div className="px-4 py-4 flex flex-col gap-4 overflow-auto max-h-[calc(100vh-180px)]">{children}</div>
      <div className="flex justify-end gap-2 px-4 py-3 border-t border-line">
        {footer ?? (
          <button className="btn" type="button" onClick={onClose}>
            Close
          </button>
        )}
      </div>
    </dialog>
  );
}

export type SearchOption = { value: string; label: string; warn?: boolean };

/**
 * Drop-down with type-to-search: shows the chosen option; typing filters the list (every word must appear, any
 * order). Arrow keys + Enter pick, Esc closes. The list is position:fixed so scrolling table cells and modals
 * don't clip it.
 */
export function SearchSelect({
  value,
  options,
  onChange,
  placeholder = "Choose…",
  className = "",
  ariaLabel,
}: {
  value: string;
  options: SearchOption[];
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxH: number } | null>(null);
  const inRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const cur = options.find((o) => o.value === value);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? options.filter((o) => words.every((w) => o.label.toLowerCase().includes(w))) : options;

  function place() {
    const r = inRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const width = Math.max(r.width, 420);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    setPos(below >= 240 || below >= above ? { left, top: r.bottom + 2, width, maxH: Math.min(320, below) } : { left, bottom: window.innerHeight - r.top + 2, width, maxH: Math.min(320, above) });
  }
  function show() {
    place();
    setQ("");
    setHi(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  }
  function pick(o: SearchOption | undefined) {
    if (o && o.value !== value) onChange(o.value);
    setOpen(false);
    inRef.current?.blur();
  }

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (e.target !== inRef.current && !listRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const move = () => place();
    document.addEventListener("mousedown", away);
    window.addEventListener("resize", move);
    document.addEventListener("scroll", move, true);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("resize", move);
      document.removeEventListener("scroll", move, true);
    };
  }, [open]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi, open]);

  return (
    <>
      <input
        ref={inRef}
        className={"control " + className + (cur?.warn && !open ? " text-bad" : "")}
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        placeholder={open ? "Type to search…" : placeholder}
        title={cur?.label}
        value={open ? q : (cur?.label ?? "")}
        onFocus={show}
        onClick={() => !open && show()}
        onChange={(e) => {
          setQ(e.target.value);
          setHi(0);
          if (!open) show();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) show();
            else setHi((h) => Math.min(h + 1, shown.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open) pick(shown[hi]);
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === "Tab") setOpen(false);
        }}
      />
      {open && pos && (
        <ul
          ref={listRef}
          role="listbox"
          className="fixed z-50 m-0 p-0 list-none overflow-auto rounded-md border border-line bg-surface shadow-lg text-[12px]"
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH }}
        >
          {shown.length === 0 && <li className="px-2 py-1.5 text-muted">No match for “{q}”</li>}
          {shown.map((o, i) => (
            <li
              key={o.value}
              data-i={i}
              role="option"
              aria-selected={o.value === value}
              className={"px-2 py-1.5 cursor-pointer" + (i === hi ? " bg-accent-soft" : "") + (o.value === value ? " font-semibold" : "") + (o.warn ? " text-bad" : "")}
              onMouseEnter={() => setHi(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Label / value pairs. */
export function KeyValues({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="grid gap-x-5 gap-y-2.5 text-[13px] [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
      {items.map(([k, v]) => (
        <div key={k}>
          <span className="block text-[11.5px] text-muted">{k}</span>
          <b className="font-medium tabular-nums break-words">{v}</b>
        </div>
      ))}
    </div>
  );
}
