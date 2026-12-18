"use client";

import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useApp } from "./AppShell";
import { Modal } from "./tiep/ui";
import { fmt, mLabel, periodCode } from "@/lib/format";
import { DOC_ACCEPT, uploadDocument } from "@/lib/documents";
import { downloadWorkbook } from "@/lib/download";
import {
  ITEM_LABEL,
  PERIOD_DOC_ACCEPT,
  figuresFileName,
  figuresWorkbook,
  fileProblem,
  loadReturn,
  openFile,
  openReturnDoc,
  removePeriodDocument,
  saveTicks,
  uploadPeriodDocument,
  type ItemKey,
  type PeriodDocKind,
  type PeriodDocument,
} from "@/lib/periodDocs";
import { cusdecsAvailability, schedulesSubmitted, type ScheduleSubmission } from "@/lib/submissions";
import type { ReturnDocument, VatReturn } from "@/lib/types";

const GOOD = /^(submitted|available|received|full)$/i;
const BAD = /^(not submitted|not available|not received|no cusdecs)$/i;
const WARN = /^partial$/i;
const GREY = /^(not applicable|no sch 6 exports)$/i;

/** A schedule status as a pill: green done, red missing, amber partial, grey not applicable. */
export function StatusPill({ v }: { v: string | null | undefined }) {
  if (!v) return <span className="text-muted">—</span>;
  const cls = GOOD.test(v) ? "pill-good" : BAD.test(v) ? "pill-bad" : WARN.test(v) ? "pill-warn" : GREY.test(v) ? "pill-grey" : "";
  return cls ? <span className={"pill " + cls}>{v}</span> : <span className="text-muted">{v}</span>;
}

/** "18 Dec 2026" from an ISO time. */
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const LINK = "text-accent underline bg-transparent border-0 p-0 cursor-pointer text-[13px] disabled:opacity-50";

/**
 * The pop-up of one taxable period, opened from the IRD status tab: its schedule submissions item by item (tick
 * box and files per item) and every document held for it.
 */
