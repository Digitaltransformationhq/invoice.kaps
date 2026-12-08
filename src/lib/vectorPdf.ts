// Vector PDF output: draw an already-laid-out DOM subtree into jsPDF as real
// text, rules and boxes instead of a screenshot.
//
// The browser has already done the hard part — every invoice format is laid
// out on screen, so each word, border and image has an exact position. This
// walks the rendered element, reads those positions back
// (getBoundingClientRect / Range.getClientRects) together with the computed
// styles, and replays them as PDF drawing operators. The result:
//  - text stays razor sharp at any zoom, and is selectable / searchable,
//    exactly like a PDF exported from Tally;
//  - it matches the on-screen preview, because it IS the preview's layout —
//    no format has to be re-implemented in PDF code;
//  - it is fast and fully offline: no rasterising a 4× canvas, no network.
//
// Fonts: the formats are set in Arial / Courier New, whose metrics match the
// PDF built-in Helvetica / Courier, so no font has to be embedded. Each word
// is still placed at its measured x and stretched to its measured width, so
// alignment holds even where a font differs. "₹" is not in the built-in
// fonts' character set, so it is drawn as vector strokes; any other character
// they can't encode (e.g. Gujarati or Devanagari names) is drawn as a small
// high-resolution image of just that word.

import type { jsPDF } from 'jspdf';

/** Where the element lands on the PDF page: page-mm = offset + (px - origin) × k. */
export interface VectorPlacement {
  originX: number;
  originY: number;
  offsetXmm: number;
  offsetYmm: number;
  /** Millimetres per CSS pixel. */
  k: number;
}

type RGBA = [number, number, number, number];
interface Box { left: number; top: number; right: number; bottom: number }

interface FillOp { box: Box; color: RGBA; radius: number }
interface BorderOp {
  box: Box;
  side: 'top' | 'right' | 'bottom' | 'left';
  width: number;
  color: RGBA;
  dashed: boolean;
}
interface RoundBorderOp { box: Box; width: number; color: RGBA; radius: number }
interface ImageOp { el: HTMLImageElement | HTMLCanvasElement | SVGSVGElement; box: Box; fit: string }
interface TextOp {
  kind: 'text' | 'rupee' | 'raster';
  str: string;
  box: Box;
  family: 'helvetica' | 'courier' | 'times';
  style: 'normal' | 'bold' | 'italic' | 'bolditalic';
  sizePx: number;
  cssFont: string;
  cssColor: string;
  color: RGBA;
  underline: boolean;
}

// ---------------------------------------------------------------- colours --

let colorCtx: CanvasRenderingContext2D | null = null;
const colorCache = new Map<string, RGBA | null>();

/**
 * Any CSS colour → RGBA. Tailwind v4 emits oklch()/color-mix(), so anything
 * that isn't plain rgb() is resolved by letting a 1×1 canvas paint it.
 */
function parseColor(css: string): RGBA | null {
  if (!css || css === 'transparent') return null;
  const cached = colorCache.get(css);
  if (cached !== undefined) return cached;

  let out: RGBA | null = null;
  const m = /^rgba?\(([^)]+)\)$/.exec(css.trim());
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    if (parts.length >= 3) out = [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  if (!out) {
    if (!colorCtx) {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      colorCtx = c.getContext('2d', { willReadFrequently: true });
    }
    if (colorCtx) {
      colorCtx.clearRect(0, 0, 1, 1);
      colorCtx.fillStyle = '#000';
      colorCtx.fillStyle = css;
      colorCtx.fillRect(0, 0, 1, 1);
      const d = colorCtx.getImageData(0, 0, 1, 1).data;
      out = [d[0], d[1], d[2], d[3] / 255];
    }
  }
  if (out && out[3] <= 0.01) out = null;
  colorCache.set(css, out);
  return out;
}

/** Documents print on white, so translucency is flattened onto white. */
function onWhite([r, g, b, a]: RGBA): [number, number, number] {
  return [r * a + 255 * (1 - a), g * a + 255 * (1 - a), b * a + 255 * (1 - a)].map(Math.round) as [
    number,
    number,
    number,
  ];
}

