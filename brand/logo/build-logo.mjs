// GSTInvoice Pro — Origami G logo kit generator
import fs from 'node:fs';
import path from 'node:path';
import opentype from 'opentype.js';
import { Resvg } from '@resvg/resvg-js';
import pngToIco from 'png-to-ico';

const OUT = process.argv[2];
const PNG = path.join(OUT, 'png');
fs.mkdirSync(PNG, { recursive: true });

// ---------- Brand colours ----------
const C = {
  violet: '#7C3AED', violetDeep: '#4C1D95', violetShade: '#361070',
  orange: '#FF7A1A', orangeShade: '#C2410C',
  navy: '#1F1B47', lilac: '#F1EDFD', ink: '#120F2B',
  slabV: '#2A0F5E', slabO: '#8A3205', crease: '#9461F5',
};

// ---------- Geometry (96-unit grid, one paper strip folded at 45°) ----------
const P = {
  // front face: torn top strip + fold, and the bottom strip with both folds
  front: [
    [[64,64],[412,64],[390,82],[410,100],[386,122],[406,142],[392,160],[160,160]],
    [[64,448],[160,352],[352,352],[448,448]],
  ],
  // back face: left strip with both folds, right strip with bottom fold
  back: [
    [[64,64],[160,160],[160,352],[64,448]],
    [[352,240],[448,240],[448,448],[352,352]],
  ],
  backShade: [[[352,304],[448,304],[448,322],[352,322]]],          // bar casts onto right strip
  orange: [
    [[256,208],[544,208],[544,304],[256,304]],                     // ₹ middle bar, crossing the G
    [[280,448],[400,448],[512,560],[392,560]],                     // ₹ slant at 45°, out from under the G
  ],
  orangeShade: [[[280,448],[400,448],[416,464],[296,464]]],       // G casts onto slant
};
const creases = [[[64,64],[160,160]], [[64,448],[160,352]], [[352,352],[448,448]]];

const d = polys => polys.map(p => 'M' + p.map(q => q.join(' ')).join('L') + 'Z').join('');

function markLayers(pal, { creaseLines = false, depth = null } = {}) {
  // depth = { v, colV, colO }: real paper thickness, layered so the ₹ slant tucks UNDER the G and the bar lies ON TOP
  const ex = depth ? (pts => hull(pts.concat(pts.map(([x,y]) => [x+depth.v[0], y+depth.v[1]])))) : null;
  let s = '';
  if (depth) s += `<path fill="${depth.colO}" d="${d([ex(P.orange[1])])}"/>`;
  s += `<path fill="${pal.orange}" d="${d([P.orange[1]])}"/><path fill="${pal.orangeShade}" d="${d(P.orangeShade)}"/>`;
  if (depth) s += `<path fill="${depth.colV}" d="${d([...convexFront, ...P.back].map(ex))}"/>`;
  s += `<path fill="${pal.back}" d="${d(P.back)}"/>`
    + `<path fill="${pal.backShade}" d="${d(P.backShade)}"/>`
    + `<path fill="${pal.front}" d="${d(P.front)}"/>`;
  if (creaseLines) s += `<path fill="none" stroke="${pal.crease}" stroke-width="3" d="${creases.map(([a,b]) => `M${a[0]+3} ${a[1] + (a[1] < b[1] ? 3 : -3)}L${b[0]-1} ${b[1] + (a[1] < b[1] ? -1 : 1)}`).join('')}"/>`;
  if (depth) s += `<path fill="${depth.colO}" d="${d([ex(P.orange[0])])}"/>`;
  s += `<path fill="${pal.orange}" d="${d([P.orange[0]])}"/>`;
  return s;
}

