"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useApp } from "./AppShell";
import { Modal } from "./tiep/ui";
import { fmt0, mLabel, periodCode } from "@/lib/format";
import { DOC_ACCEPT, loadMonthDocuments, uploadDocument } from "@/lib/documents";
import { downloadWorkbook } from "@/lib/download";
import { extOf, figuresFileName, figuresWorkbook, fileUrl, loadReturn, openReturnDoc, returnFigures, type FigureRow } from "@/lib/periodDocs";
import type { ReturnDocument, VatReturn } from "@/lib/types";

const ZOOMS = [50, 75, 100, 125, 150, 175, 200, 225, 250, 275, 300];

/** "30/06/2023" from "2023-06-30". */
const dmy = (d: string) => d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4);

/** The figures of a return under its section headings, worked lines in bold. */
export function FiguresTable({ rows }: { rows: FigureRow[] }) {
  return (
    <table className="tbl">
      <thead>
        <tr>
          <th>Line</th>
          <th>Cage</th>
          <th className="num">Amount (LKR)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((f, i) =>
          f.kind === "sec" ? (
            <tr key={i}>
              <td colSpan={3} className="font-semibold bg-accent-soft">
                {f.line}
              </td>
            </tr>
          ) : (
            <tr key={i} className={f.kind === "calc" ? "font-semibold" : undefined}>
              <td className="wrapc">{f.line}</td>
              <td className="whitespace-nowrap">{f.cage}</td>
              <td className="num">{fmt0(f.amount)}</td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}

/**
 * VAT return viewer: the filed return of a period drawn in the page (PDF pages or an image) and its return
 * figures, each downloadable. `month` is "YYYY-MM", or "" for a quarterly code (no figures are held for those).
 */
export default function ReturnViewer({ month, code, onClose }: { month: string; code: string; onClose: () => void }) {
  const { supabase, company, user, perm, flash } = useApp();
  const canAttach = perm("filing").upload || perm("returns").upload;
  const [doc, setDoc] = useState<ReturnDocument | null>(null);
  const [ret, setRet] = useState<VatReturn | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<"file" | "figures">("file");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const label = month ? mLabel(month) : code;

  const load = useCallback(async () => {
    if (!company) return;
    const [docs, r] = await Promise.all([
      month ? loadMonthDocuments(supabase, company.id, month).catch(() => []) : Promise.resolve([]),
      month ? loadReturn(supabase, company.id, month).catch(() => null) : Promise.resolve(null),
    ]);
    const d = docs.find((x) => x.kind === "return") ?? null;
    setDoc(d);
    setRet(r);
    return d;
  }, [supabase, company, month]);

  useEffect(() => {
    void load().then((d) => {
      setView(d ? "file" : "figures");
      setLoaded(true);
    });
  }, [load]);

  async function attach(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !company || !month) return;
    setBusy(true);
    try {
      await uploadDocument(supabase, company.id, user.id, month, "return", file);
      flash(`VAT return for ${mLabel(month)} attached.`);
      await load();
      setView("file");
    } catch (err) {
      flash("Could not attach: " + (err instanceof Error ? err.message : String(err)), true);
    }
    setBusy(false);
  }

  async function downloadReturn() {
    if (!doc) return;
    setBusy(true);
    try {
      await openReturnDoc(supabase, doc, true);
    } catch (err) {
      flash("Could not download: " + (err instanceof Error ? err.message : String(err)), true);
    }
    setBusy(false);
  }

  function downloadFigures() {
    if (!ret || !month) return;
    downloadWorkbook(figuresWorkbook(month, ret), figuresFileName(month));
  }

  const footer = (
    <>
      {view === "file" && doc && (
        <button className="btn" type="button" disabled={busy} onClick={() => void downloadReturn()}>
          {busy ? "Preparing…" : "Download return"}
        </button>
      )}
      {view === "figures" && ret && (
        <button className="btn" type="button" onClick={downloadFigures}>
          Download figures (Excel)
        </button>
      )}
      <button className="btn btn-primary" type="button" onClick={onClose}>
        Close
      </button>
    </>
  );

  return (
    <Modal title={`VAT return, ${label} (${code})`} onClose={onClose} footer={footer} mid>
      <input ref={fileRef} type="file" accept={DOC_ACCEPT} className="hidden" onChange={(e) => void attach(e)} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="group" aria-label="View">
          <button type="button" className={"btn" + (view === "file" ? " btn-primary" : "")} aria-pressed={view === "file"} onClick={() => setView("file")}>
            Filed return
          </button>
          <button type="button" className={"btn" + (view === "figures" ? " btn-primary" : "")} aria-pressed={view === "figures"} onClick={() => setView("figures")}>
            Figures
          </button>
        </div>
        {ret?.submitted_on && <span className="text-muted text-[13px]">Submitted {dmy(ret.submitted_on)}</span>}
      </div>
      {!loaded ? (
        <div className="note">Loading…</div>
      ) : view === "file" ? (
        doc ? (
          <FileView doc={doc} />
        ) : (
          <div className="msg bg-warn-soft flex flex-wrap items-center gap-3">
            <span>No return file is recorded for this period. Attach it to view and download it here.</span>
            {canAttach && month && (
              <button className="btn" type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
                {busy ? "Attaching…" : "Attach return"}
              </button>
            )}
          </div>
        )
      ) : ret ? (
        <FiguresTable rows={returnFigures(ret)} />
      ) : (
        <div className="note">No return figures are held for this period.</div>
      )}
    </Modal>
  );
}

/** A filed return drawn in the page: every PDF page at the pop-up's width (zoomable), or the image. */
function FileView({ doc }: { doc: ReturnDocument }) {
  const { supabase } = useApp();
  const ext = extOf(doc.filename) || extOf(doc.path);
  const isPdf = ext === "pdf";
  const isImg = ["png", "jpg", "jpeg", "webp"].includes(ext);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(!isPdf && !isImg);
  const [zoom, setZoom] = useState(100);
  const host = useRef<HTMLDivElement>(null);
  const pdf = useRef<import("pdfjs-dist").PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState(0);

  useEffect(() => {
    if (!isPdf && !isImg) return;
    let gone = false;
    (async () => {
      try {
        const u = await fileUrl(supabase, doc.path, doc.filename, false, 600);
        if (gone) return;
        setUrl(u);
        if (!isPdf) return;
        const bytes = new Uint8Array(await (await fetch(u)).arrayBuffer());
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const d = await pdfjs.getDocument({ data: bytes }).promise;
        if (gone) return void d.destroy();
        pdf.current = d as unknown as import("pdfjs-dist").PDFDocumentProxy;
        setPages(d.numPages);
      } catch {
        if (!gone) setFailed(true);
      }
    })();
    return () => {
      gone = true;
      void pdf.current?.destroy();
      pdf.current = null;
    };
  }, [supabase, doc.path, doc.filename, isPdf, isImg]);

  // Draw (or redraw on zoom) every page into its canvas at up to 2× the device pixel ratio.
  useEffect(() => {
    const d = pdf.current;
    const el = host.current;
    if (!d || !el || !pages) return;
    let gone = false;
    (async () => {
      const width = (el.clientWidth - 2) * (zoom / 100);
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      for (let i = 1; i <= pages && !gone; i++) {
        const page = await d.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: (width / base.width) * ratio });
        const canvas = el.querySelector<HTMLCanvasElement>(`canvas[data-page="${i}"]`);
        if (!canvas) continue;
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        canvas.style.width = `${Math.floor(vp.width / ratio)}px`;
        canvas.style.height = `${Math.floor(vp.height / ratio)}px`;
        const ctx = canvas.getContext("2d");
        if (ctx) await page.render({ canvasContext: ctx, viewport: vp }).promise;
      }
    })().catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
    };
  }, [pages, zoom]);

  if (failed) return <div className="note">This file can’t be shown here. You can still download it.</div>;
  if (isImg)
    return url ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt={doc.filename} className="max-w-full border border-line" onError={() => setFailed(true)} />
    ) : (
      <div className="note">Loading…</div>
    );
  const i = ZOOMS.indexOf(zoom);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button className="btn py-0" type="button" aria-label="Zoom out" disabled={i <= 0} onClick={() => setZoom(ZOOMS[i - 1])}>
          −
        </button>
        <span className="text-[13px] w-12 text-center tabular-nums">{zoom}%</span>
        <button className="btn py-0" type="button" aria-label="Zoom in" disabled={i >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[i + 1])}>
          +
        </button>
        {!pages && <span className="note">Loading…</span>}
      </div>
      <div ref={host} className="overflow-auto flex flex-col gap-2">
        {Array.from({ length: pages }, (_, k) => (
          <canvas key={k} data-page={k + 1} className="border border-line block" />
        ))}
      </div>
    </div>
  );
}