// ------------------------------------------------------------------ fonts --

const baselineCache = new Map<string, number>();

/** Where the baseline sits inside a text box, as a fraction of its height. */
function baselineRatio(cssFont: string): number {
  const cached = baselineCache.get(cssFont);
  if (cached !== undefined) return cached;
  let ratio = 0.81; // Arial
  const ctx = document.createElement('canvas').getContext('2d');
  if (ctx) {
    ctx.font = cssFont;
    const m = ctx.measureText('Hg');
    const a = m.fontBoundingBoxAscent;
    const d = m.fontBoundingBoxDescent;
    if (a && d && a + d > 0) ratio = a / (a + d);
  }
  baselineCache.set(cssFont, ratio);
  return ratio;
}

function pdfFamily(cssFamily: string): TextOp['family'] {
  const f = cssFamily.toLowerCase();
  if (/courier|mono/.test(f)) return 'courier';
  if (/times|georgia|(^|[\s,'"])serif/.test(f) && !/sans-serif/.test(f.split(',')[0])) return 'times';
  return 'helvetica';
}

function pdfStyle(cs: CSSStyleDeclaration): TextOp['style'] {
  const bold = (parseInt(cs.fontWeight, 10) || 400) >= 600;
  const italic = cs.fontStyle === 'italic' || cs.fontStyle.startsWith('oblique');
  return bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal';
}

// Typographic punctuation the built-in fonts may not encode, folded to ASCII.
const FOLD: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"',
  '–': '-', '—': '-', '−': '-', '…': '...', '•': '·',
  ' ': ' ', ' ': ' ', ' ': ' ',
};

function classify(ch: string): TextOp['kind'] {
  if (ch === '₹') return 'rupee';
  if (FOLD[ch] !== undefined) return 'text';
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x20 && c <= 0x7e) || (c >= 0xa1 && c <= 0xff) ? 'text' : 'raster';
}

function foldText(s: string): string {
  return s.replace(/[‘’‚“”„–—−…•   ]/g, (c) => FOLD[c]);
}

function applyTransform(s: string, transform: string, atWordStart: boolean): string {
  if (transform === 'uppercase') return s.toUpperCase();
  if (transform === 'lowercase') return s.toLowerCase();
  if (transform === 'capitalize' && atWordStart) return s.charAt(0).toUpperCase() + s.slice(1);
  return s;
}

// ------------------------------------------------------------------ walk --

function toBox(r: DOMRect): Box {
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

function intersect(a: Box | null, b: Box): Box {
  if (!a) return b;
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

function inside(clip: Box | null, b: Box): boolean {
  if (!clip) return true;
  const cx = (b.left + b.right) / 2;
  const cy = (b.top + b.bottom) / 2;
  return cx >= clip.left - 0.5 && cx <= clip.right + 0.5 && cy >= clip.top - 0.5 && cy <= clip.bottom + 0.5;
}

interface Ops {
  fills: FillOp[];
  borders: BorderOp[];
  roundBorders: RoundBorderOp[];
  images: ImageOp[];
  texts: TextOp[];
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

function collectBox(cs: CSSStyleDeclaration, box: Box, ops: Ops) {
  const radius = parseFloat(cs.borderTopLeftRadius) || 0;
  const bg = parseColor(cs.backgroundColor);
  if (bg) ops.fills.push({ box, color: bg, radius });

  const sides = SIDES.map((side) => {
    const width = parseFloat(cs.getPropertyValue(`border-${side}-width`)) || 0;
    const style = cs.getPropertyValue(`border-${side}-style`);
    const color = parseColor(cs.getPropertyValue(`border-${side}-color`));
    return { side, width, style, color };
  });

  const drawn = sides.filter((s) => s.width > 0 && s.color && s.style !== 'none' && s.style !== 'hidden');
  if (!drawn.length) return;

  // A rounded box with one uniform border is stroked as a single shape.
  if (
    radius > 0 &&
    drawn.length === 4 &&
    drawn.every((s) => s.width === drawn[0].width && s.color!.join() === drawn[0].color!.join())
  ) {
    ops.roundBorders.push({ box, width: drawn[0].width, color: drawn[0].color!, radius });
    return;
  }
  for (const s of drawn) {
    ops.borders.push({
      box,
      side: s.side,
      width: s.width,
      color: s.color!,
      dashed: s.style === 'dashed' || s.style === 'dotted',
    });
  }
}

/** The img's content box (inside border + padding). */
function contentBox(box: Box, cs: CSSStyleDeclaration): Box {
  const n = (p: string) => parseFloat(cs.getPropertyValue(p)) || 0;
  return {
    left: box.left + n('border-left-width') + n('padding-left'),
    top: box.top + n('border-top-width') + n('padding-top'),
    right: box.right - n('border-right-width') - n('padding-right'),
    bottom: box.bottom - n('border-bottom-width') - n('padding-bottom'),
  };
}

function collectText(node: Text, cs: CSSStyleDeclaration, clip: Box | null, ops: Ops) {
  const text = node.data;
  if (!text.trim()) return;
  const color = parseColor(cs.color);
  if (!color) return;

  const base = {
    family: pdfFamily(cs.fontFamily),
    style: pdfStyle(cs),
    sizePx: parseFloat(cs.fontSize) || 12,
    cssFont: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
    cssColor: cs.color,
    color,
    underline: cs.textDecorationLine.includes('underline'),
  };
  const transform = cs.textTransform;
  const range = document.createRange();

  const push = (kind: TextOp['kind'], start: number, end: number, wordStart: number) => {
    range.setStart(node, start);
    range.setEnd(node, end);
    const rects = range.getClientRects();
    if (rects.length === 0) return;
    if (rects.length > 1 && end - start > 1) {
      // The run wraps across lines (a long unbroken string) — place each
      // character on its own instead.
      for (let i = start; i < end; ) {
        const step = (text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
        push(kind, i, i + step, wordStart);
        i += step;
      }
      return;
    }
    const r = rects[0];
    if (r.width <= 0 || r.height <= 0) return;
    const box = toBox(r);
    if (!inside(clip, box)) return;
    const raw = applyTransform(text.slice(start, end), transform, start === wordStart);
    ops.texts.push({ ...base, kind, str: kind === 'text' ? foldText(raw) : raw, box });
  };

  const firstOp = ops.texts.length;
  const words = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = words.exec(text))) {
    const wordStart = m.index;
    const wordEnd = m.index + m[0].length;
    let runStart = wordStart;
    let runKind: TextOp['kind'] | null = null;
    for (let i = wordStart; i < wordEnd; ) {
      const ch = String.fromCodePoint(text.codePointAt(i) ?? 0);
      const kind = classify(ch);
      if (runKind !== null && (kind !== runKind || kind === 'rupee')) {
        push(runKind, runStart, i, wordStart);
        runStart = i;
      }
      runKind = kind;
      i += ch.length;
    }
    if (runKind !== null) push(runKind, runStart, wordEnd, wordStart);
  }
  range.detach();

  // Join the words of each line back into one run with real spaces. Placed
  // word by word, copy/paste and search read "TaxInvoice" — PDF readers only
  // see a word gap where there is a space character.
  const own = ops.texts.splice(firstOp);
  for (const op of own) {
    const prev = ops.texts.length > firstOp ? ops.texts[ops.texts.length - 1] : null;
    const sameLine =
      prev &&
      prev.kind === 'text' &&
      op.kind === 'text' &&
      Math.abs(prev.box.top - op.box.top) < 0.5 &&
      Math.abs(prev.box.bottom - op.box.bottom) < 0.5 &&
      op.box.left >= prev.box.right - 0.5;
    if (sameLine) {
      prev.str += (op.box.left - prev.box.right > 0.5 ? ' ' : '') + op.str;
      prev.box = { ...prev.box, right: op.box.right };
    } else {
      ops.texts.push(op);
    }
  }
}

function walk(el: Element, clip: Box | null, ops: Ops) {
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || parseFloat(cs.opacity) === 0) return;
  const visible = cs.visibility !== 'hidden' && cs.visibility !== 'collapse';
  const box = toBox(el.getBoundingClientRect());
  const hasArea = box.right - box.left > 0 && box.bottom - box.top > 0;

  if (visible && hasArea && inside(clip, box)) {
    collectBox(cs, box, ops);
    if (el instanceof HTMLImageElement || el instanceof HTMLCanvasElement || el instanceof SVGSVGElement) {
      ops.images.push({ el, box: contentBox(box, cs), fit: cs.objectFit });
    }
  }
  if (el instanceof HTMLImageElement || el instanceof HTMLCanvasElement || el instanceof SVGSVGElement) return;

  const childClip = cs.overflowX !== 'visible' || cs.overflowY !== 'visible' ? intersect(clip, box) : clip;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (visible) collectText(child as Text, cs, childClip, ops);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      walk(child as Element, childClip, ops);
    }
  }
}