export default function PeriodDialog({
  month,
  submission,
  done,
  docs,
  returnDocs,
  onChanged,
  onClose,
}: {
  /** "YYYY-MM". */
  month: string;
  submission: ScheduleSubmission | null;
  done: Record<string, boolean>;
  /** Period documents of this month, oldest first. */
  docs: PeriodDocument[];
  /** Return and acknowledgement held on Return filing for this month. */
  returnDocs: ReturnDocument[];
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const { supabase, company, user, perm, flash } = useApp();
  const router = useRouter();
  const p = perm("ird_status");
  const canAttachReturn = perm("filing").upload || perm("returns").upload;
  const code = periodCode(month);
  const label = mLabel(month);
  const [view, setView] = useState<"subs" | "docs">("subs");
  const [ticks, setTicks] = useState<Record<string, boolean>>(done);
  const [ret, setRet] = useState<VatReturn | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<{ kind: PeriodDocKind; item: ItemKey | null } | "return" | null>(null);

  useEffect(() => setTicks(done), [done]);
  useEffect(() => {
    if (company) void loadReturn(supabase, company.id, month).then(setRet, () => setRet(null));
  }, [supabase, company, month]);

  const returnFile = returnDocs.find((d) => d.kind === "return") ?? null;
  const ackFile = returnDocs.find((d) => d.kind === "acknowledgement") ?? null;
  const filed = [returnFile, ackFile].filter((d): d is ReturnDocument => !!d);
  const count = docs.length + filed.length;
  const fail = (what: string, e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    const hint = /mime type|exceeded the maximum allowed size/i.test(msg)
      ? ". Run supabase/migrations/0040_bucket_file_types.sql in the Supabase SQL Editor to allow Excel, Word, CSV and text files up to 32 MB."
      : "";
    flash(`Could not ${what}: ${msg}${hint}`, true);
  };

  async function tick(item: ItemKey, on: boolean) {
    if (!company) return;
    const next = { ...ticks, [item]: on };
    setTicks(next);
    try {
      await saveTicks(supabase, company.id, user.id, month, next);
      await onChanged();
    } catch (e) {
      setTicks(ticks);
      fail("save the tick", e);
    }
  }

  function pick(t: NonNullable<typeof target.current>) {
    target.current = t;
    if (fileRef.current) {
      fileRef.current.accept = t === "return" ? DOC_ACCEPT : PERIOD_DOC_ACCEPT;
      fileRef.current.click();
    }
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const t = target.current;
    e.target.value = "";
    if (!file || !t || !company) return;
    setBusy(true);
    try {
      if (t === "return") {
        await uploadDocument(supabase, company.id, user.id, month, "return", file);
        flash(`${file.name} attached to ${label} as its VAT return.`);
      } else {
        const problem = fileProblem(file);
        if (problem) {
          flash(problem, true);
          setBusy(false);
          return;
        }
        await uploadPeriodDocument(supabase, company.id, month, t.kind, t.item, file);
        flash(
          `${file.name} attached to ${label}` +
            (t.kind === "imp" ? " as an import CusDec." : t.kind === "exp" ? " as an export CusDec." : "."),
        );
      }
      await onChanged();
    } catch (err) {
      fail("attach the file", err);
    }
    setBusy(false);
  }

  async function remove(d: PeriodDocument) {
    if (!window.confirm(`Remove ${d.file_name}?\n\n${d.file_name} is removed from ${label} and deleted from this page.`)) return;
    setBusy(true);
    try {
      await removePeriodDocument(supabase, d);
      flash(`${d.file_name} removed from ${label}.`);
      await onChanged();
    } catch (e) {
      fail("remove the file", e);
    }
    setBusy(false);
  }

  const open = (d: PeriodDocument, download = false) => openFile(supabase, d.storage_path, d.file_name, download).catch((e) => fail("open the file", e));
  const openRet = (d: ReturnDocument, download = false) => openReturnDoc(supabase, d, download).catch((e) => fail("open the file", e));

  const FileLine = ({ d }: { d: PeriodDocument }) => (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px]">
      {d.item && <span className="text-muted">{ITEM_LABEL[d.item]}</span>}
      <button type="button" className={LINK} onClick={() => void open(d)}>
        {d.file_name}
      </button>
      <span className="text-muted">{dayLabel(d.uploaded_at)}</span>
      <button type="button" className={LINK} onClick={() => void open(d, true)}>
        Download
      </button>
      {p.delete && (
        <button type="button" className={LINK} disabled={busy} onClick={() => void remove(d)}>
          Remove
        </button>
      )}
    </li>
  );

  const downloadFigures = () => ret && downloadWorkbook(figuresWorkbook(month, ret), figuresFileName(month));

  // ---- Submissions view -----------------------------------------------------------------------------------------
  const s = submission;
  const n = (k: PeriodDocKind) => docs.filter((d) => d.kind === k).length;
  const others = docs.length - n("imp") - n("exp");
  const Item = ({ k, children }: { k: ItemKey; children: ReactNode }) => {
    const mine = docs.filter((d) => d.item === k);
    return (
      <>
        <tr>
          <td className="whitespace-nowrap">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!ticks[k]}
                disabled={!p.edit}
                aria-label={`Done, ${ITEM_LABEL[k]}`}
                onChange={(e) => void tick(k, e.target.checked)}
              />
              {ITEM_LABEL[k]}
            </label>
          </td>
          <td>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {children}
              {p.upload && (
                <button type="button" className={LINK} disabled={busy} onClick={() => pick({ kind: null, item: k })}>
                  Attach file
                </button>
              )}
            </div>
          </td>
        </tr>
        {mine.length > 0 && (
          <tr>
            <td></td>
            <td>
              <ul className="m-0 p-0 list-none flex flex-col gap-1">
                {mine.map((d) => (
                  <FileLine key={d.id} d={d} />
                ))}
              </ul>
            </td>
          </tr>
        )}
      </>
    );
  };
  const Plain = ({ label: l, children }: { label: string; children: ReactNode }) => (
    <tr>
      <td className="whitespace-nowrap pl-7">{l}</td>
      <td>{children}</td>
    </tr>
  );

  const submissionsView = !s ? (
    <div className="note">{label} is not listed on the Schedule submissions tab yet.</div>
  ) : (
    <>
      <div>
        <strong>{schedulesSubmitted(s)} of 6</strong> schedules submitted{s.selected ? ", selected" : ""}
      </div>
      <table className="tbl">
        <tbody>
          <Item k="deferred">
            <span className="num">{fmt(s.deferred_input_vat)}</span>
          </Item>
          <Item k="sch1">
            <StatusPill v={s.sch1} />
          </Item>
          <Item k="sch2">
            {s.sch2_input_vat != null ? (
              <span className="num">{Number(s.sch2_input_vat).toLocaleString("en-LK", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}</span>
            ) : (
              <span className="text-muted">{s.sch2_note ?? "—"}</span>
            )}
          </Item>
          {(["sch3", "sch4", "sch6", "sch7"] as const).map((k) => (
            <Item key={k} k={k}>
              <StatusPill v={s[k]} />
            </Item>
          ))}
          <Item k="svat">
            <StatusPill v={s.svat06} />
          </Item>
          <Item k="rmi">
            <StatusPill v={s.rmi} />
          </Item>
          <Item k="ret">
            <StatusPill v={s.return_availability} />
            {returnFile ? (
              <button type="button" className={LINK} onClick={() => void openRet(returnFile, true)}>
                Download return
              </button>
            ) : (
              canAttachReturn && (
                <button type="button" className={LINK} disabled={busy} onClick={() => pick("return")}>
                  Attach return file
                </button>
              )
            )}
            {ret && (
              <button type="button" className={LINK} onClick={downloadFigures}>
                Download figures (Excel)
              </button>
            )}
          </Item>
          <Plain label="Files on this page">
            <span className="text-[13px]">
              {returnFile ? (
                <button type="button" className={LINK} onClick={() => void openRet(returnFile, true)}>
                  Download return
                </button>
              ) : (
                <span className="text-muted">No return file</span>
              )}
              {" · "}
              <button type="button" className={LINK} onClick={() => setView("docs")}>
                {n("imp")} import, {n("exp")} export CusDecs, {others} other
              </button>
            </span>
          </Plain>
          <Item k="cus">
            <StatusPill v={cusdecsAvailability(s)} />
            <span className="text-[13px] text-muted">
              {s.cusdecs_in_register ?? 0} of {s.sch6_cusdecs ?? 0} in register
            </span>
          </Item>
          <Plain label="Remarks">{s.remarks || <span className="text-muted">—</span>}</Plain>
        </tbody>
      </table>
    </>
  );

  // ---- Documents view -------------------------------------------------------------------------------------------
  const Group = ({ title, list, empty }: { title: string; list: PeriodDocument[]; empty: string }) => (
    <section className="flex flex-col gap-1">
      <h3 className="text-[13px] font-semibold m-0">{title}</h3>
      {list.length ? (
        <ul className="m-0 p-0 list-none flex flex-col gap-1">
          {list.map((d) => (
            <FileLine key={d.id} d={d} />
          ))}
        </ul>
      ) : (
        <div className="note">{empty}</div>
      )}
    </section>
  );
  const documentsView = (
    <>
      <section className="flex flex-col gap-1">
        <h3 className="text-[13px] font-semibold m-0">Filed return</h3>
        {filed.length ? (
          <ul className="m-0 p-0 list-none flex flex-col gap-1">
            {filed
              .slice()
              .sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at))
              .map((d) => (
                <li key={d.kind} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px]">
                  <span className="text-muted">{d.kind === "return" ? "Return" : "Acknowledgement"}</span>
                  <button type="button" className={LINK} onClick={() => void openRet(d)}>
                    {d.filename}
                  </button>
                  <span className="text-muted">{dayLabel(d.uploaded_at)}</span>
                  <button type="button" className={LINK} onClick={() => void openRet(d, true)}>
                    Download
                  </button>
                </li>
              ))}
          </ul>
        ) : (
          <div className="note">No return file is held for {label}. Attach it on the Filing tab.</div>
        )}
      </section>
      <Group title="Import CusDecs" list={docs.filter((d) => d.kind === "imp")} empty="None uploaded." />
      <Group title="Export CusDecs" list={docs.filter((d) => d.kind === "exp")} empty="None uploaded." />
      <Group title="Schedules and other documents" list={docs.filter((d) => d.kind == null)} empty="None attached." />
      <Group title="General documents" list={docs.filter((d) => d.kind === "gen")} empty="None uploaded." />
      {p.upload && (
        <div className="flex flex-col gap-1">
          <div className="bar">
            <button className="btn" type="button" disabled={busy} onClick={() => pick({ kind: "imp", item: null })}>
              Upload import CusDec
            </button>
            <button className="btn" type="button" disabled={busy} onClick={() => pick({ kind: "exp", item: null })}>
              Upload export CusDec
            </button>
            <button className="btn" type="button" disabled={busy} onClick={() => pick({ kind: null, item: null })}>
              Attach other document
            </button>
            <button className="btn" type="button" disabled={busy} onClick={() => pick({ kind: "gen", item: null })}>
              Upload general document
            </button>
          </div>
          <div className="note">PDF, image, Excel, Word, CSV or text, up to 32 MB. Excel and Word files download when clicked.</div>
        </div>
      )}
    </>
  );

  const footer = (
    <>
      {s && (
        <button className="btn" type="button" onClick={() => router.push(`/vat/submissions?period=${s.period_code}`)}>
          Open in Schedule submissions
        </button>
      )}
      <button className="btn btn-primary" type="button" onClick={onClose}>
        Close
      </button>
    </>
  );

  return (
    <Modal title={`Schedule submissions, ${label} (${code})`} onClose={onClose} footer={footer} mid>
      <input ref={fileRef} type="file" className="hidden" onChange={(e) => void onFile(e)} />
      <div className="flex gap-1" role="group" aria-label="View">
        <button type="button" className={"btn" + (view === "subs" ? " btn-primary" : "")} aria-pressed={view === "subs"} onClick={() => setView("subs")}>
          Submissions
        </button>
        <button type="button" className={"btn" + (view === "docs" ? " btn-primary" : "")} aria-pressed={view === "docs"} onClick={() => setView("docs")}>
          Documents ({count})
        </button>
      </div>
      {busy && <div className="note">Working…</div>}
      {view === "subs" ? submissionsView : documentsView}
    </Modal>
  );
}
