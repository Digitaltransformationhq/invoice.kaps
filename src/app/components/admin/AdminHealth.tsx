import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Activity, AlertTriangle, CheckCircle2, History, Loader2 } from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import { ErrorBox, LiveTag, PageHeader, Spinner, fmtDate, num, timeAgo, useLiveRefresh } from './adminUi';
import { COLOR, MUTED, WORD, Wave, time, type Point, type Status } from './AdminWave';

interface Check {
  check_key: string;
  label: string;
  category: string;
  status: Status;
  latency_ms: number | null;
  message: string | null;
  details: Record<string, any> | null;
  checked_at: string;
  uptime_24h: number | null;
  history: Array<{ s: Status; t: string; ms: number | null }>;
}

interface Incident {
  id: string;
  check_key: string;
  title: string;
  severity: 'degraded' | 'down';
  status: 'open' | 'resolved';
  last_message: string | null;
  started_at: string;
  resolved_at: string | null;
}

interface Overview {
  checks: Check[];
  last_run_at: string | null;
  last_cron_at: string | null;
  open_incidents: Incident[];
  recent_incidents: Incident[];
}

const CATEGORY_ORDER = ['Core', 'Delivery', 'Server functions', 'Integrations', 'Monitoring'];
const CATEGORY_NOTE: Record<string, string> = {
  Core: 'The database and sign-in. Everything else depends on these.',
  Delivery: 'How the app reaches people’s browsers and phones.',
  'Server functions': 'Small programs that run on the server for one job each.',
  Integrations: 'Outside companies the app relies on.',
  Monitoring: 'The watchers themselves.',
};

// What each check covers, what users notice when it fails, and the response
// time above which admin-api marks it Degraded (keep in step with the check*
// functions in supabase/functions/admin-api/index.ts).
const ABOUT: Record<string, { does: string; impact: string; slowMs?: number }> = {
  database: { does: 'Stores every company, invoice, customer and payment.', impact: 'Nothing loads or saves for anyone.', slowMs: 3000 },
  schema: { does: 'Confirms the functions and triggers the app calls still exist in the database.', impact: 'The features that use a missing function stop working.' },
  signups: { does: 'Looks for new logins from the last 24 hours that never got a company.', impact: 'New users sign up but cannot use the app.' },
  auth: { does: 'Checks email and password sign-in, and keeps people signed in.', impact: 'Nobody can sign in.', slowMs: 3000 },
  website: { does: 'Opens the live website the way a visitor would.', impact: 'The app does not open at all.', slowMs: 5000 },
  proxy: { does: 'Carries app traffic through our own domain, because some internet providers block Supabase.', impact: 'Users on blocked networks cannot sign in or save.', slowMs: 5000 },
  email: { does: 'Checks the Resend API key and that the sending domain is verified.', impact: 'No emails go out: invoices, password resets and welcomes.' },
  monitor: { does: 'Confirms the 5-minute schedule is switched on.', impact: 'Faults are only found while this page is open.' },
  user_errors: { does: 'Watches for a burst of failed requests or crashes across several users.', impact: 'Many users are hitting the same problem at once.' },
  'fn:mpin-signin': { does: 'Signs people in with their 4-digit MPIN.', impact: 'MPIN sign-in fails. Email and password still work.', slowMs: 6000 },
  'fn:send-password-reset': { does: 'Emails the password reset link.', impact: 'People who forgot their password stay locked out.', slowMs: 6000 },
  'fn:send-invoice-email': { does: 'Emails invoices to customers.', impact: 'Emailing an invoice fails. Download and WhatsApp still work.', slowMs: 6000 },
  'fn:send-welcome-email': { does: 'Sends the welcome email after signup.', impact: 'New users get no welcome email. Signup still works.', slowMs: 6000 },
  'fn:delete-account': { does: 'Deletes an account when its owner asks.', impact: 'People cannot delete their account.', slowMs: 6000 },
  'fn:send-appreciation-email': { does: 'Sends the one-off appreciation email.', impact: 'Appreciation emails are not sent. Nothing else is affected.', slowMs: 6000 },
};

function worstOf(statuses: Status[]): Status {
  if (statuses.includes('down')) return 'down';
  if (statuses.includes('degraded')) return 'degraded';
  return 'ok';
}