// ----------------------------------------------------------------- images --

interface LoadedImage { data: string; format: 'PNG' | 'JPEG'; w: number; h: number; alias: string }
const imageCache = new Map<string, Promise<LoadedImage | null>>();
let aliasSeq = 0;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Draw to a canvas no bigger than ~4× its printed size and encode as PNG. */
function encodeViaCanvas(img: CanvasImageSource, w: number, h: number, maxW: number): LoadedImage | null {
  const scale = Math.min(1, maxW / w);
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, cw, ch);
  return { data: canvas.toDataURL('image/png'), format: 'PNG', w: cw, h: ch, alias: `vimg${aliasSeq++}` };
}

async function resolveImage(op: ImageOp, printedWpx: number): Promise<LoadedImage | null> {
  const maxW = Math.max(64, Math.round(printedWpx * 4));
  const el = op.el;

  if (el instanceof HTMLCanvasElement) {
    return { data: el.toDataURL('image/png'), format: 'PNG', w: el.width, h: el.height, alias: `vimg${aliasSeq++}` };
  }

  if (el instanceof SVGSVGElement) {
    const w = op.box.right - op.box.left;
    const h = op.box.bottom - op.box.top;
    const copy = el.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('width', String(w));
    copy.setAttribute('height', String(h));
    if (!copy.getAttribute('xmlns')) copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }));
    try {
      const img = await loadImage(url);
      return encodeViaCanvas(img, w * 4, h * 4, w * 4);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const src = el.currentSrc || el.src;
  if (!src) return null;
  const key = `${src}@${maxW}`;
  let pending = imageCache.get(key);
  if (!pending) {
    pending = (async () => {
      // A small PNG/JPEG data URL goes in as-is — no re-encode, no quality loss.
      const direct = /^data:image\/(png|jpe?g);base64,/i.exec(src);
      if (direct && el.naturalWidth > 0 && el.naturalWidth <= maxW * 1.5) {
        return {
          data: src,
          format: direct[1].toLowerCase() === 'png' ? 'PNG' : 'JPEG',
          w: el.naturalWidth,
          h: el.naturalHeight,
          alias: `vimg${aliasSeq++}`,
        } as LoadedImage;
      }
      try {
        await el.decode().catch(() => undefined);
        return encodeViaCanvas(el, el.naturalWidth, el.naturalHeight, maxW);
      } catch {
        // Cross-origin image without CORS taints the canvas — fetch the bytes.
        try {
          const blob = await (await fetch(src, { mode: 'cors' })).blob();
          const img = await loadImage(await blobToDataUrl(blob));
          return encodeViaCanvas(img, img.naturalWidth, img.naturalHeight, maxW);
        } catch {
          return null;
        }
      }
    })();
    imageCache.set(key, pending);
  }
  return pending;
}

