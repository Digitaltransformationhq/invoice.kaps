import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, Layers, Megaphone, ToggleRight } from 'lucide-react';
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
const WORD: Record<Status, string> = { ok: 'NOMINAL', degraded: 'DEGRADED', down: 'OFFLINE' };
const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const hhmm = (v: string) => new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// ---------------------------------------------------------------------------
// Reactor core: every service is one arc of light around the core.
// ---------------------------------------------------------------------------

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arc(cx: number, cy: number, r: number, start: number, end: number) {
  const [x1, y1] = polar(cx, cy, r, start);
  const [x2, y2] = polar(cx, cy, r, end);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${end - start > 180 ? 1 : 0} 1 ${x2} ${y2}`;
}

function Reactor({ checks, level }: { checks: Check[]; level: Status }) {
  const [hover, setHover] = useState<Check | null>(null);
  const healthy = checks.filter((c) => c.status === 'ok').length;
  const integrity = checks.length ? Math.round((healthy / checks.length) * 100) : 0;
  const coreColor = COLOR[level];
  const n = Math.max(checks.length, 1);
  const gap = checks.length > 1 ? 3 : 0;
  const ticks = Array.from({ length: 72 });

  return (
    <div className="relative w-full max-w-[420px] aspect-square mx-auto">
      {/* Radar sweep behind the rings */}
      <div
        className="absolute inset-[13%] rounded-full hud-sweep opacity-60"
        style={{ background: `conic-gradient(from 0deg, transparent 0deg, ${coreColor}00 280deg, ${coreColor}55 355deg, transparent 360deg)` }}
        aria-hidden
      />
      <svg viewBox="0 0 400 400" className="relative w-full h-full overflow-visible" role="img" aria-label={`${healthy} of ${checks.length} services healthy`}>
        <defs>
          <filter id="hud-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="4" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <radialGradient id="hud-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={coreColor} stopOpacity="0.35" />
            <stop offset="60%" stopColor="#7c3aed" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#07061a" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Outer scale, turning slowly */}
        <g className="hud-spin-rev">
          {ticks.map((_, i) => {
            const [x1, y1] = polar(200, 200, 192, i * 5);
            const [x2, y2] = polar(200, 200, i % 6 === 0 ? 180 : 186, i * 5);
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#a78bfa" strokeOpacity={i % 6 === 0 ? 0.7 : 0.25} strokeWidth={i % 6 === 0 ? 2 : 1} />;
          })}
        </g>

        {/* Service ring */}
        <circle cx="200" cy="200" r="156" fill="none" stroke="#a78bfa" strokeOpacity="0.08" strokeWidth="18" />
        {checks.map((c, i) => {
          const start = (360 / n) * i + gap / 2;
          const end = (360 / n) * (i + 1) - gap / 2;
          const active = hover?.check_key === c.check_key;
          return (
            <path
              key={c.check_key}
              d={arc(200, 200, 156, start, end)}
              fill="none"
              stroke={COLOR[c.status]}
              strokeWidth={active ? 22 : 16}
              strokeOpacity={c.status === 'ok' ? (active ? 1 : 0.85) : 1}
              filter="url(#hud-glow)"
              className={`cursor-pointer transition-all duration-200 ${c.status !== 'ok' ? 'hud-pulse' : ''}`}
              onMouseEnter={() => setHover(c)}
              onMouseLeave={() => setHover(null)}
            >
              <title>{`${c.label}: ${WORD[c.status]}${c.latency_ms != null ? ` · ${c.latency_ms} ms` : ''}`}</title>
            </path>
          );
        })}

        {/* Inner rings */}
        <circle cx="200" cy="200" r="128" fill="none" stroke="#a78bfa" strokeOpacity="0.35" strokeWidth="1" className="hud-flow" />
        <g className="hud-spin">
          <circle cx="200" cy="200" r="116" fill="none" stroke="#5eead4" strokeOpacity="0.35" strokeWidth="1.5" strokeDasharray="2 10" />
          {[0, 120, 240].map((d) => {
            const [x, y] = polar(200, 200, 116, d);
            return <circle key={d} cx={x} cy={y} r="3" fill="#5eead4" filter="url(#hud-glow)" />;
          })}
        </g>
        <circle cx="200" cy="200" r="104" fill="url(#hud-core)" />
        <circle cx="200" cy="200" r="104" fill="none" stroke={coreColor} strokeOpacity="0.5" strokeWidth="1" />
      </svg>

      {/* Core readout */}
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
        {hover ? (
          <>
            <div className="hud-label !text-[10px]">Node</div>
            <div className="mt-1 max-w-[9.5rem] text-[15px] font-semibold text-white leading-tight">{hover.label}</div>
            <div className="hud-display mt-2 text-[15px] font-bold" style={{ color: COLOR[hover.status] }}>{WORD[hover.status]}</div>
            <div className="hud-mono mt-1 text-[11px] text-violet-200/70">
              {hover.latency_ms != null ? `${hover.latency_ms} ms` : '—'} · {hover.uptime_24h != null ? `${hover.uptime_24h.toFixed(1)}%` : '—'}
            </div>
          </>
        ) : (
          <>
            <div className="hud-label !text-[10px]">Integrity</div>
            <div className="hud-display mt-1 text-[52px] leading-none font-extrabold text-white" style={{ textShadow: `0 0 28px ${coreColor}aa` }}>
              {checks.length ? integrity : '--'}<span className="text-[22px] align-top ml-0.5 opacity-70">%</span>
            </div>
            <div className="hud-mono mt-2 text-[11px] tracking-[0.18em]" style={{ color: coreColor }}>
              {checks.length ? `${healthy}/${checks.length} NODES ONLINE` : 'AWAITING TELEMETRY'}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Service node: status light, latency trace, uptime.
// ---------------------------------------------------------------------------

function Trace({ history, status }: { history: Check['history']; status: Status }) {
  const pts = history.slice(-40);
  const values = pts.map((p) => p.ms ?? 0);
  const max = Math.max(1, ...values);
  const line = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${22 - (v / max) * 18}`).join(' ');
  const color = status === 'ok' ? '#5eead4' : COLOR[status];
  if (values.length < 2) return <div className="h-6 hud-mono text-[10px] text-violet-200/40 flex items-center">collecting…</div>;
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="w-full h-6 overflow-visible" aria-hidden>
      <polyline points={`0,24 ${line} 100,24`} fill={color} fillOpacity="0.08" stroke="none" />
      <polyline points={line} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" style={{ filter: `drop-shadow(0 0 3px ${color})` }} />
      {pts.map((p, i) => p.s !== 'ok' && (
        <circle key={i} cx={(i / Math.max(1, pts.length - 1)) * 100} cy={22 - ((p.ms ?? 0) / max) * 18} r="1.6" fill={COLOR[p.s]} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

function Node({ check }: { check: Check }) {
  const c = COLOR[check.status];
  return (
    <Link
      to="/admin/health"
      className={`group relative block rounded-xl border bg-[#0d0b25]/70 px-3.5 pt-3 pb-2.5 transition-all hover:-translate-y-0.5 ${check.status === 'ok'
        ? 'border-violet-400/15 hover:border-violet-400/45 hover:shadow-[0_0_28px_-10px_rgba(139,92,246,0.9)]'
        : check.status === 'degraded'
          ? 'border-[#ff7a1a]/60 shadow-[0_0_26px_-10px_rgba(255,122,26,0.9)]'
          : 'border-rose-500/60 shadow-[0_0_26px_-8px_rgba(244,63,94,0.9)]'}`}
      title={check.message || ''}
    >
      <div className="flex items-center gap-2">
        <span className="relative inline-flex w-2 h-2 flex-shrink-0">
          <span className="absolute inset-0 rounded-full animate-ping opacity-50" style={{ background: c }} />
          <span className="relative inline-flex w-2 h-2 rounded-full" style={{ background: c, boxShadow: `0 0 8px ${c}` }} />
        </span>
        <span className="text-[13px] font-medium text-white/90 truncate flex-1">{check.label}</span>
        <span className="hud-mono text-[10px] font-semibold tracking-[0.12em]" style={{ color: c }}>{WORD[check.status]}</span>
      </div>
      <div className="mt-2"><Trace history={check.history} status={check.status} /></div>
      <div className="mt-1 flex items-center justify-between hud-mono text-[10.5px] text-violet-200/55">
        <span>{check.latency_ms != null ? `${check.latency_ms} ms` : '— ms'}</span>
        <span>UP {check.uptime_24h != null ? `${check.uptime_24h.toFixed(1)}%` : '—'}</span>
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
  const healthy = checks.filter((c) => c.status === 'ok').length;

  const title = level === 'down' ? 'System fault' : level === 'degraded' ? 'Attention required' : 'All systems nominal';
  const sentence = !pulse.loaded && !health.data
    ? 'Establishing link with the platform…'
    : down.length
      ? `${down.map((c) => c.label).slice(0, 2).join(' and ')}${down.length > 2 ? ` and ${down.length - 2} more` : ''} ${down.length === 1 ? 'is' : 'are'} offline. Users are affected.`
      : pulse.incidents.length
        ? `${pulse.incidents.length === 1 ? 'One system is' : `${pulse.incidents.length} systems are`} struggling. Check the nodes below.`
        : pulse.errorsLastHour
          ? `Users hit ${pulse.errorsLastHour} error${pulse.errorsLastHour === 1 ? '' : 's'} in the last hour.`
          : 'Everything is running. No one needs you right now.';
  const titleClass = level === 'down' ? 'text-rose-300 hud-glow-down' : level === 'degraded' ? 'text-[#ffb27a] hud-glow-warn' : 'text-white hud-glow';

  const o = overview.data;
  const days = o?.daily || [];
  const peak = Math.max(1, ...days.map((d) => Number(d.invoices) || 0));
  const latest = errors.data || [];

  return (
    <div className="space-y-5">
      {/* Telemetry strip */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 hud-mono text-[11px] tracking-[0.14em] text-violet-200/60 uppercase">
        <span className="text-violet-300">// Command deck</span>
        <span>{now.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}</span>
        <span className="text-white/90 tabular-nums">{clock(now)} IST</span>
        <span>Link <span className={health.failed ? 'text-rose-400' : 'text-emerald-400'}>{health.failed ? 'lost' : 'stable'}</span></span>
        <span>Scan {health.data?.last_run_at ? timeAgo(health.data.last_run_at) : '—'}</span>
        <span>Nodes {checks.length ? `${healthy}/${checks.length}` : '—'}</span>
      </div>

      {/* Bridge: status + command on the left, reactor on the right */}
      <section className={`hud-panel ${level === 'down' ? 'is-down' : level === 'degraded' ? 'is-alert' : ''} overflow-hidden`}>
        <div className="grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-6 p-5 sm:p-7 items-center">
          <div className="min-w-0">
            <div className="hud-label">// System status</div>
            <h1 className={`hud-display mt-3 text-[30px] sm:text-[42px] leading-[1.05] font-extrabold uppercase ${titleClass}`}>{title}</h1>
            <p className="mt-3 text-[15.5px] text-violet-100/75 max-w-[36rem]">{sentence}</p>

            {/* Command prompt */}
            <button
              onClick={openFinder}
              className="group mt-7 w-full max-w-[36rem] flex items-center gap-3 px-4 h-[60px] rounded-xl border border-violet-400/40 bg-[#05041a]/80 text-left shadow-[0_0_0_1px_rgba(139,92,246,0.15)_inset,0_0_40px_-12px_rgba(139,92,246,0.9)] hover:border-violet-300/70 hover:shadow-[0_0_0_1px_rgba(167,139,250,0.3)_inset,0_0_50px_-10px_rgba(139,92,246,1)] transition-all"
            >
              <span className="hud-mono text-[#ff7a1a] text-[18px] font-semibold">&gt;</span>
              <span className="flex-1 min-w-0">
                <span className="hud-mono block text-[15px] text-white tracking-wide">
                  who needs help?<span className="hud-caret inline-block w-[9px] h-[17px] ml-1 -mb-[3px] bg-violet-300" />
                </span>
                <span className="block text-[12px] text-violet-200/50 truncate">name · company · phone · email · GSTIN</span>
              </span>
              <kbd className="hud-mono hidden sm:inline text-[10.5px] text-violet-200/70 border border-violet-400/30 rounded px-1.5 py-0.5">CTRL K</kbd>
            </button>

            <div className="mt-4 flex flex-wrap gap-2">
              {[
                { to: '/admin/communication', icon: Megaphone, label: 'Broadcast to users' },
                { to: '/admin/features', icon: ToggleRight, label: 'Kill a module' },
                { to: '/admin/bulk', icon: Layers, label: 'Change for everyone' },
              ].map((a) => (
                <Link
                  key={a.to}
                  to={a.to}
                  className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg border border-violet-400/25 bg-violet-500/[0.07] text-[13px] text-violet-100 hover:border-violet-300/60 hover:bg-violet-500/15 hover:shadow-[0_0_20px_-6px_rgba(139,92,246,0.9)] transition-all"
                >
                  <a.icon className="w-4 h-4 text-violet-300" /> {a.label}
                </Link>
              ))}
            </div>

            {/* Readouts */}
            <div className="mt-7 grid grid-cols-3 max-w-[36rem] border-t border-violet-400/15 pt-4">
              {[
                { label: 'Errors / hr', value: pulse.errorsLastHour, alert: pulse.errorsLastHour > 0 },
                { label: 'Users hit · 24h', value: pulse.usersAffected24h, alert: false },
                { label: 'Incidents', value: pulse.incidents.length, alert: pulse.incidents.length > 0 },
              ].map((r) => (
                <div key={r.label} className="min-w-0">
                  <div className={`hud-display text-[26px] font-bold tabular-nums ${r.alert ? 'text-[#ffb27a] hud-glow-warn' : 'text-white hud-glow'}`}>{num(r.value)}</div>
                  <div className="hud-label !text-[10px] mt-1">{r.label}</div>
                </div>
              ))}
            </div>
          </div>

          <Reactor checks={checks} level={level} />
        </div>
      </section>

      {/* Attention: only when something needs the admin */}
      {(pulse.incidents.length > 0 || pulse.errorsLastHour > 0) && (
        <section className="hud-panel is-alert p-5">
          <div className="hud-label !text-[#ffb27a] hud-pulse">// Attention required</div>
          <div className="mt-3 divide-y divide-[#ff7a1a]/20">
            {pulse.incidents.map((i) => (
              <Link key={i.title} to="/admin/health" className="flex items-center gap-4 py-3 group">
                <span className="w-2 h-2 rounded-full bg-[#ff7a1a] shadow-[0_0_10px_#ff7a1a]" />
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-semibold text-white">{i.title}</span>
                  <span className="block text-[13px] text-violet-100/60">{i.severity === 'down' ? 'Offline' : 'Degraded'} for {timeAgo(i.started_at).replace(' ago', '')}. You were emailed when it started.</span>
                </span>
                <span className="hud-mono text-[11px] tracking-[0.12em] text-[#ffb27a] inline-flex items-center gap-1">INSPECT <ArrowUpRight className="w-3.5 h-3.5" /></span>
              </Link>
            ))}
            {pulse.errorsLastHour > 0 && (
              <Link to="/admin/errors" className="flex items-center gap-4 py-3 group">
                <span className="w-2 h-2 rounded-full bg-[#ff7a1a] shadow-[0_0_10px_#ff7a1a]" />
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-semibold text-white">{num(pulse.errorsLastHour)} error{pulse.errorsLastHour === 1 ? '' : 's'} in the last hour</span>
                  <span className="block text-[13px] text-violet-100/60">{pulse.crashes24h ? `${num(pulse.crashes24h)} crashes today: bugs in the app.` : 'See who was affected and why.'}</span>
                </span>
                <span className="hud-mono text-[11px] tracking-[0.12em] text-[#ffb27a] inline-flex items-center gap-1">INSPECT <ArrowUpRight className="w-3.5 h-3.5" /></span>
              </Link>
            )}
          </div>
        </section>
      )}

      {/* Service nodes */}
      <section className="hud-panel p-5">
        <div className="flex items-baseline justify-between gap-3 mb-4">
          <div className="hud-label">// Service nodes · live latency</div>
          <Link to="/admin/health" className="hud-mono text-[11px] tracking-[0.12em] text-violet-300 hover:text-white inline-flex items-center gap-1">FULL DIAGNOSTICS <ArrowUpRight className="w-3.5 h-3.5" /></Link>
        </div>
        {health.failed && !checks.length ? (
          <p className="hud-mono text-[13px] text-rose-300">&gt; health monitor not responding. open full diagnostics.</p>
        ) : !checks.length ? (
          <p className="hud-mono text-[13px] text-violet-200/60">&gt; awaiting first scan<span className="hud-caret">_</span></p>
        ) : (
          <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(210px,1fr))]">
            {checks.map((c) => <Node key={c.check_key} check={c} />)}
          </div>
        )}
      </section>

      {/* Incident log + telemetry */}
      <div className="grid lg:grid-cols-2 gap-5">
        <section className="hud-panel p-5 min-w-0">
          <div className="flex items-baseline justify-between gap-3 mb-3">
            <div className="hud-label">// Incident log</div>
            <Link to="/admin/errors" className="hud-mono text-[11px] tracking-[0.12em] text-violet-300 hover:text-white inline-flex items-center gap-1">ALL ERRORS <ArrowUpRight className="w-3.5 h-3.5" /></Link>
          </div>
          <div className="rounded-lg bg-[#04030f]/80 border border-violet-400/10 p-3 hud-mono text-[12.5px] min-h-[220px]">
            {!errors.data && <div className="text-violet-200/50">&gt; reading log<span className="hud-caret">_</span></div>}
            {errors.data && !latest.length && (
              <div className="text-emerald-300/90">&gt; no anomalies detected. standing by<span className="hud-caret">_</span></div>
            )}
            {latest.map((e) => {
              const story = explainError({ kind: e.kind, request: e.message, http_status: null, message: e.message });
              const tag = e.kind === 'crash' ? { t: 'CRIT', c: 'text-rose-400' } : e.kind === 'network' ? { t: 'LINK', c: 'text-cyan-300' } : { t: 'WARN', c: 'text-[#ffb27a]' };
              return (
                <Link key={e.id} to={`/admin/errors?issue=${e.fingerprint}`} className="block py-1.5 px-1.5 -mx-1.5 rounded hover:bg-violet-500/10 transition-colors">
                  <span className="text-violet-300/60">[{hhmm(e.created_at)}]</span>{' '}
                  <span className={`font-semibold ${tag.c}`}>{tag.t}</span>{' '}
                  <span className="text-white/90" style={{ fontFamily: 'Inter, sans-serif' }}>{story.title}</span>
                  <span className="block pl-[5.6rem] text-violet-200/45 truncate">↳ {e.company_name || e.user_email || 'signed-out visitor'} · {pageName(e.page)}</span>
                </Link>
              );
            })}
          </div>
        </section>

        <section className="hud-panel p-5 min-w-0">
          <div className="flex items-baseline justify-between gap-3 mb-4">
            <div className="hud-label">// Telemetry · 7 days</div>
            <Link to="/admin/users" className="hud-mono text-[11px] tracking-[0.12em] text-violet-300 hover:text-white inline-flex items-center gap-1">
              {o ? `${num(o.companies)} COMPANIES` : 'USERS'} <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-5">
            {[
              { label: 'Signed in', value: o ? num(o.active_logins_7d) : '--' },
              { label: 'Invoices created', value: o ? num(o.invoices_7d) : '--' },
              { label: 'New companies', value: o ? num(o.signups_7d) : '--' },
              { label: 'Billed this month', value: o ? inr(o.billed_this_month) : '--' },
            ].map((f) => (
              <div key={f.label} className="min-w-0">
                <div className="hud-display text-[28px] leading-none font-bold text-white hud-glow tabular-nums truncate">{f.value}</div>
                <div className="mt-2 h-px bg-gradient-to-r from-violet-400/60 to-transparent" />
                <div className="hud-label !text-[10px] mt-1.5">{f.label}</div>
              </div>
            ))}
          </div>
          {days.length > 0 && (
            <div className="mt-6">
              <div className="flex items-baseline justify-between hud-mono text-[10.5px] tracking-[0.12em] text-violet-200/55 uppercase mb-2">
                <span>Invoices / day · 30d</span><span>Peak {num(peak)}</span>
              </div>
              <div className="flex items-end gap-[3px] h-24" role="img" aria-label="Invoices created per day over the last 30 days">
                {days.map((d, i) => (
                  <span
                    key={d.day}
                    className="flex-1 rounded-t-[2px] min-h-[2px] transition-all hover:brightness-150"
                    style={{
                      height: `${(Number(d.invoices) / peak) * 100}%`,
                      background: i === days.length - 1 ? 'linear-gradient(to top, #c2410c, #ff7a1a)' : 'linear-gradient(to top, #6d28d9, #a78bfa)',
                      boxShadow: i === days.length - 1 ? '0 0 12px rgba(255,122,26,0.8)' : '0 0 10px rgba(139,92,246,0.45)',
                    }}
                    title={`${new Date(d.day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.invoices} invoices, ${d.signups} signups`}
                  />
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