// convex hull for extrusion (Minkowski sum of each convex piece with the depth vector)
function hull(pts) {
  pts = [...pts].sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  const cr = (o,a,b) => (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo.at(-2), lo.at(-1), p) <= 0) lo.pop(); lo.push(p); }
  for (const p of pts.slice().reverse()) { while (up.length >= 2 && cr(up.at(-2), up.at(-1), p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0,-1).concat(up.slice(0,-1));
}
// the torn strip is concave; split it into convex parts for the extrusion
const convexFront = [
  [[64,64],[386,64],[386,160],[160,160]],
  [[386,64],[412,64],[390,82],[386,82]],
  [[386,82],[390,82],[410,100],[386,122]],
  [[386,122],[406,142],[392,160],[386,160]],
  P.front[1],
];
function slab(v, colV, colO) {
  const ex = pts => hull(pts.concat(pts.map(([x,y]) => [x+v[0], y+v[1]])));
  const vio = [...convexFront, ...P.back].map(ex);
  const ora = P.orange.map(ex);
  return `<path fill="${colV}" d="${d(vio)}"/><path fill="${colO}" d="${d(ora)}"/>`;
}

const PAL = {
  light: { front: C.violet, back: C.violetDeep, backShade: C.violetShade, orange: C.orange, orangeShade: C.orangeShade, crease: C.crease },
  dark:  { front: '#A78BFA', back: '#6D28D9', backShade: '#4C1D95', orange: '#FF8A2A', orangeShade: '#C2410C', crease: '#C4B5FD' },
  paper: { front: '#FFFFFF', back: '#DCD2FC', backShade: '#B9A6F7', orange: '#FF8A2A', orangeShade: '#D2560F', crease: '#EDE7FF' },
};

// mono: one ink, structure kept by knock-out hairlines along creases and overlaps
function mono(color, id) {
  const cut = `<path fill="none" stroke="#000" stroke-width="10" stroke-linejoin="round" d="${creases.map(([a,b]) => `M${a}L${b}`).join('')}${d([P.orange[0]])}M280 448L400 448"/>`;
  return `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="640" height="640"><rect width="640" height="640" fill="#fff"/>${cut}</mask></defs>`
    + `<g mask="url(#${id})" fill="${color}"><path d="${d([...P.back, ...P.front])}"/><path d="${d([P.orange[1]])}"/></g>`
    + `<path fill="${color}" d="${d([P.orange[0]])}"/>`;
}

const VB = '40 48 528 528'; // mark centred: content x 64–544, y 64–560
const svg = (vb, body, w, h) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}"${w ? ` width="${w}" height="${h}"` : ''}>${body}</svg>\n`;
const write = (name, s) => fs.writeFileSync(path.join(OUT, name), s);

const markFlat   = pal => markLayers(pal);
const markSlab   = (pal, sv, so) => markLayers(pal, { creaseLines: true, depth: { v: [18,18], colV: sv, colO: so } });

write('gstinvoicepro-mark.svg', svg(VB, markFlat(PAL.light)));
write('gstinvoicepro-mark-dark-bg.svg', svg(VB, markFlat(PAL.dark)));
write('gstinvoicepro-mark-slab.svg', svg('40 48 540 540', markSlab(PAL.light, C.slabV, C.slabO)));
write('gstinvoicepro-mark-mono-navy.svg', svg(VB, mono(C.navy, 'm1')));
write('gstinvoicepro-mark-mono-white.svg', svg(VB, mono('#FFFFFF', 'm2')));

// ---------- App icon (violet tile, white paper mark with depth) ----------
function appIcon(maskable = false) {
  const s = maskable ? 0.58 : 0.72;                    // maskable keeps the mark inside the 80% safe zone
  const cx = 304, cy = 312;                             // optical centre of the mark
  const tx = 256 - cx * s, ty = 262 - cy * s;
  const tile = maskable ? `<rect width="512" height="512" fill="#6D28D9"/>` : `<rect width="512" height="512" rx="114" fill="#6D28D9"/>`;
  const shine = `<path d="M0 0H512V200C380 230 160 160 0 250Z" fill="#7C3AED" opacity=".55"${maskable ? '' : ' clip-path="url(#r)"'}/>`;
  const clip = maskable ? '' : `<defs><clipPath id="r"><rect width="512" height="512" rx="114"/></clipPath></defs>`;
  return svg('0 0 512 512', clip + tile + `<g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${s})">${markLayers(PAL.paper, { depth: { v: [16,16], colV: '#3B0F8C', colO: '#3B0F8C' } })}</g>`);
}
write('gstinvoicepro-app-icon.svg', appIcon(false));
write('gstinvoicepro-app-icon-maskable.svg', appIcon(true));