/** object-fit: where the image actually sits inside its box. */
function fitBox(box: Box, iw: number, ih: number, fit: string): Box {
  const bw = box.right - box.left;
  const bh = box.bottom - box.top;
  if (!(fit === 'contain' || fit === 'scale-down') || iw <= 0 || ih <= 0) return box;
  let w = bw;
  let h = (ih * bw) / iw;
  if (h > bh) {
    h = bh;
    w = (iw * bh) / ih;
  }
  if (fit === 'scale-down' && w > iw) {
    w = iw;
    h = ih;
  }
  const left = box.left + (bw - w) / 2;
  const top = box.top + (bh - h) / 2;
  return { left, top, right: left + w, bottom: top + h };
}

// ------------------------------------------------------------------ draw --

/**
 * The Indian Rupee sign as strokes, laid into the slot the browser measured for
 * it. Geometry is in em, baseline at 0, y growing downward.
 */
function drawRupee(pdf: jsPDF, op: TextOp, x0: number, baseline: number, emMm: number, widthMm: number) {
  // Designed on a 0.556em advance (a digit's width), stretched to the slot.
  const scaleX = widthMm / 0.556;
  const X = (x: number) => x0 + x * scaleX;
  const Y = (y: number) => baseline + y * emMm;
  const [r, g, b] = onWhite(op.color);
  pdf.setDrawColor(r, g, b);
  pdf.setLineWidth(emMm * (op.style.includes('bold') ? 0.1 : 0.068));
  pdf.setLineCap('butt');
  pdf.setLineJoin('miter');

  pdf.line(X(0.06), Y(-0.7), X(0.5), Y(-0.7));
  pdf.line(X(0.06), Y(-0.555), X(0.5), Y(-0.555));
  // Bowl: from the top bar, round the right, back to the left at the waist.
  const sx0 = X(0.17);
  const sy0 = Y(-0.7);
  pdf.lines(
    [
      [X(0.41) - sx0, 0, X(0.41) - sx0, Y(-0.41) - sy0, 0, Y(-0.41) - sy0],
      [X(0.06) - X(0.17), 0],
    ],
    sx0,
    sy0,
    [1, 1],
    'S',
    false,
  );
  pdf.line(X(0.13), Y(-0.41), X(0.45), Y(0));
}

