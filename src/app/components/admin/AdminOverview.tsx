import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Layers, Megaphone, Search, ToggleRight } from 'lucide-react';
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
  active_companies: number;
  invoices_7d: number;
  signups_7d: number;
  billed_this_month: number;
  active_logins_7d: number;
  active_companies_7d: number;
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

const TICK: Record<Status, string> = { ok: 'bg-emerald-400', degraded: 'bg-amber-400', down: 'bg-red-500' };
const time = (v: string) => new Date(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

// ---------------------------------------------------------------------------
// The board: every service, its last 48 checks, on the brand's navy.
// ---------------------------------------------------------------------------

function ServiceRow({ check }: { check: Check }) {
  const cells = check.history.slice(-48);
  const pad = Math.max(0, 48 - cells.length);
  const bad = check.status !== 'ok';
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_minmax(8rem,1fr)_2.75rem] items-center gap-3 py-[3px]" title={check.message || ''}>
      <span className={`text-[13px] truncate ${bad ? 'text-[#FFB27A] font-semibold' : 'text-white/80'}`}>{check.label}</span>
      <span className="flex gap-px h-[16px]">
        {Array.from({ length: pad }).map((_, i) => <span key={`p${i}`} className="flex-1 rounded-[2px] bg-white/[0.07]" />)}
        {cells.map((h, i) => (
          <span
            key={i}
            className={`flex-1 rounded-[2px] ${TICK[h.s]} ${h.s === 'ok' ? 'opacity-80' : ''}`}
            title={`${time(h.t)} · ${h.s === 'ok' ? 'working' : h.s}${h.ms != null ? ` · ${h.ms} ms` : ''}`}
          />
        ))}
      </span>
      <span className={`text-[12px] text-right tabular-nums ${bad ? 'text-[#FFB27A]' : 'text-white/50'}`}>
        {check.uptime_24h != null ? `${Math.round(check.uptime_24h)}%` : '—'}
      </span>
    </div>
  );
}