// ---------- Wordmark (Bricolage Grotesque ExtraBold, outlined) ----------
const fontPath = path.resolve('node_modules/@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-800-normal.woff');
const font = opentype.parse(fs.readFileSync(fontPath).buffer.slice(0));
const capH = font.tables.os2.sCapHeight / font.unitsPerEm;
function word(x, baseline, size, navy, pro) {
  const track = -0.025 * size;
  const parts = [['GSTInvoice', navy], ['Pro', pro]];      // "Pro" is set in the theme violet
  let out = '', cur = x;
  parts.forEach(([t, col], i) => {
    if (i) cur += size * 0.16;                         // optical space between GSTInvoice and Pro
    let pd = '';
    for (const ch of t) {
      const g = font.charToGlyph(ch);
      pd += g.getPath(cur, baseline, size).toPathData(2);
      cur += g.advanceWidth / font.unitsPerEm * size + track;
    }
    out += `<path fill="${col}" d="${pd}"${i ? ' data-role="pro"' : ''}/>`;
  });
  return { out, width: cur - x - track };
}
function lockup(theme) {
  const pal = theme === 'dark' ? PAL.dark : PAL.light;
  const navy = theme === 'dark' ? '#FFFFFF' : C.navy;
  const markH = 528, size = 250;
  const cap = capH * size;
  const baseline = 312 + cap / 2;                       // centre caps on the mark's optical centre
  const gap = 56;
  const w = word(40 + markH + gap, baseline, size, navy, theme === 'dark' ? '#A78BFA' : C.violet);
  const W = markH + gap + w.width + 40;
  const bg = "";
  return svg(`0 48 ${(W + 40).toFixed(0)} 528`, bg + `<g>${markFlat(pal)}</g>` + w.out);
}
function stacked() {
  const size = 150, cap = capH * size;
  const probe = word(0, 0, size, '', '');
  const W = Math.max(probe.width + 120, 600);
  const mx = (W - 528) / 2;
  const base = 600 + cap;
  const w = word((W - probe.width) / 2, base, size, C.navy, C.violet);
  return svg(`0 48 ${W.toFixed(0)} ${(base - 48 + 70).toFixed(0)}`, `<g transform="translate(${(mx - 40).toFixed(2)} 0)">${markFlat(PAL.light)}</g>` + w.out);
}
write('gstinvoicepro-lockup-horizontal.svg', lockup('light'));
write('gstinvoicepro-lockup-horizontal-dark.svg', lockup('dark'));
write('gstinvoicepro-lockup-stacked.svg', stacked());
write('gstinvoicepro-wordmark.svg', (() => { const size = 250; const w = word(20, 20 + capH * size, size, C.navy, C.violet); return svg(`0 0 ${(w.width + 40).toFixed(0)} ${(capH * size + 40 + 0.22 * size).toFixed(0)}`, w.out); })());

// ---------- PNG exports ----------
const render = (file, width, outName) => {
  const png = new Resvg(fs.readFileSync(path.join(OUT, file), 'utf8'), { fitTo: { mode: 'width', value: width } }).render().asPng();
  fs.writeFileSync(path.join(PNG, outName), png);
  return png;
};
for (const w of [16, 32, 48, 64, 128, 256, 512, 1024]) render('gstinvoicepro-mark.svg', w, `mark-${w}.png`);
render('gstinvoicepro-mark-slab.svg', 1024, 'mark-slab-1024.png');
render('gstinvoicepro-mark-dark-bg.svg', 1024, 'mark-dark-bg-1024.png');
render('gstinvoicepro-lockup-horizontal.svg', 2000, 'lockup-horizontal-2000.png');
render('gstinvoicepro-lockup-horizontal-dark.svg', 2000, 'lockup-horizontal-dark-2000.png');
render('gstinvoicepro-lockup-stacked.svg', 1200, 'lockup-stacked-1200.png');
const icoPngs = [];
for (const w of [16, 32, 48, 180, 192, 512, 1024]) {
  const png = render('gstinvoicepro-app-icon.svg', w, `app-icon-${w}.png`);
  if (w <= 48) icoPngs.push(png);
}
for (const w of [192, 512]) render('gstinvoicepro-app-icon-maskable.svg', w, `app-icon-maskable-${w}.png`);
// favicons: the bare mark reads better than the tile at 16 px
const fav = [16, 32, 48].map(w => fs.readFileSync(path.join(PNG, `mark-${w}.png`)));
fs.writeFileSync(path.join(OUT, 'favicon.ico'), await pngToIco(fav));
console.log('done', fs.readdirSync(OUT).length, 'files +', fs.readdirSync(PNG).length, 'png');
