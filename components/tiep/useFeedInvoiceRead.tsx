"use client";

import { useState, type ReactNode } from "react";
import { useApp } from "../AppShell";
import FeedInvoiceDialog, { type FeedInvoiceTarget } from "./FeedInvoiceDialog";
import type { FeedInvoiceRead } from "@/lib/tiep/feedInvoice";
import { readInvoicePdf } from "@/lib/tiep/invoiceRead";
import type { Cusdoc, FeedMap } from "@/lib/tiep/model";

const normCd = (c: string) => c.replace(/\s+/g, "").toLowerCase();

interface Open {
  target: FeedInvoiceTarget;
  read: FeedInvoiceRead;
  file: { path: string; name: string };
  existing: Cusdoc | null;
  feedmap: FeedMap[];
}

/**
 * Read a commercial invoice just kept for a CusDec and, when it has fish feed lines, open them for review
 * (FeedInvoiceDialog). Files without fish feed lines are left as they are, quietly unless `loud`.
 */
export function useFeedInvoiceRead(onSaved: () => void | Promise<void>): {
  read: (target: FeedInvoiceTarget, bytes: Uint8Array, file: { path: string; name: string }, opts?: { supplier?: string; loud?: boolean }) => Promise<void>;
  reading: string;
  dialog: ReactNode;
} {
  const { supabase, company, flash } = useApp();
  const [open, setOpen] = useState<Open | null>(null);
  const [reading, setReading] = useState("");

  async function read(target: FeedInvoiceTarget, bytes: Uint8Array, file: { path: string; name: string }, opts: { supplier?: string; loud?: boolean } = {}) {
    if (!company) return;
    setReading(`Reading ${file.name} for fish feed lines…`);
    try {
      const [fm, cd] = await Promise.all([
        supabase.from("tiep_feedmap").select("*").eq("company_id", company.id),
        supabase.from("tiep_cusdocs").select("*").eq("company_id", company.id),
      ]);
      if (fm.error) throw new Error(fm.error.message);
      const feedmap = (fm.data ?? []) as FeedMap[];
      const r = await readInvoicePdf(bytes, feedmap.map((f) => ({ item: f.item, supplier: f.supplier })), opts.supplier ?? "", (s) =>
        setReading(`Reading ${file.name} (${s})`),
      );
      if (!r || !r.lines.length) {
        if (opts.loud) flash(r ? `No fish feed lines could be read from ${file.name}.` : `${file.name} is not a PDF: it cannot be read.`, true);
        return;
      }
      const existing =
        ((cd.data ?? []) as Cusdoc[]).find((d) => normCd(d.cusdec) === normCd(target.cusdec) && (d.year ?? null) === target.year) ?? null;
      setOpen({ target, read: r, file, existing, feedmap });
    } catch (e) {
      flash("Could not read the invoice: " + (e instanceof Error ? e.message : String(e)), true);
    } finally {
      setReading("");
    }
  }

  const dialog = open ? (
    <FeedInvoiceDialog
      target={open.target}
      read={open.read}
      file={open.file}
      existing={open.existing}
      feedmap={open.feedmap}
      onClose={() => setOpen(null)}
      onSaved={onSaved}
    />
  ) : null;

  return { read, reading, dialog };
}
