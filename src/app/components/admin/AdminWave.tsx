// Status colours and the response-time wave, shared by the Command centre and
// System health so a service looks the same on both.

export type Status = 'ok' | 'degraded' | 'down';

export const COLOR: Record<Status, string> = { ok: '#34d399', degraded: '#ff7a1a', down: '#f43f5e' };
export const WORD: Record<Status, string> = { ok: 'Operational', degraded: 'Degraded', down: 'Down' };
export const MUTED = 'text-[#8b8a96]';
export const time = (d: Date, seconds = true) =>
  d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });

// Response-time wave. Healthy stretches are drawn as a smooth curve; any
// check that failed or was slow, and the stretch either side of it, is drawn
// as a sharp zig-zag in that state's colour, so trouble is visible at a glance.
export type Point = { s: Status; t: string; ms: number };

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
  const sorted = [...points.map((p) => p.ms)].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0;
  // A calm scale: the top is twice the usual time (at least 300 ms), so normal
  // wobble stays gentle and only a real slowdown rises.
  const max = Math.max(300, median * 2, ...sorted);
  const bad = (i: number) => points[i] && points[i].s !== 'ok';
  const rough = (i: number) => bad(i) || bad(i - 1) || bad(i + 1);
  // Healthy points are lightly averaged with their neighbours for a smooth
  // wave; points near a failure keep their raw value, so the spike shows.
  const xy: Array<[number, number]> = points.map((p, i) => {
    const v = rough(i)
      ? p.ms
      : (((points[i - 1] || p).ms) + p.ms * 2 + ((points[i + 1] || p).ms)) / 4;
    return [(i / (points.length - 1)) * W, H - 3 - (v / max) * (H - 8)];
  });

  // Split into runs: smooth runs and rough (zig-zag) runs.
  const runs: Array<{ rough: boolean; from: number; to: number }> = [];
  for (let i = 0; i < xy.length - 1; i++) {
    const r = rough(i) && rough(i + 1);
    const last = runs[runs.length - 1];
    if (last && last.rough === r && last.to === i) last.to = i + 1;
    else runs.push({ rough: r, from: i, to: i + 1 });
  }
  const worst: Status = points.some((p) => p.s === 'down') ? 'down' : 'degraded';
  const area = `${smoothPath(xy)} L ${W} ${H} L 0 ${H} Z`;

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
          <linearGradient id="wave-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#wave-fill)" />
        {runs.map((r, k) => {
          const seg = xy.slice(r.from, r.to + 1);
          return r.rough ? (
            <polyline key={k} points={seg.map((p) => p.join(',')).join(' ')} fill="none" stroke={COLOR[worst]} strokeWidth="1.6" strokeLinejoin="miter" vectorEffect="non-scaling-stroke" />
          ) : (
            <path key={k} d={smoothPath(seg)} fill="none" stroke="#8b5cf6" strokeWidth="1.6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          );
        })}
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