function duration(from: string, to?: string | null) {
  const minutes = Math.max(1, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

const percent = (v: number | null) => (v != null ? `${Number(v).toFixed(1)}%` : '—');

/** The figures the check recorded on its last run, as label / value pairs. */
function facts(check: Check): Array<{ label: string; value: ReactNode; alert?: boolean }> {
  const d = check.details;
  if (!d) return [];
  const n = (v: any) => (v == null ? '—' : num(v));
  switch (check.check_key) {
    case 'database':
      return [
        { label: 'Size', value: `${n(d.size_mb)} MB` },
        { label: 'Connections', value: `${n(d.connections)} of ${n(d.max_connections)}`, alert: d.connections / d.max_connections > 0.85 },
        { label: 'Reads served from memory', value: d.cache_hit_ratio != null ? `${d.cache_hit_ratio}%` : '—' },
        { label: 'Queries running 5+ min', value: n(d.long_queries), alert: d.long_queries > 0 },
        { label: 'Queries waiting on locks', value: n(d.waiting_locks), alert: d.waiting_locks > 20 },
      ];
    case 'schema':
      return [
        { label: 'Missing functions', value: d.missing_functions?.length ? d.missing_functions.join(', ') : 'None', alert: d.missing_functions?.length > 0 },
        { label: 'Missing triggers', value: d.missing_triggers?.length ? d.missing_triggers.join(', ') : 'None', alert: d.missing_triggers?.length > 0 },
      ];
    case 'signups':
      return [
        { label: 'Signups in 24 h', value: n(d.signups_24h) },
        { label: 'Left without a company', value: n(d.orphan_signups_24h), alert: d.orphan_signups_24h > 0 },
      ];
    case 'user_errors':
      return [
        { label: 'Errors in 15 min', value: n(d.last_15_min) },
        { label: 'Failed requests', value: `${n(d.failed_requests)} (${n(d.failed_users)} users)` },
        { label: 'Crashes', value: `${n(d.crashes)} (${n(d.crash_users)} users)` },
      ];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

function StatusChip({ status }: { status: Status }) {
  return (
    <span className="px-1.5 py-0.5 rounded-md text-[11px] font-medium flex-shrink-0" style={{ color: COLOR[status], background: `${COLOR[status]}1f` }}>
      {WORD[status]}
    </span>
  );
}

function Figure({ label, value, note }: { label: string; value: ReactNode; note: string }) {
  return (
    <div className="hud-panel px-5 py-4">
      <div className={`text-[13px] ${MUTED}`}>{label}</div>
      <div className="hud-display mt-2.5 text-[26px] leading-none font-semibold text-white tabular-nums">{value}</div>
      <div className="mt-1.5 text-[12px] text-[#6f6e7a]">{note}</div>
    </div>
  );
}

/** Pass / fail checks have no response time, so each run is one block. */
function ResultStrip({ history, hover, onHover }: { history: Check['history']; hover: number | null; onHover: (i: number | null) => void }) {
  return (
    <div className="h-20 flex items-center gap-[3px]" onMouseLeave={() => onHover(null)} role="img" aria-label={`${history.filter((h) => h.s === 'ok').length} of the last ${history.length} checks passed`}>
      {history.map((h, i) => (
        <span
          key={h.t}
          onMouseEnter={() => onHover(i)}
          className="flex-1 h-8 rounded-[3px] transition-opacity"
          style={{ background: h.s === 'ok' ? '#7c3aed' : COLOR[h.s], opacity: hover === i ? 1 : h.s === 'ok' ? 0.5 : 0.9 }}
        />
      ))}
    </div>
  );
}

function ServiceCard({ check, incidents }: { check: Check; incidents: Incident[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const about = ABOUT[check.check_key];
  const points = check.history.filter((p): p is Point => p.ms != null);
  const timed = points.length >= 2;
  const series = timed ? points : check.history;
  const at = hover != null ? series[hover] : null;
  const ms = points.map((p) => p.ms);
  const failed = check.history.filter((h) => h.s !== 'ok').length;
  const last = incidents[0];

  const stats = [
    ...(timed ? [
      { label: 'Now', value: `${num(check.latency_ms ?? ms[ms.length - 1])} ms` },
      { label: 'Average', value: `${num(Math.round(ms.reduce((a, b) => a + b, 0) / ms.length))} ms` },
      { label: 'Fastest', value: `${num(Math.min(...ms))} ms` },
      { label: 'Slowest', value: `${num(Math.max(...ms))} ms` },
    ] : []),
    { label: 'Uptime (24h)', value: percent(check.uptime_24h) },
    { label: 'Not passed', value: `${failed} of ${check.history.length}` },
  ];

  const rows: Array<{ label: string; value: ReactNode; alert?: boolean }> = [
    ...facts(check),
    ...(about?.slowMs ? [{ label: 'Counts as slow above', value: `${num(about.slowMs)} ms` }] : []),
    { label: 'Last incident', value: last ? `${fmtDate(last.started_at, true)}, ${last.status === 'open' ? 'still open' : `lasted ${duration(last.started_at, last.resolved_at)}`}` : 'None recorded', alert: last?.status === 'open' },
    { label: 'Last checked', value: timeAgo(check.checked_at) },
  ];

  return (
    <article className={`hud-panel p-5 min-w-0 flex flex-col ${check.status === 'down' ? 'is-down' : check.status === 'degraded' ? 'is-alert' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[15px] font-medium text-white">{check.label}</h3>
        <StatusChip status={check.status} />
      </div>
      {about && <p className={`mt-1 text-[13px] ${MUTED}`}>{about.does}</p>}
      {check.message && (
        <p className="mt-2 text-[13px] break-words" style={{ color: check.status === 'ok' ? 'rgba(255,255,255,0.85)' : COLOR[check.status] }}>{check.message}</p>
      )}

      <div className="mt-4">
        {!check.history.length ? (
          <div className="h-20 text-[12px] text-[#6f6e7a] flex items-center">Collecting data…</div>
        ) : timed ? (
          <Wave points={points} hover={hover} onHover={setHover} height="h-20" />
        ) : (
          <ResultStrip history={check.history} hover={hover} onHover={setHover} />
        )}
        {series.length > 0 && (
          <div className="mt-2 flex items-center justify-between gap-2 text-[11.5px] text-[#6f6e7a] tabular-nums">
            <span>{time(new Date(series[0].t), false)}</span>
            {at ? (
              <span className="text-white/85">
                {time(new Date(at.t), false)}{at.ms != null && ` · ${num(at.ms)} ms`} · <span style={{ color: COLOR[at.s] }}>{WORD[at.s]}</span>
              </span>
            ) : (
              <span>{timed ? 'Response time' : 'Passed or failed'}, last {series.length} checks</span>
            )}
            <span>{time(new Date(series[series.length - 1].t), false)}</span>
          </div>
        )}
      </div>

      <dl className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-px rounded-xl overflow-hidden bg-[#1b1a22]">
        {stats.map((s) => (
          <div key={s.label} className="px-3.5 py-2.5">
            <dt className={`text-[11.5px] ${MUTED}`}>{s.label}</dt>
            <dd className="mt-0.5 text-[14px] font-medium text-white tabular-nums">{s.value}</dd>
          </div>
        ))}
      </dl>

      <dl className="mt-3 divide-y divide-white/[0.06] text-[13px]">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-4 py-2">
            <dt className={`flex-shrink-0 ${MUTED}`}>{r.label}</dt>
            <dd className={`text-right min-w-0 break-words tabular-nums ${r.alert ? 'text-[#ff9a52]' : 'text-white/90'}`}>{r.value}</dd>
          </div>
        ))}
      </dl>

      {about && (
        <p className={`mt-auto pt-3 text-[12.5px] ${MUTED}`}><span className="text-white/80">If this fails:</span> {about.impact}</p>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function AdminHealth() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const health = (await adminApi<{ health: Overview }>('health_status')).health;
      setData(health);
      setError('');
      return health;
    } catch (err: any) {
      setError(/admin_health_overview|does not exist|schema cache/i.test(err?.message || '')
        ? 'System health is not set up yet. Run supabase/sql/supabase_system_health.sql in the Supabase SQL Editor.'
        : err?.message || 'Could not load system health');
      return null;
    }
  }, []);

  const runNow = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    try {
      await adminApi('health_run');
      await load();
    } catch {
      /* the next tick tries again; the error shows from load() */
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, [load]);

  // Live: read the latest results every 15 s, and while the page is open run
  // a fresh set of checks whenever the last run is older than 2 minutes
  // (the scheduler runs them every 5 minutes on its own).
  const tick = useCallback(async () => {
    const health = await load();
    if (health && (!health.last_run_at || Date.now() - Date.parse(health.last_run_at) > 2 * 60_000)) runNow();
  }, [load, runNow]);

  useEffect(() => {
    tick();
  }, [tick]);
  useLiveRefresh(tick, 15_000);

  const checks = data?.checks || [];
  const overall = worstOf(checks.map((c) => c.status));
  const up = checks.filter((c) => c.status === 'ok').length;
  const uptimes = checks.filter((c) => c.uptime_24h != null).map((c) => Number(c.uptime_24h));
  const slowest = checks.filter((c) => c.latency_ms != null).sort((a, b) => b.latency_ms! - a.latency_ms!)[0];
  const incidents = data ? [...data.open_incidents, ...data.recent_incidents] : [];
  const cronStale = data && (!data.last_cron_at || Date.now() - Date.parse(data.last_cron_at) > 15 * 60_000);
  const categories = CATEGORY_ORDER.concat([...new Set(checks.map((c) => c.category))].filter((c) => !CATEGORY_ORDER.includes(c)))
    .map((cat) => ({ cat, checks: checks.filter((c) => c.category === cat) }))
    .filter((g) => g.checks.length);

  return (
    <div className="max-w-[1280px]">
      <PageHeader
        eyebrow="Monitor"
        title="System health"
        subtitle="Checked automatically every 5 minutes. You get an email when something breaks and when it recovers."
        actions={running
          ? <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking…</span>
          : <LiveTag />}
      />

      {error && <div className="mb-4"><ErrorBox message={error} onRetry={load} /></div>}
      {!data && !error && <Spinner />}

      {data && (
        <div className="space-y-4">
          <section className={`hud-panel px-5 py-4 flex items-center gap-3.5 ${overall === 'down' ? 'is-down' : overall === 'degraded' ? 'is-alert' : ''}`}>
            {!checks.length
              ? <Activity className={`w-6 h-6 flex-shrink-0 ${MUTED}`} />
              : overall === 'ok'
                ? <CheckCircle2 className="w-6 h-6 flex-shrink-0" style={{ color: COLOR.ok }} />
                : <AlertTriangle className="w-6 h-6 flex-shrink-0" style={{ color: COLOR[overall] }} />}
            <div className="min-w-0">
              <h2 className="hud-display text-[20px] leading-tight font-semibold text-white">
                {!checks.length ? 'No checks have run yet' : overall === 'ok' ? 'All systems operational' : overall === 'degraded' ? 'Some systems are degraded' : 'Something is down'}
              </h2>
              <p className={`mt-0.5 text-[13px] ${MUTED}`}>
                Last check {data.last_run_at ? `${timeAgo(data.last_run_at)} (${fmtDate(data.last_run_at, true)})` : 'never'}
              </p>
            </div>
          </section>

          {cronStale && checks.length > 0 && (
            <ErrorBox message="Automatic checks have not run in the last 15 minutes, so faults are only found when this page is open. Re-run supabase/sql/supabase_system_health.sql, and check that the pg_cron and pg_net extensions are enabled." />
          )}

          {data.open_incidents.length > 0 && (
            <section className="rounded-2xl bg-[#ff7a1a]/[0.08] border border-[#ff7a1a]/30 px-5 py-1.5 divide-y divide-[#ff7a1a]/15">
              {data.open_incidents.map((i) => (
                <div key={i.id} className="flex items-start gap-3 py-3 text-[14px]">
                  <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: COLOR[i.severity] }} />
                  <div className="min-w-0">
                    <span className="font-medium text-white">{i.title}</span>
                    <span className="text-[#c9b8ab]"> · {WORD[i.severity].toLowerCase()} for {duration(i.started_at)}, since {fmtDate(i.started_at, true)}</span>
                    {i.last_message && <div className="mt-0.5 text-[13px] text-[#c9b8ab] break-words">{i.last_message}</div>}
                  </div>
                </div>
              ))}
            </section>
          )}

          {checks.length > 0 && (
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
              <Figure label="Services up" value={`${up} of ${checks.length}`} note="right now" />
              <Figure label="Average uptime" value={uptimes.length ? percent(uptimes.reduce((a, b) => a + b, 0) / uptimes.length) : '—'} note="all services, last 24 hours" />
              <Figure label="Slowest response" value={slowest ? `${num(slowest.latency_ms!)} ms` : '—'} note={slowest ? slowest.label : 'nothing timed yet'} />
              <Figure label="Open incidents" value={num(data.open_incidents.length)} note={data.recent_incidents[0] ? `last one ${timeAgo(data.recent_incidents[0].started_at)}` : 'none recorded before'} />
            </div>
          )}

          {categories.map(({ cat, checks: group }) => (
            <section key={cat} className="pt-4">
              <h2 className="text-[16px] font-semibold text-white">{cat}</h2>
              {CATEGORY_NOTE[cat] && <p className={`mt-0.5 text-[13px] ${MUTED}`}>{CATEGORY_NOTE[cat]}</p>}
              <div className="mt-3 grid lg:grid-cols-2 gap-4">
                {group.map((c) => (
                  <ServiceCard key={c.check_key} check={c} incidents={incidents.filter((i) => i.check_key === c.check_key)} />
                ))}
              </div>
            </section>
          ))}

          <section className="hud-panel p-5">
            <h2 className="flex items-center gap-2 text-[14px] font-medium text-white/90"><History className={`w-4 h-4 ${MUTED}`} /> Past incidents</h2>
            {data.recent_incidents.length ? (
              <div className="mt-2 divide-y divide-white/[0.06]">
                {data.recent_incidents.map((i) => (
                  <div key={i.id} className="py-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px]">
                    <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: COLOR[i.severity] }} />
                    <span className="text-white">{i.title}</span>
                    <span className={`ml-auto text-[12.5px] tabular-nums ${MUTED}`}>{fmtDate(i.started_at, true)} · lasted {duration(i.started_at, i.resolved_at)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className={`mt-3 text-[13.5px] ${MUTED}`}>No incidents yet.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
