"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useApp } from "./AppShell";
import { downloadWorkbook } from "@/lib/download";
import { parseSubmissions, submissionsWorkbook } from "@/lib/parse";
import type { SubmissionRow } from "@/lib/submissions";

/**
 * Upload the schedule submissions workbook ("DVAT Plan"): pick the file, preview, Save. Rendered only with upload
 * permission on Schedule submissions; replacing periods already held also needs delete (`canReplace`).
 * Used on the Schedule submissions tab and on Data & uploads.
 */
export default function SubmissionsUpload({
  held,
  canReplace,
  onSaved,
}: {
  /** Period codes already held. */
  held: ReadonlySet<string>;
  canReplace: boolean;
  onSaved: () => void | Promise<void>;
}) {
  const { supabase, company, flash } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ rows: SubmissionRow[]; text: string } | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPending(null);
    setParseError(null);
    if (fileRef.current) fileRef.current.value = "";
  }, [company?.id]);

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setPending(null);
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const parsed = parseSubmissions(rd.result as ArrayBuffer);
        setPending({ rows: parsed.rows, text: parsed.text });
      } catch (err) {
        setParseError(err instanceof Error ? err.message : "Could not read the file.");
      }
    };
    rd.onerror = () => setParseError("Could not read the file.");
    rd.readAsArrayBuffer(file);
  }

  const replacing = pending ? pending.rows.filter((r) => held.has(r.period_code)).length : 0;
  const blocked = replacing > 0 && !canReplace;

  async function save() {
    if (!pending || !company || blocked) return;
    setSaving(true);
    const { error: err } = await supabase.rpc("upload_schedule_submissions", { p_company: company.id, p_rows: pending.rows });
    setSaving(false);
    if (err) {
      flash(
        "Could not save: " + err.message + (/function|schema cache/i.test(err.message) ? ". Run supabase/migrations/0020_schedule_submissions.sql first." : ""),
        true,
      );
      return;
    }
    flash(`Saved ${pending.rows.length} periods.`);
    cancel();
    await onSaved();
  }

  function cancel() {
    setPending(null);
    setParseError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const template = () => downloadWorkbook(submissionsWorkbook([]), "Schedule submissions template.xlsx");

  return (
    <div className="panel">
      <h2 className="text-[15px] font-semibold m-0">Upload the schedule submission workbook</h2>
      <div className="note">
        The “DVAT Plan” workbook, or one downloaded from Schedule submissions with Download Excel: a row per period with its
        Period Code (e.g. 2632 for Aug 2026, 1910 for Jan–Mar 2019) and the columns Selected, Deferred Input VAT, Sch 1 to
        Sch 7, SVAT 06, RMI, Return Availability, Sch 6 CusDecs, CusDecs in Register and Remarks, found by their headings.
        Schedules Submitted and Cusdecs Availability are worked out by the app. Every period in the file is added or has its
        columns replaced; periods not in the file are kept. Replacing periods already held needs delete permission.
      </div>
      <div className="bar">
        <label className="field">
          Workbook
          <input
            ref={fileRef}
            className="control file:mr-2 file:border-0 file:bg-transparent file:text-ink file:font-medium"
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={onFile}
          />
        </label>
        <button className="btn" type="button" onClick={template}>
          Download template
        </button>
      </div>
      {parseError && <div className="msg msg-err">{parseError}</div>}
      {pending && (
        <>
          <div className="msg">
            {pending.text}{" "}
            {replacing > 0
              ? `${replacing} of them are already held and will have their columns replaced; ${pending.rows.length - replacing} are new.`
              : "All of them are new."}
          </div>
          {blocked && (
            <div className="msg msg-err">Replacing periods already held needs delete permission on Schedule submissions; ask a company admin.</div>
          )}
          <div className="bar">
            <button className="btn btn-primary" type="button" onClick={() => void save()} disabled={saving || blocked}>
              {saving ? "Saving…" : `Save ${pending.rows.length} periods`}
            </button>
            <button className="btn" type="button" onClick={cancel} disabled={saving}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}
