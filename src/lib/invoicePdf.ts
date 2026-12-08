// Client-side invoice PDF generation + native sharing.
//
// WhatsApp click-to-chat links (wa.me) can only carry pre-filled TEXT — there
// is no way to attach a file. To actually send the invoice PDF we rasterise the
// on-screen invoice document into a PDF and hand it to the OS share sheet via
// the Web Share API (navigator.share with files) — on mobile AND desktop
// (Chrome/Edge on Windows support file sharing) the user picks WhatsApp and the
// real PDF attaches. jspdf/html2canvas are heavy, so they are imported lazily
// only when a share/download is triggered.

/** Placeholder buyer names the previews use when no customer is chosen. */
const NO_CLIENT = /^(customer not selected|customer)$/i;

/**
 * The file name every downloaded or shared PDF gets:
 * "<document number> - <client name>.pdf",
 * e.g. "INV-18 - Courtyard Trilogy.pdf". Characters that Windows, Android or
 * iOS refuse in a file name are dropped; spaces are kept so it reads naturally
 * in WhatsApp and the Downloads folder.
 */
export function pdfFileName(documentNumber: string, clientName?: string | null): string {
  const clean = (value?: string | null) =>
    (value || '')
      // "INV/2026/07" → "INV-2026-07", "M/s." → "M-s." — slashes would make folders.
      .replace(/\s*[\\/]\s*/g, '-')
      .replace(/[:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '');
  const client = clean(clientName);
  const parts = [
    clean(documentNumber) || 'document',
    client && !NO_CLIENT.test(client) ? client.slice(0, 80).trim() : '',
  ].filter(Boolean);
  return `${parts.join(' - ')}.pdf`;
}

export function canSharePdfFile(): boolean {
  try {
    if (typeof navigator === 'undefined' || !navigator.canShare) return false;
    const probe = new File([new Blob(['test'], { type: 'application/pdf' })], 'probe.pdf', {
      type: 'application/pdf',
    });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/**
 * The stationery a document prints on.
 *
 * Most formats are A4 sheets. A thermal-roll receipt is not: it is a fixed-width
 * strip of continuous paper with no page height at all — the printer just feeds
 * until the document ends. `heightMm: 'auto'` says exactly that, and the page is
 * cut to whatever the content measures.
 */
export interface InvoicePaper {
  widthMm: number;
  /** Fixed sheet height, or 'auto' to grow the page to fit the content. */
  heightMm: number | 'auto';
  marginMm: number;
  /**
   * Apply the `print-compact` padding scale while rasterising. The rules behind
   * it are tuned to A4 in millimetres, so a narrow roll — where 2mm is a far
   * bigger share of the width — is rendered at its own screen padding instead.
   */
  compact: boolean;
}

export const A4_PAPER: InvoicePaper = { widthMm: 210, heightMm: 297, marginMm: 8, compact: true };

/** 80mm thermal till roll, the size retail counters print receipts on. */
export const ROLL_80MM_PAPER: InvoicePaper = { widthMm: 80, heightMm: 'auto', marginMm: 3, compact: false };

const MM_PER_INCH = 25.4;
const CSS_DPI = 96;

/**
 * Render resolution. Each PDF page is a picture of the invoice, so this is what
 * decides how far it can be zoomed before text goes soft: 4× CSS pixels is
 * ~384 dpi on A4 — print-shop quality, crisp at several hundred percent zoom.
 * (It used to be 2× JPEG, ~190 dpi with JPEG ringing round every glyph, which
 * blurred as soon as anyone zoomed in.)
 */
const TARGET_SCALE = 4;
/**
 * Hard ceiling on one canvas's pixel count. iOS Safari refuses canvases above
 * ~16.7M pixels and returns a blank one instead, so an unusually tall page
 * steps the scale down rather than exporting white.
 */
const MAX_CANVAS_PIXELS = 16_000_000;

/** How long to wait for a stylesheet the clone has to fetch itself. */
const STYLESHEET_WAIT_MS = 5000;

/**
 * Make sure the document html2canvas renders from actually has the app's CSS.
 *
 * html2canvas copies the page into a hidden iframe and draws from THAT copy.
 * `<style>` tags travel as text, but a `<link rel="stylesheet">` is just a URL
 * the iframe must download again — and html2canvas only waits for fonts and
 * images, never stylesheets. In dev Vite injects CSS as `<style>` so it always
 * works; the production build serves `/assets/index-*.css` via `<link>`, so on
 * a slow network, a cold cache or the installed app the copy was often drawn
 * before its CSS arrived: a bare, unstyled "Bill of Supply" with a page-sized
 * QR code.
 *
 * The fix removes the network from the picture: every linked sheet is swapped
 * for an inline `<style>` holding the rules this page has already parsed. A
 * sheet whose rules can't be read (cross-origin) is left as a link and waited
 * on instead.
 */
async function inlineStylesheets(clonedDoc: Document): Promise<void> {
  const loaded = new Map<string, CSSStyleSheet>();
  for (const sheet of Array.from(document.styleSheets)) {
    if (sheet.href) loaded.set(sheet.href, sheet);
  }

  const links = Array.from(
    clonedDoc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]'),
  );
  const pending: Promise<void>[] = [];

  for (const link of links) {
    const source = loaded.get(link.href);
    let cssText: string | null = null;
    if (source) {
      try {
        cssText = Array.from(source.cssRules, (rule) => rule.cssText).join('\n');
      } catch {
        cssText = null; // cross-origin sheet — rules aren't readable
      }
    }

    if (cssText !== null) {
      const style = clonedDoc.createElement('style');
      if (link.media) style.media = link.media;
      style.textContent = cssText;
      link.replaceWith(style);
      continue;
    }

    if (!link.sheet) {
      pending.push(
        new Promise<void>((resolve) => {
          const done = () => resolve();
          link.addEventListener('load', done, { once: true });
          link.addEventListener('error', done, { once: true });
          setTimeout(done, STYLESHEET_WAIT_MS);
        }),
      );
    }
  }

  await Promise.all(pending);
  if (clonedDoc.fonts?.ready) await clonedDoc.fonts.ready;
}

/**
 * Clone one page into an off-screen holder forced to the paper's pixel width.
 *
 * The export must always match the full desktop layout regardless of the
 * device's screen width — otherwise a phone captures the document at its
 * narrow on-screen size and the result comes out distorted.
 */
function mountPageClone(page: HTMLElement, paper: InvoicePaper, renderWidthPx: number) {
  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;left:-10000px;top:0;width:${renderWidthPx}px;background:#ffffff;z-index:-1;`;
  const clone = page.cloneNode(true) as HTMLElement;
  clone.style.width = `${renderWidthPx}px`;
  clone.style.maxWidth = 'none';
  clone.style.margin = '0';
  // Render with the paper padding scale rather than the screen one. Without
  // this the copy lays out tall and narrow, and fitting it to the sheet shrinks
  // it to ~80% width with wide empty margins. The rules are keyed on a class
  // (not `@media print`) precisely so they can be applied here.
  if (paper.compact) clone.classList.add('print-compact');
  // `printFit` may have left an inline fit-to-sheet zoom on the source page,
  // and `usePreviewFit` leaves a scale transform plus the negative margins that
  // collapse its layout box. cloneNode copies all of it — a preview scaled to
  // 0.4 for a phone would export at 0.4, a quarter-size document in the corner
  // of the sheet. This export does its own fitting at the full paper width, so
  // both have to go. The negative margins are covered by `margin = '0'` above.
  clone.style.zoom = '1';
  clone.style.transform = 'none';
  holder.appendChild(clone);
  document.body.appendChild(holder);
  return { holder, clone, remove: () => holder.remove() };
}

/**
 * Fit a copy of `wPx` × `hPx` onto the paper. On continuous paper each copy
 * gets its own page height; a sheet keeps its fixed size and the copy is fitted
 * inside it, preserving aspect ratio.
 */
function fitToPaper(paper: InvoicePaper, wPx: number, hPx: number) {
  const contentWmm = paper.widthMm - paper.marginMm * 2;
  if (paper.heightMm !== 'auto') {
    const maxH = paper.heightMm - paper.marginMm * 2;
    let w = contentWmm;
    let h = (hPx * w) / wPx;
    if (h > maxH) {
      h = maxH;
      w = (wPx * h) / hPx;
    }
    return { pageW: paper.widthMm, pageH: paper.heightMm, w, h };
  }
  const w = contentWmm;
  const h = (hPx * w) / wPx;
  // jsPDF flips a page whose height is under its width when the orientation is
  // portrait, which would lay a very short receipt on its side.
  const pageH = Math.max(h + paper.marginMm * 2, paper.widthMm + 1);
  return { pageW: paper.widthMm, pageH, w, h };
}

/**
 * Build the PDF for the given "page" elements, one copy per PDF page.
 *
 * The primary path writes a VECTOR PDF — real text and lines, sharp at any
 * zoom, selectable, built on the device with no network (see vectorPdf.ts).
 * If that throws for any reason the image-based renderer is used instead, so
 * the user always gets a PDF.
 */
export async function generateInvoicePdfBlob(
  pages: HTMLElement[],
  paper: InvoicePaper = A4_PAPER,
): Promise<Blob> {
  try {
    return await generateVectorPdfBlob(pages, paper);
  } catch (err) {
    console.warn('Vector PDF failed, falling back to image PDF', err);
    return generateRasterPdfBlob(pages, paper);
  }
}

async function generateVectorPdfBlob(pages: HTMLElement[], paper: InvoicePaper): Promise<Blob> {
  const [{ jsPDF }, { drawElementAsVector }] = await Promise.all([
    import('jspdf'),
    import('./vectorPdf'),
  ]);
  if (!pages.length) throw new Error('Nothing to render');
  if (document.fonts?.ready) await document.fonts.ready;

  const renderWidthPx = Math.round((paper.widthMm / MM_PER_INCH) * CSS_DPI);
  let pdf: InstanceType<typeof jsPDF> | null = null;

  for (const page of pages) {
    const { clone, remove } = mountPageClone(page, paper, renderWidthPx);
    try {
      const r = clone.getBoundingClientRect();
      const wPx = r.width || renderWidthPx;
      const hPx = Math.max(r.height, clone.scrollHeight, 1);
      const { pageW, pageH, w } = fitToPaper(paper, wPx, hPx);
      if (!pdf) {
        pdf = new jsPDF({ compress: true, unit: 'mm', format: [pageW, pageH], orientation: 'portrait' });
      } else {
        pdf.addPage([pageW, pageH], 'portrait');
      }
      await drawElementAsVector(pdf, clone, {
        originX: r.left,
        originY: r.top,
        offsetXmm: (pageW - w) / 2,
        offsetYmm: paper.marginMm,
        k: w / wPx,
      });
    } finally {
      remove();
    }
  }

  return pdf!.output('blob');
}

/** The image-based renderer — kept as the fallback for the vector path. */
async function generateRasterPdfBlob(pages: HTMLElement[], paper: InvoicePaper): Promise<Blob> {
  // html2canvas-pro (not the original html2canvas) because this app uses
  // Tailwind v4, whose CSS uses oklch()/color-mix() colours that the original
  // html2canvas can't parse — it throws and no PDF is produced.
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas-pro'),
    import('jspdf'),
  ]);

  const renderWidthPx = Math.round((paper.widthMm / MM_PER_INCH) * CSS_DPI); // 794px at A4

  // Rasterise everything BEFORE opening the PDF: on continuous paper the page
  // size is derived from the content, so it isn't known until the copy is drawn.
  const shots: Array<{ data: string; wPx: number; hPx: number }> = [];

  for (const page of pages) {
    const { clone, remove } = mountPageClone(page, paper, renderWidthPx);
    try {
      const heightPx = Math.max(clone.scrollHeight, clone.offsetHeight, 1);
      const scale = Math.max(
        1,
        Math.min(TARGET_SCALE, Math.sqrt(MAX_CANVAS_PIXELS / (renderWidthPx * heightPx))),
      );
      const canvas = await html2canvas(clone, {
        scale,
        useCORS: true,
        backgroundColor: '#ffffff',
        width: renderWidthPx,
        windowWidth: renderWidthPx,
        logging: false,
        onclone: inlineStylesheets,
      });
      // PNG, not JPEG: JPEG smears the hard black-on-white edges of text.
      shots.push({ data: canvas.toDataURL('image/png'), wPx: canvas.width, hPx: canvas.height });
      // Free the bitmap now — several 4× pages at once can exhaust a phone.
      canvas.width = 0;
      canvas.height = 0;
    } finally {
      remove();
    }
  }

  if (!shots.length) {
    throw new Error('Nothing to render');
  }

  const first = fitToPaper(paper, shots[0].wPx, shots[0].hPx);
  const pdf = new jsPDF({
    compress: true,
    unit: 'mm',
    format: [first.pageW, first.pageH],
    orientation: 'portrait',
  });

  shots.forEach((shot, index) => {
    const { pageW, pageH, w, h } = fitToPaper(paper, shot.wPx, shot.hPx);
    if (index > 0) pdf.addPage([pageW, pageH], 'portrait');
    pdf.addImage(shot.data, 'PNG', (pageW - w) / 2, paper.marginMm, w, h, undefined, 'FAST');
  });

  return pdf.output('blob');
}

