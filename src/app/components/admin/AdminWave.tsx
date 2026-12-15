// Status colours and the response-time wave, shared by the Command centre and
// System health so a service looks the same on both.

export type Status = 'ok' | 'degraded' | 'down';

export const COLOR: Record<Status, string> = { ok: '#34d399', degraded: '#ff7a1a', down: '#f43f5e' };
export const WORD: Record<Status, string> = { ok: 'Operational', degraded: 'Degraded', down: 'Down' };
export const MUTED = 'text-[#8b8a96]';
export const time = (d: Date, seconds = true) =>
  d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });

// Response-time wave. Healthy stretches are a smooth violet curve. From the
// first failed or slow check until the service recovers, the line is a sharp
// zig-zag in that state's colour: every bad check is one full-height peak,
// whatever its response time (a quick "502" is as visible as a timeout).
export type Point = { s: Status; t: string; ms: number | null };

/** What the wave can draw: every timed check, plus failures that have no time. */
export const wavePoints = (history: Point[]) => history.filter((p) => p.ms != null || p.s !== 'ok');
/** Checks that never record a response time are shown as bars instead. */
export const isTimed = (points: Point[]) => points.length >= 2 && points.some((p) => p.ms != null);

function smoothPath(p: Array<[number, number]>) {
  // Catmull-Rom through the points, as cubic Béziers.
  let d = '';
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] || p[i];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `${i === 0 ? `M ${p1[0]} ${p1[1]} ` : ''}C ${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${p2[0]} ${p2[1]} `;
  }
  return d;
}

export function Wave({ points, hover, onHover, height = 'h-10' }: { height?: string; points: Point[]; hover: number | null; onHover: (i: number | null) => void }) {
  const W = 100;
  const H = 40;
  const PEAK = 2;
  const DIP = H * 0.7;
  const bad = (i: number) => !!points[i] && points[i].s !== 'ok';
  // A calm scale from the healthy checks only: the top is twice the usual time
  // (at least 300 ms), so normal wobble stays gentle.
  const healthy = points.filter((p) => p.s === 'ok').map((p) => p.ms ?? 0).sort((x, y) => x - y);
  const median = healthy[Math.floor(healthy.length / 2)] || 0;
  const max = Math.max(300, median * 2, ...healthy);
  const xy: Array<[number, number]> = points.map((p, i) => {
    const x = (i / (points.length - 1)) * W;
    if (bad(i)) return [x, PEAK];
    // Lightly averaged with healthy neighbours for a smooth wave.
    const own = p.ms ?? 0;
    const near = (j: number) => (points[j] && !bad(j) ? points[j].ms ?? own : own);
    return [x, H - 3 - ((near(i - 1) + own * 2 + near(i + 1)) / 4 / max) * (H - 10)];
  });

  // Split into healthy runs and bad runs. A bad run includes the line up from
  // the last healthy check and back down to the next one.
  const runs: Array<{ state: Status; from: number; to: number }> = [];
  for (let i = 0; i < xy.length - 1; i++) {
    const pair = [points[i].s, points[i + 1].s];
    const state: Status = pair.includes('down') ? 'down' : pair.includes('degraded') ? 'degraded' : 'ok';
    const last = runs[runs.length - 1];
    // Two separate faults with one healthy check between them stay separate.
    if (last && (last.state === 'ok') === (state === 'ok') && (state === 'ok' || bad(i))) {
      last.to = i + 1;
      if (state === 'down') last.state = 'down';
    } else runs.push({ state, from: i, to: i + 1 });
  }
  const shapes = runs.map((r) => {
    let line = '';
    if (r.state === 'ok') line = smoothPath(xy.slice(r.from, r.to + 1));
    else {
      line = `M ${xy[r.from][0]} ${xy[r.from][1]} `;
      for (let i = r.from + 1; i <= r.to; i++) {
        if (bad(i - 1) && bad(i)) line += `L ${(xy[i - 1][0] + xy[i][0]) / 2} ${DIP} `;
        line += `L ${xy[i][0]} ${xy[i][1]} `;
      }
    }
    return { ...r, line, area: `${line} L ${xy[r.to][0]} ${H} L ${xy[r.from][0]} ${H} Z` };
  });

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className={`w-full ${height} overflow-visible cursor-crosshair`}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const i = Math.round(((e.clientX - box.left) / box.width) * (points.length - 1));
          onHover(Math.max(0, Math.min(points.length - 1, i)));
        }}
        onMouseLeave={() => onHover(null)}
        aria-hidden
      >
        <defs>
          {(['ok', 'degraded', 'down'] as Status[]).map((s) => (
            <linearGradient key={s} id={`wave-fill-${s}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2={H}>
              <stop offset="0%" stopColor={s === 'ok' ? '#8b5cf6' : COLOR[s]} stopOpacity="0.35" />
              <stop offset="100%" stopColor={s === 'ok' ? '#8b5cf6' : COLOR[s]} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {shapes.map((r) => <path key={`a${r.from}`} d={r.area} fill={`url(#wave-fill-${r.state})`} />)}
        {shapes.map((r) => (
          <path key={r.from} d={r.line} fill="none" stroke={r.state === 'ok' ? '#8b5cf6' : COLOR[r.state]} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin={r.state === 'ok' ? 'round' : 'miter'} vectorEffect="non-scaling-stroke" />
        ))}
        {hover != null && xy[hover] && (
          <line x1={xy[hover][0]} x2={xy[hover][0]} y1="0" y2={H} stroke="white" strokeOpacity="0.25" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      {hover != null && xy[hover] && (
        <span
          className="pointer-events-none absolute w-2 h-2 -ml-1 -mt-1 rounded-full border-2 border-[#1b1a22]"
          style={{ left: `${xy[hover][0]}%`, top: `${(xy[hover][1] / H) * 100}%`, background: points[hover].s === 'ok' ? '#a78bfa' : COLOR[points[hover].s] }}
        />
      )}
    </div>
  );
}

/** Pass / fail checks have no response time, so each run is one block. */
export function ResultStrip({ history, hover, onHover, height = 'h-10', bar = 'h-5' }: { height?: string; bar?: string; history: Array<{ s: Status; t: string; ms: number | null }>; hover: number | null; onHover: (i: number | null) => void }) {
  return (
    <div className={`${height} flex items-center gap-[3px]`} onMouseLeave={() => onHover(null)} role="img" aria-label={`${history.filter((h) => h.s === 'ok').length} of the last ${history.length} checks passed`}>
      {history.map((h, i) => (
        <span
          key={h.t}
          onMouseEnter={() => onHover(i)}
          className={`flex-1 min-w-0 ${bar} rounded-[3px] transition-opacity`}
          style={{ background: h.s === 'ok' ? '#7c3aed' : COLOR[h.s], opacity: hover === i ? 1 : h.s === 'ok' ? 0.5 : 0.9 }}
        />
      ))}
    </div>
  );
}
