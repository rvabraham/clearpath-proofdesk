import { documentMime } from "./client.mjs";
import { isRasterDocument, MAX_DOCUMENT_BYTES } from "./formats.mjs";
import { pdfLines } from "./pdf-layout.mjs";

const maxPdfPages = 40;
const maxTextChars = 120_000;
const maxPageItems = 10_000;
const maxPDFImagePixels = 16_000_000;
const maxCanvasSide = 1400;

async function openPdf(blob) {
  const [pdf, worker] = await Promise.all([
    import("pdfjs-dist/build/pdf.mjs"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    enableXfa: false,
    useWasm: false,
    useWorkerFetch: false,
    disableWorkerRendering: true,
    useSystemFonts: true,
    maxImageSize: maxPDFImagePixels,
    stopAtErrors: true,
  });
  return { pdf, task };
}

function manual(reason, pages = []) {
  return { status: "manual", pages, reason };
}

function pageResult(page, lines) {
  return { page, text: lines.map((line) => line.text).join("\n"), lines };
}

async function extractPdf(blob) {
  const pages = [];
  let task;
  let uncertain = false;
  try {
    ({ task } = await openPdf(blob));
    const doc = await task.promise;
    const count = Math.min(doc.numPages, maxPdfPages);
    uncertain = doc.numPages > count;
    let chars = 0;
    for (let page = 1; page <= count; page += 1) {
      const pdfPage = await doc.getPage(page);
      const reader = pdfPage.streamTextContent({ disableNormalization: true }).getReader();
      const items = [];
      let limited = false;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          chars += value.items.reduce((total, item) => total + (item.str?.length ?? 0), 0);
          if (items.length + value.items.length > maxPageItems || chars > maxTextChars) {
            limited = true;
            await reader.cancel();
            break;
          }
          items.push(...value.items);
        }
      } finally {
        reader.releaseLock();
        pdfPage.cleanup();
      }
      const layout = pdfLines(items);
      if (limited || layout.uncertain || !layout.lines.length) uncertain = true;
      pages.push(pageResult(page, layout.lines));
      if (chars > maxTextChars) break;
    }
  } catch {
    uncertain = true;
  } finally {
    if (task) await task.destroy().catch(() => {});
  }
  if (!pages.some((page) => page.lines.length)) {
    return manual("No reliable text layer was readable. Open the original and transcribe a passage with its page number.", pages);
  }
  return uncertain
    ? { status: "partial", pages, reason: "Some pages or text could not be read reliably. Check the original and confirm the exact passage." }
    : { status: "candidate", pages };
}

export async function extractDocument(blob) {
  if (!blob.size || blob.size > MAX_DOCUMENT_BYTES) return manual("Choose a nonempty file no larger than 10 MiB.");
  const mime = documentMime(blob);
  if (mime === "application/pdf") return extractPdf(blob);
  if (isRasterDocument(mime)) return manual("Read the image and transcribe a passage with its region. No OCR is run.");
  if (mime !== "text/plain") return manual("This file type does not support local text extraction.");

  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer());
    const raw = decoded.slice(0, maxTextChars);
    const lines = raw.split(/\r\n?|\n/).slice(0, maxPageItems)
      .map((text, index) => ({ line: index + 1, text, cells: [text] }));
    if (!raw.trim()) return manual("No readable text was found.");
    const pages = [pageResult(1, lines)];
    return raw.length < decoded.length || lines.length === maxPageItems
      ? { status: "partial", pages, reason: "Only the beginning was extracted. Confirm the exact passage in the original." }
      : { status: "candidate", pages };
  } catch {
    return manual("The file was not readable as UTF-8 text.");
  }
}

export async function renderDocumentPage(blob, page, canvas) {
  if (documentMime(blob) !== "application/pdf" || !blob.size || blob.size > MAX_DOCUMENT_BYTES
    || !Number.isSafeInteger(page) || page < 1) {
    throw new TypeError("Choose a valid PDF page.");
  }
  const { pdf, task } = await openPdf(blob);
  try {
    const doc = await task.promise;
    if (page > doc.numPages) throw new RangeError("Page not found in this PDF.");
    const pdfPage = await doc.getPage(page);
    const natural = pdfPage.getViewport({ scale: 1 });
    if (![natural.width, natural.height].every((value) => Number.isFinite(value) && value > 0)) {
      throw new Error("Invalid PDF page size.");
    }
    const viewport = pdfPage.getViewport({ scale: Math.min(2, maxCanvasSide / Math.max(natural.width, natural.height)) });
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    await pdfPage.render({ canvas, viewport, annotationMode: pdf.AnnotationMode.DISABLE }).promise;
    return { page, pageCount: doc.numPages };
  } finally {
    await task.destroy().catch(() => {});
  }
}
