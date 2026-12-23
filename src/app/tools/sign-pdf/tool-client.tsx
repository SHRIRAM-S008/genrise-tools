"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ToolLayout from "@/components/ToolLayout";
import FileDropzone from "@/components/FileDropzone";
import DownloadButton from "@/components/DownloadButton";
import { Button } from "@/components/ui/button";
import { PenLine, Upload, Trash2, MousePointerClick, Eraser } from "lucide-react";
import { renderPdfThumbnails, type PdfThumbnail } from "@/lib/pdfThumbnails";
import { signPdf, type SignaturePlacement } from "@/lib/signPdf";

const MAX_PREVIEW_PAGES = 24;
const DEFAULT_SIG_WIDTH = 0.28; // fraction of page width
const INK = "#1e3a8a";

interface Signature {
  url: string;
  blob: Blob;
  width: number;
  height: number;
}

interface Placement extends SignaturePlacement {
  id: string;
}

function SignaturePad({ onDone }: { onDone: (sig: Signature) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const hasInk = useRef(false);

  function pos(e: React.PointerEvent) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  return (
    <div>
      <canvas
        ref={canvasRef}
        width={600}
        height={220}
        className="w-full touch-none rounded-xl border border-border bg-white"
        onPointerDown={(e) => {
          const ctx = canvasRef.current!.getContext("2d")!;
          drawing.current = true;
          hasInk.current = true;
          canvasRef.current!.setPointerCapture(e.pointerId);
          const p = pos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = canvasRef.current!.getContext("2d")!;
          const p = pos(e);
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.strokeStyle = INK;
          ctx.lineWidth = 4;
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }}
        onPointerUp={() => (drawing.current = false)}
      />
      <div className="mt-3 flex gap-2">
        <Button
          variant="outline"
          onClick={() => {
            const canvas = canvasRef.current!;
            canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
            hasInk.current = false;
          }}
        >
          <Eraser className="size-4" /> Clear
        </Button>
        <Button
          onClick={() => {
            if (!hasInk.current) return;
            canvasRef.current!.toBlob((blob) => {
              if (!blob) return;
              onDone({ url: URL.createObjectURL(blob), blob, width: 600, height: 220 });
            }, "image/png");
          }}
        >
          <PenLine className="size-4" /> Use this signature
        </Button>
      </div>
    </div>
  );
}

export default function SignPdfPage() {
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState<PdfThumbnail[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [signature, setSignature] = useState<Signature | null>(null);
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [placing, setPlacing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ blob: Blob; filename: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlsRef = useRef(new Set<string>());
  const placementSeq = useRef(0);

  const trackUrl = useCallback((url: string) => {
    urlsRef.current.add(url);
    return url;
  }, []);

  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  async function loadPdf(files: File[]) {
    const pdf = files[0];
    if (!pdf) return;
    setFile(pdf);
    setResult(null);
    setError(null);
    setPlacements([]);
    setPages([]);
    try {
      const thumbs = await renderPdfThumbnails(pdf, { maxWidth: 720, maxPages: MAX_PREVIEW_PAGES });
      if (thumbs.length === 0) throw new Error("empty");
      setTruncated(thumbs.length === MAX_PREVIEW_PAGES);
      const withUrls = thumbs.map((t) => ({ ...t, url: trackUrl(URL.createObjectURL(t.blob)) }));
      setPages(withUrls as (PdfThumbnail & { url: string })[]);
    } catch {
      setError("That file isn't a readable PDF. Try a different file.");
      setFile(null);
    }
  }

  async function loadSignatureImage(files: File[]) {
    const img = files[0];
    if (!img) return;
    try {
      const bitmap = await createImageBitmap(img, { imageOrientation: "from-image" });
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      bitmap.close();
      canvas.toBlob((blob) => {
        if (!blob) return;
        setSignature({
          url: trackUrl(URL.createObjectURL(blob)),
          blob,
          width: canvas.width,
          height: canvas.height,
        });
      }, "image/png");
    } catch {
      setError("Couldn't read that image — try a PNG or JPG of your signature.");
    }
  }

  function placeAt(pageIndex: number, e: React.PointerEvent<HTMLDivElement>) {
    if (!placing || !signature) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const page = pages[pageIndex];
    const w = DEFAULT_SIG_WIDTH;
    const h = w * (page.width / page.height) * (signature.height / signature.width);
    const placement: Placement = {
      id: `sig-${placementSeq.current++}`,
      pageIndex,
      x: Math.min(1 - w, Math.max(0, (e.clientX - rect.left) / rect.width - w / 2)),
      y: Math.min(1 - h, Math.max(0, (e.clientY - rect.top) / rect.height - h / 2)),
      width: w,
      height: h,
    };
    setPlacements((prev) => [...prev, placement]);
    setSelected(placement.id);
  }

  function startDrag(placement: Placement, e: React.PointerEvent<HTMLImageElement>) {
    e.preventDefault();
    setSelected(placement.id);
    const pageEl = e.currentTarget.closest("[data-page]") as HTMLElement;
    const rect = pageEl.getBoundingClientRect();
    const grabX = (e.clientX - rect.left) / rect.width - placement.x;
    const grabY = (e.clientY - rect.top) / rect.height - placement.y;

    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const x = (ev.clientX - rect.left) / rect.width - grabX;
      const y = (ev.clientY - rect.top) / rect.height - grabY;
      setPlacements((prev) =>
        prev.map((p) =>
          p.id === placement.id
            ? { ...p, x: Math.min(1 - p.width, Math.max(0, x)), y: Math.min(1 - p.height, Math.max(0, y)) }
            : p
        )
      );
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function resizeSelected(fraction: number) {
    if (!selected || !signature) return;
    setPlacements((prev) =>
      prev.map((p) => {
        if (p.id !== selected) return p;
        const page = pages[p.pageIndex];
        const w = fraction;
        const h = w * (page.width / page.height) * (signature.height / signature.width);
        return {
          ...p,
          width: w,
          height: h,
          x: Math.min(p.x, 1 - w),
          y: Math.min(p.y, 1 - h),
        };
      })
    );
  }

  async function exportPdf() {
    if (!file || !signature || placements.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await signPdf(file, signature.blob, placements);
      setResult(res);
    } catch {
      setError("Signing failed on this file — the PDF may be protected or corrupted.");
    } finally {
      setBusy(false);
    }
  }

  const selectedPlacement = placements.find((p) => p.id === selected);

  return (
    <ToolLayout
      title="Sign PDF — fill & sign documents free"
      description="Draw or upload your signature, click where it goes, download. Your PDF never leaves your browser — no account, no watermark."
    >
      {!file ? (
        <FileDropzone
          accept=".pdf,application/pdf"
          onFiles={loadPdf}
          label="Drop the PDF you need to sign"
          hint="One PDF · processed entirely on your device · previews capped at 24 pages"
        />
      ) : (
        <div className="space-y-5">
          <div className="rounded-xl border border-border bg-card p-4">
            <h2 className="mb-3 text-sm font-medium">1 · Your signature</h2>
            {signature ? (
              <div className="flex items-center gap-3">
                <img src={signature.url} alt="Your signature" className="h-14 rounded-lg border border-border bg-white px-2" />
                <Button variant="outline" size="sm" onClick={() => setSignature(null)}>
                  Change
                </Button>
              </div>
            ) : (
              <SignaturePad
                onDone={(sig) => setSignature({ ...sig, url: trackUrl(sig.url) })}
              />
            )}
            {!signature && (
              <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-sm text-muted-foreground hover:text-primary">
                <Upload className="size-4" />
                or upload a signature image
                <input type="file" accept="image/*" className="hidden" onChange={(e) => loadSignatureImage(Array.from(e.target.files ?? []))} />
              </label>
            )}
          </div>

          {signature && (
            <>
              <div className="rounded-xl border border-border bg-card p-4">
                <h2 className="mb-2 text-sm font-medium">2 · Place it on the document</h2>
                <Button
                  variant={placing ? "default" : "outline"}
                  size="sm"
                  onClick={() => setPlacing((v) => !v)}
                >
                  <MousePointerClick className="size-4" />
                  {placing ? "Click a page below to drop the signature" : "Add signature to a page"}
                </Button>
                {selectedPlacement && (
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <label className="text-xs text-muted-foreground">
                      Size
                      <input
                        type="range"
                        min={0.08}
                        max={0.6}
                        step={0.01}
                        value={selectedPlacement.width}
                        onChange={(e) => resizeSelected(Number(e.target.value))}
                        className="ml-2 align-middle"
                      />
                    </label>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setPlacements((prev) => prev.filter((p) => p.id !== selected));
                        setSelected(null);
                      }}
                    >
                      <Trash2 className="size-4" /> Remove
                    </Button>
                  </div>
                )}
                <p className="mt-2 text-xs text-muted-foreground">
                  Drag a placed signature to move it · click it to resize or remove · add it to as many pages as you need.
                </p>
              </div>

              <div className="space-y-3">
                {pages.map((page, i) => (
                  <div
                    key={i}
                    data-page
                    className={`relative w-fit rounded-lg border bg-white ${placing ? "cursor-crosshair border-primary" : "border-border"}`}
                    onPointerDown={(e) => placeAt(i, e)}
                  >
                    <img src={(page as PdfThumbnail & { url?: string }).url ?? ""} alt={`Page ${i + 1}`} className="block w-full rounded-lg" draggable={false} />
                    {placements
                      .filter((p) => p.pageIndex === i)
                      .map((p) => (
                        <img
                          key={p.id}
                          src={signature.url}
                          alt=""
                          draggable={false}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            startDrag(p, e);
                          }}
                          className={`absolute cursor-move touch-none rounded ${p.id === selected ? "ring-2 ring-primary" : ""}`}
                          style={{
                            left: `${p.x * 100}%`,
                            top: `${p.y * 100}%`,
                            width: `${p.width * 100}%`,
                          }}
                        />
                      ))}
                  </div>
                ))}
                {truncated && (
                  <p className="text-xs text-muted-foreground">
                    Showing the first {MAX_PREVIEW_PAGES} pages — signatures are only applied to pages you place them on.
                  </p>
                )}
              </div>

              {error && <p className="text-sm text-destructive">{error}</p>}

              <div className="flex items-center gap-3">
                <Button size="lg" disabled={placements.length === 0 || busy} onClick={exportPdf}>
                  {busy ? "Signing…" : `Sign ${placements.length} spot${placements.length === 1 ? "" : "s"} & download`}
                </Button>
                {result && <DownloadButton blob={result.blob} filename={result.filename} label="Download signed PDF" />}
              </div>
            </>
          )}
        </div>
      )}
    </ToolLayout>
  );
}