function Board() {
  const pulse = usePulse();
  const level = pulseLevel(pulse);
  const health = useLive<Health>('health_status', (r) => r.health, 30_000);
  const checks = health.data?.checks || [];
  const down = checks.filter((c) => c.status === 'down');
  const degraded = checks.filter((c) => c.status === 'degraded');
  const healthy = checks.length - down.length - degraded.length;

  const headline = !pulse.loaded && !health.data
    ? 'Checking the platform…'
    : down.length
      ? `${down.map((c) => c.label).slice(0, 2).join(' and ')}${down.length > 2 ? ` and ${down.length - 2} more` : ''} ${down.length === 1 ? 'is' : 'are'} down.`
      : pulse.incidents.length
        ? `${pulse.incidents.length === 1 ? 'One thing needs' : `${pulse.incidents.length} things need`} you.`
        : pulse.errorsLastHour
          ? `Users hit ${pulse.errorsLastHour} error${pulse.errorsLastHour === 1 ? '' : 's'} in the last hour.`
          : 'Everything is running.';

  const light = level === 'down' ? 'bg-red-500' : level === 'degraded' ? 'bg-[#FF7A1A]' : 'bg-emerald-400';

  return (
    <section className="-mx-4 sm:-mx-6 -mt-4 sm:-mt-6 mb-8 bg-[#1F1B47] dark:bg-[#11102b] text-white">
      <div className="px-4 sm:px-6 lg:px-8 pt-8 pb-7 grid xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-x-10 gap-y-8">
        {/* What is true right now, and the first thing to do */}
        <div className="min-w-0 flex flex-col">
          <div className="flex items-center gap-2 text-[13px] text-white/60">
            <span className="relative inline-flex w-2.5 h-2.5">
              <span className={`absolute inset-0 rounded-full ${light} animate-ping opacity-50`} />
              <span className={`relative inline-flex w-2.5 h-2.5 rounded-full ${light}`} />
            </span>
            Live · {health.data?.last_run_at ? `checked ${timeAgo(health.data.last_run_at)}` : 'waiting for the first check'}
          </div>
          <h1 className="mt-3 text-[34px] sm:text-[44px] leading-[1.05] font-semibold tracking-[-0.02em]">{headline}</h1>
          <p className="mt-3 text-[15px] text-white/65 max-w-[34rem]">
            {checks.length ? `${healthy} of ${checks.length} services healthy` : 'No health checks yet'}
            {' · '}{num(pulse.errorsLastHour)} error{pulse.errorsLastHour === 1 ? '' : 's'} in the last hour
            {pulse.usersAffected24h ? ` · ${num(pulse.usersAffected24h)} user${pulse.usersAffected24h === 1 ? '' : 's'} affected today` : ''}
          </p>

          <button
            onClick={openFinder}
            className="mt-7 w-full max-w-[34rem] h-14 flex items-center gap-3 px-4 rounded-xl bg-white text-[#1F1B47] text-left shadow-[0_18px_40px_-18px_rgba(0,0,0,0.6)] hover:ring-4 hover:ring-white/15 transition"
          >
            <Search className="w-5 h-5 text-[#7C3AED]" />
            <span className="flex-1 min-w-0">
              <span className="block text-[15px] font-semibold">Who needs help?</span>
              <span className="block text-[12.5px] text-slate-500 truncate">Name, company, phone, email or GSTIN</span>
            </span>
            <kbd className="hidden sm:inline text-[11px] font-semibold text-slate-500 border border-slate-200 rounded px-1.5 py-0.5">Ctrl K</kbd>
          </button>

          <div className="mt-4 flex flex-wrap gap-2">
            {[
              { to: '/admin/communication', icon: Megaphone, label: 'Post a banner' },
              { to: '/admin/features', icon: ToggleRight, label: 'Switch a module off' },
              { to: '/admin/bulk', icon: Layers, label: 'Change a setting for everyone' },
            ].map((a) => (
              <Link key={a.to} to={a.to} className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[13px] text-white/90 transition-colors">
                <a.icon className="w-4 h-4 text-white/60" /> {a.label}
              </Link>
            ))}
          </div>
        </div>

        {/* Every service, last 4 hours */}
        <div className="min-w-0">
          <div className="flex items-baseline justify-between mb-2">
            <span className="text-[13px] text-white/60">
              Services{checks[0]?.history[0] ? ` · since ${time(checks[0].history.slice(-48)[0].t)}` : ''}
            </span>
            <Link to="/admin/health" className="text-[13px] text-white/80 hover:text-white inline-flex items-center gap-1">Health details <ArrowRight className="w-3.5 h-3.5" /></Link>
          </div>
          {health.failed && !checks.length ? (
            <p className="text-sm text-white/60 py-6">Health monitoring isn’t answering. Open System health to see why.</p>
          ) : !checks.length ? (
            <p className="text-sm text-white/60 py-6">Waiting for the first checks…</p>
          ) : (
            <div>
              {[...down, ...degraded, ...checks.filter((c) => c.status === 'ok')].map((c) => <ServiceRow key={c.check_key} check={c} />)}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Needs you: only shown when something does.
// ---------------------------------------------------------------------------

function NeedsYou() {
  const pulse = usePulse();
  const rows = [
    ...pulse.incidents.map((i) => ({
      key: `i-${i.title}`,
      title: i.title,
      detail: `${i.severity === 'down' ? 'Down' : 'Slow or failing'} for ${timeAgo(i.started_at).replace(' ago', '')}. You were emailed when it started.`,
      to: '/admin/health',
      action: 'See what failed',
    })),
    ...(pulse.errorsLastHour > 0 ? [{
      key: 'errors',
      title: `${num(pulse.errorsLastHour)} error${pulse.errorsLastHour === 1 ? '' : 's'} in the last hour`,
      detail: pulse.crashes24h ? `${num(pulse.crashes24h)} were crashes today. Those are bugs in the app.` : 'Open them to see who was affected and why.',
      to: '/admin/errors',
      action: 'Open errors',
    }] : []),
  ];
  if (!rows.length) return null;
  return (
    <section className="mb-8">
      <h2 className="text-[20px] font-semibold tracking-tight mb-3">Needs you</h2>
      <div className="rounded-xl border border-[#FF7A1A]/40 bg-[#FF7A1A]/[0.06] divide-y divide-[#FF7A1A]/20">
        {rows.map((r) => (
          <Link key={r.key} to={r.to} className="group flex items-center gap-4 px-5 py-4 hover:bg-[#FF7A1A]/[0.06] transition-colors">
            <span className="w-2.5 h-2.5 rounded-full bg-[#FF7A1A] flex-shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block text-[15px] font-semibold">{r.title}</span>
              <span className="block text-[13px] text-muted-foreground">{r.detail}</span>
            </span>
            <span className="text-[13px] font-semibold text-[#C2410C] dark:text-[#FF8A2A] inline-flex items-center gap-1 whitespace-nowrap">
              {r.action} <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Errors coming in, as a feed
// ---------------------------------------------------------------------------

function ErrorFeed() {
  const errors = useLive<LatestError[]>('errors_summary', (r) => r.summary?.latest || [], 15_000);
  const list = errors.data || [];
  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between mb-3">
        <h2 className="text-[20px] font-semibold tracking-tight">Latest errors</h2>
        <Link to="/admin/errors" className="text-[13px] font-semibold text-accent inline-flex items-center gap-1 hover:underline">All errors <ArrowRight className="w-3.5 h-3.5" /></Link>
      </div>
      {errors.data && !list.length ? (
        <p className="text-[15px] text-muted-foreground py-6 border-t border-border">No open errors. When a user hits one, it appears here within seconds.</p>
      ) : (
        <ol className="border-t border-border">
          {list.map((e) => (
            <li key={e.id}>
              <Link to={`/admin/errors?issue=${e.fingerprint}`} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 py-3 border-b border-border hover:bg-violet-50/60 dark:hover:bg-violet-500/[0.06] transition-colors px-1">
                <span className="text-[13px] tabular-nums text-muted-foreground pt-px">{time(e.created_at)}</span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium truncate">{explainError({ kind: e.kind, request: e.message, http_status: null, message: e.message }).title}</span>
                  <span className="block text-[13px] text-muted-foreground truncate">
                    {e.company_name || e.user_email || 'Signed-out visitor'} · {pageName(e.page)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
          {!errors.data && <li className="py-6 text-sm text-muted-foreground">Loading…</li>}
        </ol>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The platform this week: big figures, one chart
// ---------------------------------------------------------------------------

function ThisWeek() {
  const overview = useLive<Overview>('overview', (r) => r.overview, 60_000);
  const o = overview.data;
  const days = o?.daily || [];
  const max = useMemo(() => Math.max(1, ...days.map((d) => Number(d.invoices) || 0)), [days]);
  const figures = o ? [
    { value: num(o.active_logins_7d), label: 'people signed in' },
    { value: num(o.invoices_7d), label: 'invoices created' },
    { value: num(o.signups_7d), label: 'new companies' },
    { value: inr(o.billed_this_month), label: 'billed this month' },
  ] : [];

  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between mb-3">
        <h2 className="text-[20px] font-semibold tracking-tight">This week</h2>
        <Link to="/admin/users" className="text-[13px] font-semibold text-accent inline-flex items-center gap-1 hover:underline">
          {o ? `${num(o.companies)} companies` : 'Users'} <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
      <div className="grid grid-cols-2 border-t border-l border-border">
        {(figures.length ? figures : Array.from({ length: 4 }, () => ({ value: '…', label: '' }))).map((f, i) => (
          <div key={i} className="border-b border-r border-border px-4 py-4">
            <div className="text-[30px] leading-none font-semibold tracking-[-0.02em] tabular-nums">{f.value}</div>
            <div className="mt-1.5 text-[13px] text-muted-foreground">{f.label}</div>
          </div>
        ))}
      </div>
      {days.length > 0 && (
        <div className="mt-5">
          <div className="flex items-baseline justify-between text-[13px] text-muted-foreground mb-2">
            <span>Invoices per day, last 30 days</span>
            <span className="tabular-nums">peak {num(max)}</span>
          </div>
          <div className="flex items-end gap-[3px] h-20" role="img" aria-label="Invoices created per day over the last 30 days">
            {days.map((d) => (
              <span
                key={d.day}
                className="flex-1 rounded-t-[3px] bg-[#7C3AED] hover:bg-[#FF7A1A] transition-colors min-h-[2px]"
                style={{ height: `${(Number(d.invoices) / max) * 100}%` }}
                title={`${new Date(d.day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.invoices} invoices, ${d.signups} signups`}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function AdminOverview() {
  return (
    <>
      <Board />
      <NeedsYou />
      <div className="grid lg:grid-cols-2 gap-x-10 gap-y-10">
        <ErrorFeed />
        <ThisWeek />
      </div>
    </>
  );
}
