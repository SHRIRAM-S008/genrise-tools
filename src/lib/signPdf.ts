import { PDFDocument } from "pdf-lib";
import { runInPdfWorker } from "./workers/pdfWorkerClient";

export interface SignaturePlacement {
  pageIndex: number;
  /** Fraction of page width, from the left edge. */
  x: number;
  /** Fraction of page height, from the top edge. */
  y: number;
  /** Fraction of page width. */
  width: number;
  /** Fraction of page height. */
  height: number;
}

export interface SignPdfResult {
  blob: Blob;
  filename: string;
}

export async function signPdf(
  file: File,
  signature: Blob,
  placements: SignaturePlacement[]
): Promise<SignPdfResult> {
  try {
    return await runInPdfWorker<SignPdfResult>("signPdf", { file, signature, placements });
  } catch {
    return signPdfOnMainThread(file, signature, placements);
  }
}

async function signPdfOnMainThread(
  file: File,
  signature: Blob,
  placements: SignaturePlacement[]
): Promise<SignPdfResult> {
  const bytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const image = await doc.embedPng(await signature.arrayBuffer());
  const pages = doc.getPages();

  for (const p of placements) {
    const page = pages[p.pageIndex];
    if (!page) continue;
    const { width: pw, height: ph } = page.getSize();
    const w = p.width * pw;
    const h = p.height * ph;
    page.drawImage(image, {
      x: p.x * pw,
      y: ph - p.y * ph - h, // PDF origin is bottom-left; placements are top-left anchored
      width: w,
      height: h,
    });
  }

  const pdfBytes = await doc.save();
  return {
    blob: new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" }),
    filename: file.name.replace(/\.pdf$/i, "-signed.pdf"),
  };
}
