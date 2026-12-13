import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  Activity, AlertTriangle, ArrowUpRight, ChevronRight, FileText, Layers, LogIn, Megaphone, Search, ServerCog, ToggleRight, Users, Wallet,
} from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import { inr, num, timeAgo, useLiveRefresh } from './adminUi';
import { explainError, pageName } from './AdminErrors';
import { openFinder } from './AdminCommand';
import { pulseLevel, usePulse } from './AdminLayout';

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

type Status = 'ok' | 'degraded' | 'down';

interface Check {
  check_key: string;
  label: string;
  category: string;
  status: Status;
  message: string | null;
  latency_ms: number | null;
  uptime_24h: number | null;
  history: Array<{ s: Status; t: string; ms: number | null }>;
}

interface Health { checks: Check[]; last_run_at: string | null }

interface LatestError {
  id: string; created_at: string; kind: 'crash' | 'api' | 'shown' | 'network'; message: string; fingerprint: string;
  page: string | null; company_id: string | null; company_name: string | null; user_email: string | null;
}

interface Overview {
  companies: number;
  invoices_7d: number;
  signups_7d: number;
  billed_this_month: number;
  active_logins_7d: number;
  daily: Array<{ day: string; signups: number; invoices: number }>;
}

function useLive<T>(action: string, pick: (r: any) => T, ms: number) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      setData(pick(await adminApi<any>(action)));
      setFailed(false);
    } catch {
      setFailed(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, ms);
  return { data, failed };
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

const COLOR: Record<Status, string> = { ok: '#34d399', degraded: '#ff7a1a', down: '#f43f5e' };
const WORD: Record<Status, string> = { ok: 'Operational', degraded: 'Degraded', down: 'Down' };
const MUTED = 'text-[#8b8a96]';
const time = (d: Date, seconds = true) =>
  d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

function CardHead({ icon, title, to, link, right }: { icon: ReactNode; title: ReactNode; to?: string; link?: string; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className={`flex items-center gap-2 text-[14px] ${MUTED} [&>svg]:w-4 [&>svg]:h-4`}>
        {icon}
        <span className="text-white/90 font-medium">{title}</span>
      </div>
      {right}
      {to && (
        <Link to={to} className="text-[12.5px] text-violet-300 hover:text-white inline-flex items-center gap-0.5 transition-colors">
          {link} <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      )}
    </div>
  );
}

function Stat({ icon, label, value, note, alert, to }: { icon: ReactNode; label: string; value: ReactNode; note: string; alert?: boolean; to: string }) {
  return (
    <Link to={to} className="hud-panel block px-5 py-4 hover:border-white/15 transition-colors">
      <div className={`flex items-center gap-2 text-[13px] ${MUTED} [&>svg]:w-4 [&>svg]:h-4`}>{icon}{label}</div>
      <div className="mt-3 flex items-baseline gap-2.5">
        <span className={`hud-display text-[30px] leading-none font-semibold tabular-nums ${alert ? 'text-[#ff9a52]' : 'text-white'}`}>{value}</span>
        {alert && <span className="px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-[#ff7a1a]/15 text-[#ff9a52]">Needs you</span>}
      </div>
      <div className="mt-1.5 text-[12px] text-[#6f6e7a]">{note}</div>
    </Link>
  );
}

// Health ring: one smooth ring, violet for the share of services that are up,
// orange / red for the share with problems. Counts sit in a legend beneath.
function ServiceDonut({ checks }: { checks: Check[] }) {
  const counts: Record<Status, number> = { ok: 0, degraded: 0, down: 0 };
  checks.forEach((c) => { counts[c.status] += 1; });
  const n = checks.length;
  const r = 78;
  const C = 2 * Math.PI * r;
  const parts = (['ok', 'degraded', 'down'] as Status[]).filter((s) => counts[s] > 0);
  const gap = parts.length > 1 ? 6 : 0;
  let offset = 0;
  const pct = n ? Math.round((counts.ok / n) * 100) : 0;

  return (
    <div className="flex flex-col items-center flex-shrink-0">
      <div className="relative w-[184px] h-[184px]">
        <svg viewBox="0 0 184 184" className="w-full h-full -rotate-90" role="img" aria-label={`${counts.ok} of ${n} services up`}>
          <circle cx="92" cy="92" r={r} fill="none" stroke="#23222b" strokeWidth="10" />
          {n > 0 && parts.map((s) => {
            const len = (counts[s] / n) * C;
            const el = (
              <circle
                key={s}
                cx="92" cy="92" r={r} fill="none"
                stroke={s === 'ok' ? '#7c3aed' : COLOR[s]}
                strokeWidth="10"
                strokeDasharray={`${Math.max(0, len - gap)} ${C}`}
                strokeDashoffset={-offset}
                className="transition-all duration-500"
              />
            );
            offset += len;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <div className="hud-display text-[34px] leading-none font-semibold text-white tabular-nums">{n ? `${pct}%` : '–'}</div>
          <div className={`mt-1.5 text-[12.5px] ${MUTED}`}>{n ? `${counts.ok} of ${n} up` : 'waiting'}</div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-3 text-[12px]">
        {(['ok', 'degraded', 'down'] as Status[]).map((s) => (
          <span key={s} className={`inline-flex items-center gap-1.5 ${counts[s] ? 'text-white/80' : 'text-[#6f6e7a]'}`}>
            <span className="w-2 h-2 rounded-full" style={{ background: s === 'ok' ? '#7c3aed' : COLOR[s], opacity: counts[s] ? 1 : 0.35 }} />
            {counts[s]} {s === 'ok' ? 'up' : s === 'degraded' ? 'slow' : 'down'}
          </span>
        ))}
      </div>
    </div>
  );
}

// Response-time wave. Healthy stretches are drawn as a smooth curve; any
// check that failed or was slow, and the stretch either side of it, is drawn
// as a sharp zig-zag in that state's colour, so trouble is visible at a glance.
type Point = { s: Status; t: string; ms: number };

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

function Wave({ points, hover, onHover }: { points: Point[]; hover: number | null; onHover: (i: number | null) => void }) {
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
        className="w-full h-10 overflow-visible cursor-crosshair"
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

function ServiceTile({ check }: { check: Check }) {
  const [hover, setHover] = useState<number | null>(null);
  const bad = check.status !== 'ok';
  // The last 40 checks (one every 5 minutes) that measured a response time.
  const points = check.history.slice(-40).filter((p): p is Point => p.ms != null);
  const timed = points.length >= 2;
  const avg = timed ? Math.round(points.reduce((sum, p) => sum + p.ms, 0) / points.length) : null;
  const at = hover != null ? points[hover] : null;

  return (
    <Link
      to="/admin/health"
      title={check.message || ''}
      className={`block rounded-xl bg-[#1b1a22] px-4 pt-3.5 pb-3 border transition-colors ${bad ? (check.status === 'down' ? 'border-rose-500/50' : 'border-[#ff7a1a]/45') : 'border-transparent hover:border-white/10'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-medium text-white truncate">{check.label}</span>
        <span className="px-1.5 py-0.5 rounded-md text-[11px] font-medium flex-shrink-0" style={{ color: COLOR[check.status], background: `${COLOR[check.status]}1f` }}>
          {WORD[check.status]}
        </span>
      </div>

      <div className="mt-2.5">
        {!check.history.length ? (
          <div className="h-10 text-[11.5px] text-[#6f6e7a] flex items-center">Collecting data…</div>
        ) : !timed ? (
          <div className="h-10 text-[11.5px] text-[#6f6e7a] flex items-center">Pass / fail check · not timed</div>
        ) : (
          <Wave points={points} hover={hover} onHover={setHover} />
        )}
      </div>

      <div className={`mt-2 flex items-center justify-between gap-2 text-[12px] ${MUTED} tabular-nums`}>
        {!timed ? (
          <>
            <span>{check.status === 'ok' ? 'Last check passed' : 'Last check failed'}</span>
            <span><span className="text-white/90">{check.uptime_24h != null ? `${check.uptime_24h.toFixed(1)}%` : '—'}</span> uptime</span>
          </>
        ) : at ? (
          <>
            <span>{time(new Date(at.t), false)}{at.s !== 'ok' && <span style={{ color: COLOR[at.s] }}> · {WORD[at.s].toLowerCase()}</span>}</span>
            <span><span className="text-white">{at.ms}</span> ms</span>
          </>
        ) : (
          <>
            <span><span className="text-white/90">{check.latency_ms ?? points[points.length - 1].ms}</span> ms now</span>
            <span>avg <span className="text-white/90">{avg}</span> ms</span>
          </>
        )}
      </div>
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function AdminOverview() {
  const pulse = usePulse();
  const level = pulseLevel(pulse);
  const now = useClock();
  const health = useLive<Health>('health_status', (r) => r.health, 30_000);
  const errors = useLive<LatestError[]>('errors_summary', (r) => r.summary?.latest || [], 15_000);
  const overview = useLive<Overview>('overview', (r) => r.overview, 60_000);

  const checks = useMemo(() => {
    const order: Record<Status, number> = { down: 0, degraded: 1, ok: 2 };
    return [...(health.data?.checks || [])].sort((a, b) => order[a.status] - order[b.status]);
  }, [health.data]);
  const down = checks.filter((c) => c.status === 'down');

  const title = level === 'down' ? 'Service outage' : level === 'degraded' ? 'Needs your attention' : 'All systems operational';
  const sentence = !pulse.loaded && !health.data
    ? 'Checking the platform…'
    : down.length
      ? `${down.map((c) => c.label).slice(0, 2).join(' and ')}${down.length > 2 ? ` and ${down.length - 2} more` : ''} ${down.length === 1 ? 'is' : 'are'} down. Users are affected.`
      : pulse.incidents.length
        ? `${pulse.incidents.length === 1 ? 'One service is' : `${pulse.incidents.length} services are`} running slowly or failing checks.`
        : pulse.errorsLastHour
          ? `Users hit ${pulse.errorsLastHour} error${pulse.errorsLastHour === 1 ? '' : 's'} in the last hour.`
          : 'Everything is running normally. Nobody needs help right now.';

  const o = overview.data;
  const days = (o?.daily || []).slice(-14);
  const peak = Math.max(1, ...days.map((d) => Number(d.invoices) || 0));
  const latest = (errors.data || []).slice(0, 6);

  return (
    <div className="space-y-4 max-w-[1280px]">
      {/* Title */}
      <div className="flex flex-wrap items-end justify-between gap-3 pb-1">
        <div>
          <h1 className="hud-display text-[26px] font-semibold text-white">Command centre</h1>
          <p className={`mt-1 text-[14px] ${MUTED}`}>Live status of GSTInvoice Pro and the people using it.</p>
        </div>
        <div className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-xl bg-[#141319] border border-white/[0.06] text-[13px] ${MUTED}`}>
          <span className="relative inline-flex w-1.5 h-1.5">
            <span className="absolute inset-0 rounded-full hud-breathe" style={{ background: health.failed ? COLOR.down : COLOR.ok }} />
            <span className="relative inline-flex w-1.5 h-1.5 rounded-full" style={{ background: health.failed ? COLOR.down : COLOR.ok }} />
          </span>
          {health.failed ? 'Connection lost' : 'Live'}
          <span className="text-white/15">|</span>
          <span className="tabular-nums text-white/85">{time(now)}</span> IST
        </div>
      </div>

      {/* Needs you: only when something does */}
      {(pulse.incidents.length > 0 || pulse.errorsLastHour > 0) && (
        <section className="rounded-2xl bg-[#ff7a1a]/[0.08] border border-[#ff7a1a]/30 px-5 py-1.5 divide-y divide-[#ff7a1a]/15">
          {pulse.incidents.map((i) => (
            <Link key={i.title} to="/admin/health" className="flex items-center gap-3 py-3 group">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: COLOR[i.severity] }} />
              <span className="flex-1 min-w-0 text-[14px]">
                <span className="font-medium text-white">{i.title}</span>
                <span className="text-[#c9b8ab]"> · {i.severity === 'down' ? 'down' : 'degraded'} for {timeAgo(i.started_at).replace(' ago', '')}</span>
              </span>
              <span className="text-[13px] text-[#ff9a52] inline-flex items-center gap-1 group-hover:text-white">Open <ArrowUpRight className="w-3.5 h-3.5" /></span>
            </Link>
          ))}
          {pulse.errorsLastHour > 0 && (
            <Link to="/admin/errors" className="flex items-center gap-3 py-3 group">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 text-[#ff7a1a]" />
              <span className="flex-1 min-w-0 text-[14px]">
                <span className="font-medium text-white">{num(pulse.errorsLastHour)} error{pulse.errorsLastHour === 1 ? '' : 's'} in the last hour</span>
                <span className="text-[#c9b8ab]"> · {pulse.crashes24h ? `${num(pulse.crashes24h)} crashes today` : 'see who was affected'}</span>
              </span>
              <span className="text-[13px] text-[#ff9a52] inline-flex items-center gap-1 group-hover:text-white">Open <ArrowUpRight className="w-3.5 h-3.5" /></span>
            </Link>
          )}
        </section>
      )}

      {/* Key figures */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat icon={<AlertTriangle />} label="Errors" value={num(pulse.errorsLastHour)} note="in the last hour" alert={pulse.errorsLastHour > 0} to="/admin/errors" />
        <Stat icon={<Users />} label="Users affected" value={num(pulse.usersAffected24h)} note="hit an error today" to="/admin/errors" />
        <Stat icon={<Activity />} label="Open incidents" value={num(pulse.incidents.length)} note="from the health monitor" alert={pulse.incidents.length > 0} to="/admin/health" />
        <Stat icon={<LogIn />} label="Signed in" value={o ? num(o.active_logins_7d) : '–'} note={o ? `of ${num(o.companies)} companies, this week` : 'this week'} to="/admin/users" />
      </div>

      {/* Status + invoices */}
      <div className="grid lg:grid-cols-3 gap-4">
        <section className={`hud-panel ${level === 'down' ? 'is-down' : level === 'degraded' ? 'is-alert' : ''} lg:col-span-2 p-5`}>
          <CardHead
            icon={<ServerCog />}
            title="System status"
            right={<span className={`text-[12.5px] ${MUTED}`}>Last check {health.data?.last_run_at ? timeAgo(health.data.last_run_at) : '—'}</span>}
          />
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-6">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: COLOR[level] }} />
                <h2 className={`hud-display text-[24px] sm:text-[28px] leading-tight font-semibold ${level === 'down' ? 'text-rose-300' : level === 'degraded' ? 'text-[#ff9a52]' : 'text-white'}`}>{title}</h2>
              </div>
              <p className={`mt-1.5 text-[14px] ${MUTED}`}>{sentence}</p>

              <button
                onClick={openFinder}
                className="mt-6 w-full flex items-center gap-3 px-4 h-11 rounded-xl bg-[#1b1a22] border border-white/[0.06] text-left hover:border-violet-500/60 focus-visible:outline-none focus-visible:border-violet-500 transition-colors"
              >
                <Search className="w-4 h-4 text-[#6f6e7a] flex-shrink-0" />
                <span className="flex-1 min-w-0 truncate text-[14px] text-[#6f6e7a]">Who needs help? Name, company, phone, email or GSTIN</span>
                <kbd className="hidden sm:inline text-[11px] text-[#8b8a96] bg-[#23222b] rounded-md px-1.5 py-0.5">Ctrl K</kbd>
              </button>

              <div className="mt-3 flex flex-wrap gap-2">
                {[
                  { to: '/admin/communication', icon: Megaphone, label: 'Message users' },
                  { to: '/admin/features', icon: ToggleRight, label: 'Switch a feature off' },
                  { to: '/admin/bulk', icon: Layers, label: 'Change for everyone' },
                ].map((a) => (
                  <Link key={a.to} to={a.to} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#1b1a22] text-[12.5px] text-[#a3a2ad] hover:text-white hover:bg-[#23222b] transition-colors">
                    <a.icon className="w-3.5 h-3.5" /> {a.label}
                  </Link>
                ))}
              </div>
            </div>
            <div className="hidden sm:flex justify-center"><ServiceDonut checks={checks} /></div>
          </div>
        </section>

        <section className="hud-panel p-5 flex flex-col">
          <CardHead icon={<FileText />} title="Invoices" />
          <div className="mt-3 flex items-baseline gap-2">
            <span className="hud-display text-[28px] leading-none font-semibold text-white tabular-nums">{o ? num(o.invoices_7d) : '–'}</span>
            <span className={`text-[12.5px] ${MUTED}`}>created this week</span>
          </div>
          {days.length > 0 ? (
            <div className="mt-auto pt-5">
              <div className={`flex items-baseline justify-between gap-2 text-[12px] ${MUTED} mb-3`}>
                <span>Invoices created each day</span>
                <span className="whitespace-nowrap">
                  {new Date(days[0].day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – {new Date(days[days.length - 1].day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                </span>
              </div>
              {/* One grid column per day: the bar, its count and its date share
                  the column, so they always line up. */}
              <div
                className="grid gap-1"
                style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
                role="img"
                aria-label="Invoices created per day"
              >
                {days.map((d, i) => {
                  const today = i === days.length - 1;
                  const count = Number(d.invoices) || 0;
                  const date = new Date(d.day);
                  return (
                    <div
                      key={d.day}
                      className="min-w-0 flex flex-col items-center"
                      title={`${today ? 'Today, ' : ''}${date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}: ${count} invoice${count === 1 ? '' : 's'}`}
                    >
                      <div className="w-full h-32 flex flex-col justify-end items-center">
                        {count > 0 && (
                          <span className={`mb-1 text-[10.5px] leading-none tabular-nums ${today ? 'text-violet-300' : 'text-white/70'}`}>{count}</span>
                        )}
                        {count > 0 ? (
                          <span
                            className={`w-full max-w-[18px] rounded-[5px] ${today ? 'bg-[#7c3aed]' : 'bg-[#3a3946]'}`}
                            style={{ height: `calc((100% - 16px) * ${count / peak})`, minHeight: 4 }}
                          />
                        ) : (
                          <span className={`w-1 h-1 rounded-full ${today ? 'bg-violet-400' : 'bg-white/20'}`} />
                        )}
                      </div>
                      <span className={`mt-2 text-[10.5px] leading-none tabular-nums ${today ? 'text-violet-300 font-semibold' : 'text-[#6f6e7a]'}`}>
                        {date.getDate()}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="mt-3 flex items-center gap-1.5 text-[11px] text-[#6f6e7a]">
                <span className="w-2 h-2 rounded-sm bg-[#7c3aed]" /> Today
              </div>
            </div>
          ) : (
            <p className={`mt-4 text-[13px] ${MUTED}`}>Loading…</p>
          )}
        </section>
      </div>

      {/* Services */}
      <section className="hud-panel p-5">
        <CardHead icon={<Activity />} title="Services" to="/admin/health" link="System health" />
        <div className="mt-4">
          {health.failed && !checks.length ? (
            <p className="text-[13.5px] text-rose-300">The health monitor isn't answering. Open System health for details.</p>
          ) : !checks.length ? (
            <p className={`text-[13.5px] ${MUTED}`}>Waiting for the first check…</p>
          ) : (
            <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(210px,1fr))]">
              {checks.map((c) => <ServiceTile key={c.check_key} check={c} />)}
            </div>
          )}
        </div>
      </section>

      {/* Errors + business */}
      <div className="grid lg:grid-cols-3 gap-4">
        <section className="hud-panel lg:col-span-2 p-5 min-w-0">
          <CardHead icon={<AlertTriangle />} title="Recent errors" to="/admin/errors" link="See all" />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="hud-label border-b border-white/[0.06]">
                  <th className="text-left font-medium py-2.5 pr-3 w-16">Time</th>
                  <th className="text-left font-medium py-2.5 pr-3">What happened</th>
                  <th className="text-left font-medium py-2.5 pr-3">Who</th>
                  <th className="text-left font-medium py-2.5">Page</th>
                </tr>
              </thead>
              <tbody>
                {!errors.data && (
                  <tr><td colSpan={4} className={`py-6 text-center ${MUTED}`}>Loading…</td></tr>
                )}
                {errors.data && !latest.length && (
                  <tr><td colSpan={4} className={`py-6 text-center ${MUTED}`}>No errors recently.</td></tr>
                )}
                {latest.map((e) => {
                  const story = explainError({ kind: e.kind, request: e.message, http_status: null, message: e.message });
                  const tone = e.kind === 'crash' ? COLOR.down : e.kind === 'network' ? '#38bdf8' : COLOR.degraded;
                  return (
                    <tr key={e.id} className="border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02]">
                      <td className={`py-3 pr-3 tabular-nums ${MUTED}`}>{time(new Date(e.created_at), false)}</td>
                      <td className="py-3 pr-3 max-w-0 w-1/2">
                        <Link to={`/admin/errors?issue=${e.fingerprint}`} className="flex items-center gap-2 text-white hover:text-violet-300">
                          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: tone }} />
                          <span className="truncate">{story.title}</span>
                        </Link>
                      </td>
                      <td className={`py-3 pr-3 truncate max-w-[12rem] ${MUTED}`}>{e.company_name || e.user_email || 'Signed-out visitor'}</td>
                      <td className={`py-3 truncate max-w-[10rem] ${MUTED}`}>{pageName(e.page)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="hud-panel p-5">
          <CardHead icon={<Wallet />} title="Business" to="/admin/users" link="Users" />
          <div className="mt-4">
            <div className={`text-[13px] ${MUTED}`}>Billed this month</div>
            <div className="hud-display mt-1 text-[28px] leading-none font-semibold text-white tabular-nums">{o ? inr(o.billed_this_month) : '–'}</div>
          </div>
          <div className="mt-5 divide-y divide-white/[0.06] border-t border-white/[0.06]">
            {[
              { label: 'Companies', value: o ? num(o.companies) : '–' },
              { label: 'New this week', value: o ? num(o.signups_7d) : '–' },
              { label: 'Signed in this week', value: o ? num(o.active_logins_7d) : '–' },
            ].map((r) => (
              <div key={r.label} className="flex items-center justify-between py-3 text-[13.5px]">
                <span className={MUTED}>{r.label}</span>
                <span className="text-white font-medium tabular-nums">{r.value}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