// Print by handing the browser a PDF that is already fitted to A4, instead of
// calling window.print() on the live DOM.
//
// The DOM path needs Chrome to paginate an absolutely-positioned, visibility-
// hacked subtree against `@page` while honouring a `zoom` scale — and it kept
// breaking each copy onto a second sheet. A pre-fitted PDF removes pagination
// from the equation: the page count is decided by jsPDF, not the print engine.
//
// Chrome/Edge print a PDF in a hidden iframe happily. Anything that can't
// (notably Firefox, which won't print a cross-document PDF frame) falls back to
// opening the PDF in a tab so the user can print it from the viewer.
export async function printPdfBlob(blob: Blob): Promise<'printed' | 'opened'> {
  const url = URL.createObjectURL(blob);

  const printed = await new Promise<boolean>((resolve) => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    // If the frame never loads or the viewer refuses to print, don't leave the
    // user staring at nothing — fall through to the tab.
    const timer = window.setTimeout(() => resolve(false), 4000);

    frame.onload = () => {
      try {
        const win = frame.contentWindow;
        if (!win) throw new Error('no frame window');
        win.focus();
        win.print();
        window.clearTimeout(timer);
        resolve(true);
      } catch {
        window.clearTimeout(timer);
        resolve(false);
      }
    };
    frame.onerror = () => {
      window.clearTimeout(timer);
      resolve(false);
    };

    frame.src = url;
    document.body.appendChild(frame);

    // The iframe must outlive this call — removing it cancels the print dialog.
    // Chrome keeps the dialog tied to the frame, so it's cleaned up on unload.
    window.addEventListener(
      'beforeunload',
      () => {
        frame.remove();
        URL.revokeObjectURL(url);
      },
      { once: true }
    );
  });

  if (printed) return 'printed';

  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'opened';
}

// Share the PDF via the native share sheet; fall back to a plain download when
// file sharing is unavailable (most desktop browsers). Returns how it was
// handled so callers can decide on follow-up UI.
export async function sharePdf(
  blob: Blob,
  fileName: string,
  shareText?: string,
  shareTitle?: string
): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const file = new File([blob], fileName, { type: 'application/pdf' });

  if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: shareTitle, text: shareText });
      return 'shared';
    } catch (err) {
      // User dismissed the share sheet — treat as done, don't also download.
      if ((err as { name?: string })?.name === 'AbortError') return 'cancelled';
      // Any other failure falls through to the download path below.
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
