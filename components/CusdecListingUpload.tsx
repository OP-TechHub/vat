"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useApp } from "./AppShell";
import { downloadWorkbook } from "@/lib/download";
import { listingWorkbook, parseListing, type CusdecRow, type Direction, type ParsedListing } from "@/lib/cusdecListing";

/** A CusDec's key: office, series, number and date. */
export const listingKey = (r: Pick<CusdecRow, "office" | "series" | "cusdec_no" | "cusdec_date">) =>
  `${r.office}|${r.series}|${r.cusdec_no}|${r.cusdec_date}`;

export const listingTemplate = (d: Direction) =>
  downloadWorkbook(listingWorkbook(d, []), `${d === "export" ? "Export" : "Import"} CUSDECs template.xlsx`);

/**
 * Upload a Customs Import/Export Report listing: pick the file, preview, Save. The direction comes from the file's
 * columns. Rendered only with upload permission on CusDecs; replacing CusDecs already held also needs delete.
 * Used on the CusDecs tab (`dir` = the listing shown) and on Data & uploads (no `dir`: both templates offered).
 */
export default function CusdecListingUpload({
  rows,
  dir,
  canReplace,
  onSaved,
}: {
  /** CusDecs already held, both directions. */
  rows: CusdecRow[];
  dir?: Direction;
  canReplace: boolean;
  onSaved: (direction: Direction) => void | Promise<void>;
}) {
  const { supabase, company, flash } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<ParsedListing | null>(null);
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
        setPending(parseListing(rd.result as ArrayBuffer, file.name));
      } catch (err) {
        setParseError(err instanceof Error ? err.message : "Could not read the file.");
      }
    };
    rd.onerror = () => setParseError("Could not read the file.");
    rd.readAsArrayBuffer(file);
  }

  const heldKeys = useMemo(() => {
    if (!pending) return new Set<string>();
    return new Set(rows.filter((r) => r.direction === pending.direction).map(listingKey));
  }, [rows, pending]);
  const pendingKeys = useMemo(() => (pending ? new Set(pending.rows.map(listingKey)) : new Set<string>()), [pending]);
  const replacing = pending ? [...pendingKeys].filter((k) => heldKeys.has(k)).length : 0;
  const blocked = replacing > 0 && !canReplace;

  async function save() {
    if (!pending || !company || blocked) return;
    setSaving(true);
    const { error: err } = await supabase.rpc("upload_cusdec_listing", {
      p_company: company.id,
      p_direction: pending.direction,
      p_rows: pending.rows,
    });
    setSaving(false);
    if (err) {
      flash(
        "Could not save: " + err.message + (/function|schema cache/i.test(err.message) ? ". Run supabase/migrations/0039_cusdec_listing.sql first." : ""),
        true,
      );
      return;
    }
    flash(`Saved ${pendingKeys.size} ${pending.direction} CusDecs.`);
    const d = pending.direction;
    cancel();
    await onSaved(d);
  }

  function cancel() {
    setPending(null);
    setParseError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <div className="panel">
      <h2 className="text-[15px] font-semibold m-0">Upload a CusDec listing</h2>
      <div className="note">
        The Customs Import/Export Report (“Import CUSDECs” or “Export CUSDECs”), or a workbook downloaded from the CusDecs
        tab: the heading row with Office, Series, CusDec, Date and either Exporter / FOB / Quantity (export) or Importer / CIF
        Value / Duty / VAT (import), found by their headings. A CusDec Availability column (Available, Missing / Not
        Available) sets availability; without it, availability is kept as held. Every CusDec in the file is added or has its
        fields replaced (by office, series, number and date); CusDecs not in the file are kept. Replacing CusDecs already
        held needs delete permission.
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
        {(dir ? [dir] : (["export", "import"] as const)).map((d) => (
          <button key={d} className="btn" type="button" onClick={() => listingTemplate(d)}>
            Download {d} template
          </button>
        ))}
      </div>
      {parseError && <div className="msg msg-err">{parseError}</div>}
      {pending && (
        <>
          <div className="msg">
            {pending.text}{" "}
            {replacing > 0
              ? `${replacing} are already held and will have their fields replaced; ${pendingKeys.size - replacing} are new.`
              : "All of them are new."}
            {pendingKeys.size < pending.rows.length && ` ${pending.rows.length - pendingKeys.size} repeated rows are taken once (the last one).`}
          </div>
          {dir && pending.direction !== dir && (
            <div className="msg">
              This is an {pending.direction} listing: it will be saved under {pending.direction === "export" ? "Export" : "Import"}, and
              the tab will switch to it.
            </div>
          )}
          {blocked && <div className="msg msg-err">Replacing CusDecs already held needs delete permission on CusDecs; ask a company admin.</div>}
          <div className="bar">
            <button className="btn btn-primary" type="button" onClick={() => void save()} disabled={saving || blocked}>
              {saving ? "Saving…" : `Save ${pendingKeys.size} ${pending.direction} CusDecs`}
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