function rasterWord(pdf: jsPDF, op: TextOp, ratio: number, X: (n: number) => number, Y: (n: number) => number, k: number) {
  const w = op.box.right - op.box.left;
  const h = op.box.bottom - op.box.top;
  const S = 6;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w * S));
  canvas.height = Math.max(1, Math.ceil(h * S));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(S, S);
  ctx.font = op.cssFont;
  ctx.fillStyle = op.cssColor;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(op.str, 0, h * ratio);
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', X(op.box.left), Y(op.box.top), w * k, h * k, undefined, 'FAST');
}

/**
 * Draw `root` (already in the document and laid out) onto the current PDF page.
 */
export async function drawElementAsVector(pdf: jsPDF, root: HTMLElement, at: VectorPlacement): Promise<void> {
  const { k } = at;
  const X = (px: number) => at.offsetXmm + (px - at.originX) * k;
  const Y = (px: number) => at.offsetYmm + (px - at.originY) * k;

  const ops: Ops = { fills: [], borders: [], roundBorders: [], images: [], texts: [] };
  walk(root, null, ops);

  // Load images up front (in parallel) so drawing below is synchronous.
  const loaded = await Promise.all(
    ops.images.map((op) => resolveImage(op, op.box.right - op.box.left).catch(() => null)),
  );

  // 1. Backgrounds, in tree order so nested fills land on top of their parents.
  for (const f of ops.fills) {
    const [r, g, b] = onWhite(f.color);
    pdf.setFillColor(r, g, b);
    const x = X(f.box.left);
    const y = Y(f.box.top);
    const w = (f.box.right - f.box.left) * k;
    const h = (f.box.bottom - f.box.top) * k;
    if (f.radius > 0) {
      const rr = Math.min(f.radius * k, w / 2, h / 2);
      pdf.roundedRect(x, y, w, h, rr, rr, 'F');
    } else {
      pdf.rect(x, y, w, h, 'F');
    }
  }

  // 2. Rules. Drawn as thin filled rectangles laid inside the box edge, which
  // is exactly where CSS paints a border.
  for (const bo of ops.borders) {
    const [r, g, b] = onWhite(bo.color);
    const { box } = bo;
    const bw = bo.width;
    let rect: [number, number, number, number];
    switch (bo.side) {
      case 'top': rect = [box.left, box.top, box.right - box.left, bw]; break;
      case 'bottom': rect = [box.left, box.bottom - bw, box.right - box.left, bw]; break;
      case 'left': rect = [box.left, box.top, bw, box.bottom - box.top]; break;
      default: rect = [box.right - bw, box.top, bw, box.bottom - box.top];
    }
    if (bo.dashed) {
      pdf.setDrawColor(r, g, b);
      pdf.setLineWidth(bw * k);
      pdf.setLineDashPattern([bw * k * 3, bw * k * 2], 0);
      const horizontal = bo.side === 'top' || bo.side === 'bottom';
      const cx = rect[0] + rect[2] / 2;
      const cy = rect[1] + rect[3] / 2;
      if (horizontal) pdf.line(X(rect[0]), Y(cy), X(rect[0] + rect[2]), Y(cy));
      else pdf.line(X(cx), Y(rect[1]), X(cx), Y(rect[1] + rect[3]));
      pdf.setLineDashPattern([], 0);
    } else {
      pdf.setFillColor(r, g, b);
      pdf.rect(X(rect[0]), Y(rect[1]), rect[2] * k, rect[3] * k, 'F');
    }
  }
  for (const rb of ops.roundBorders) {
    const [r, g, b] = onWhite(rb.color);
    pdf.setDrawColor(r, g, b);
    pdf.setLineWidth(rb.width * k);
    const inset = rb.width / 2;
    const w = (rb.box.right - rb.box.left - rb.width) * k;
    const h = (rb.box.bottom - rb.box.top - rb.width) * k;
    const rr = Math.min(Math.max(rb.radius - inset, 0) * k, w / 2, h / 2);
    pdf.roundedRect(X(rb.box.left + inset), Y(rb.box.top + inset), w, h, rr, rr, 'S');
  }

  // 3. Images (logo, QR, signature, stamp).
  ops.images.forEach((op, i) => {
    const img = loaded[i];
    if (!img) return;
    const b = fitBox(op.box, img.w, img.h, op.fit);
    const w = (b.right - b.left) * k;
    const h = (b.bottom - b.top) * k;
    if (w <= 0 || h <= 0) return;
    pdf.addImage(img.data, img.format, X(b.left), Y(b.top), w, h, img.alias, 'FAST');
  });

  // 4. Text, each run at its measured position and width.
  const PT_PER_MM = 72 / 25.4;
  for (const op of ops.texts) {
    const ratio = baselineRatio(op.cssFont);
    const h = op.box.bottom - op.box.top;
    const x = X(op.box.left);
    const baseline = Y(op.box.top + h * ratio);
    const widthMm = (op.box.right - op.box.left) * k;
    const emMm = op.sizePx * k;

    if (op.kind === 'rupee') {
      drawRupee(pdf, op, x, baseline, emMm, widthMm);
      continue;
    }
    if (op.kind === 'raster') {
      rasterWord(pdf, op, ratio, X, Y, k);
      continue;
    }

    const [r, g, b] = onWhite(op.color);
    pdf.setFont(op.family, op.style);
    pdf.setFontSize(emMm * PT_PER_MM);
    pdf.setTextColor(r, g, b);
    const natural = pdf.getTextWidth(op.str);
    const horizontalScale = natural > 0 ? Math.min(2, Math.max(0.5, widthMm / natural)) : 1;
    pdf.text(op.str, x, baseline, { baseline: 'alphabetic', horizontalScale });

    if (op.underline) {
      pdf.setFillColor(r, g, b);
      pdf.rect(x, baseline + emMm * 0.1, widthMm, Math.max(emMm * 0.06, 0.1), 'F');
    }
  }
}
