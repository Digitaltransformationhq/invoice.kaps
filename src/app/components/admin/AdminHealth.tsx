import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Activity, CheckCircle2, CircleAlert, OctagonAlert, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import { Badge, Button, Card, ErrorBox, PageHeader, Spinner, fmtDate, timeAgo } from './adminUi';
import { LiveDot } from './AdminErrors';

type Status = 'ok' | 'degraded' | 'down';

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

export interface HealthBrief {
  open_incidents: Array<{ severity: 'degraded' | 'down'; title: string; started_at: string }>;
  worst: Status;
  last_run_at: string | null;
}

const STATUS_STYLE: Record<Status, { dot: string; text: string; label: string; tone: 'green' | 'amber' | 'red' }> = {
  ok: { dot: 'bg-emerald-500', text: 'text-emerald-700', label: 'Operational', tone: 'green' },
  degraded: { dot: 'bg-amber-500', text: 'text-amber-700', label: 'Degraded', tone: 'amber' },
  down: { dot: 'bg-red-600', text: 'text-red-700', label: 'Down', tone: 'red' },
};

const CATEGORY_ORDER = ['Core', 'Delivery', 'Server functions', 'Integrations', 'Monitoring'];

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

/** Polls while visible. */
function usePoll(callback: () => void, ms: number) {
  const saved = useRef(callback);
  saved.current = callback;
  useEffect(() => {
    const tick = () => document.visibilityState === 'visible' && saved.current();
    const timer = window.setInterval(tick, ms);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [ms]);
}

function StatusIcon({ status, className = 'w-5 h-5' }: { status: Status; className?: string }) {
  if (status === 'down') return <OctagonAlert className={`${className} text-red-600`} />;
  if (status === 'degraded') return <CircleAlert className={`${className} text-amber-600`} />;
  return <CheckCircle2 className={`${className} text-emerald-600`} />;
}

/** Last results as small bars, oldest left. Each bar is one run. */
function HistoryBar({ history }: { history: Check['history'] }) {
  const cells = history.slice(-48);
  return (
    <div className="flex items-end gap-[2px] h-5" aria-label="Recent results, oldest first">
      {Array.from({ length: Math.max(0, 48 - cells.length) }).map((_, i) => (
        <span key={`e${i}`} className="w-[5px] h-full rounded-sm bg-muted" />
      ))}
      {cells.map((h, i) => (
        <span
          key={i}
          title={`${new Date(h.t).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })} · ${STATUS_STYLE[h.s].label}${h.ms != null ? ` · ${h.ms} ms` : ''}`}
          className={`w-[5px] h-full rounded-sm ${STATUS_STYLE[h.s].dot}`}
        />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview card
// ---------------------------------------------------------------------------

export function SystemHealthCard() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData((await adminApi<{ health: Overview }>('health_status')).health);
      setError('');
    } catch (err: any) {
      setError(/admin_health_overview|does not exist|schema cache/i.test(err?.message || '')
        ? 'System health is not set up yet. Run supabase/sql/supabase_system_health.sql in the Supabase SQL Editor.'
        : err?.message || 'Could not load system health');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  usePoll(load, 30_000);

  const overall = data ? worstOf(data.checks.map((c) => c.status)) : 'ok';
  const style = STATUS_STYLE[overall];
  const problems = data?.checks.filter((c) => c.status !== 'ok') || [];

  return (
    <section className={`bg-card border rounded-xl ${overall === 'down' ? 'border-red-300' : overall === 'degraded' ? 'border-amber-300' : 'border-border'}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-border">
        <h2 className="text-sm font-semibold inline-flex items-center gap-2"><Activity className="w-4 h-4" /> System health</h2>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><LiveDot on={!error} /> {data?.last_run_at ? `checked ${timeAgo(data.last_run_at)}` : 'no checks yet'}</span>
          <Link to="/admin/health" className="text-accent hover:underline">Details</Link>
        </div>
      </header>
      <div className="p-5">
        {error && <ErrorBox message={error} onRetry={load} />}
        {!data && !error && <Spinner />}
        {data && (
          data.checks.length === 0 ? (
            <p className="text-sm text-muted-foreground">No checks have run yet. Open <Link to="/admin/health" className="text-accent hover:underline">System health</Link> and click "Run checks now".</p>
          ) : (
            <div className="space-y-3">
              <div className={`flex items-center gap-2 text-sm font-medium ${style.text}`}>
                <StatusIcon status={overall} />
                {overall === 'ok' ? 'All systems operational' : overall === 'degraded' ? 'Some systems are degraded' : 'Something is down'}
                {data.open_incidents.length > 0 && <Badge tone="red">{data.open_incidents.length} open incident{data.open_incidents.length === 1 ? '' : 's'}</Badge>}
              </div>
              {problems.length > 0 && (
                <ul className="space-y-1.5">
                  {problems.map((c) => (
                    <li key={c.check_key} className="flex items-start gap-2 text-sm">
                      <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${STATUS_STYLE[c.status].dot}`} />
                      <span><strong className="font-medium">{c.label}:</strong> <span className="text-muted-foreground">{c.message}</span></span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {data.checks.map((c) => (
                  <span key={c.check_key} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" title={c.message || ''}>
                    <span className={`w-2 h-2 rounded-full ${STATUS_STYLE[c.status].dot}`} /> {c.label}
                  </span>
                ))}
              </div>
            </div>
          )
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function AdminHealth() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const autoRan = useRef(false);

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

  const runNow = useCallback(async (quiet = false) => {
    setRunning(true);
    try {
      const result = await adminApi<{ checks: Array<{ status: Status }> }>('health_run');
      const bad = result.checks.filter((c) => c.status !== 'ok').length;
      if (!quiet) {
        if (bad) toast.warning(`${bad} check${bad === 1 ? '' : 's'} need attention`);
        else toast.success('All checks passed');
      }
      await load();
    } catch (err: any) {
      if (!quiet) toast.error(err?.message || 'Checks failed to run');
    } finally {
      setRunning(false);
    }
  }, [load]);

  // Open the page → fresh results if the last run is older than 2 minutes.
  useEffect(() => {
    load().then((health) => {
      if (autoRan.current || !health) return;
      autoRan.current = true;
      if (!health.last_run_at || Date.now() - Date.parse(health.last_run_at) > 2 * 60_000) runNow(true);
    });
  }, [load, runNow]);
  usePoll(load, 30_000);

  const overall = data ? worstOf(data.checks.map((c) => c.status)) : 'ok';
  const cronStale = data && (!data.last_cron_at || Date.now() - Date.parse(data.last_cron_at) > 15 * 60_000);
  const categories = data
    ? CATEGORY_ORDER.concat([...new Set(data.checks.map((c) => c.category))].filter((c) => !CATEGORY_ORDER.includes(c)))
        .map((cat) => ({ cat, checks: data.checks.filter((c) => c.category === cat) }))
        .filter((g) => g.checks.length)
    : [];

  return (
    <>
      <PageHeader
        title="System health"
        subtitle="Checked automatically every 5 minutes. You get an email when something breaks and when it recovers."
        actions={<Button variant="primary" onClick={() => runNow(false)} busy={running}><RefreshCw className="w-3.5 h-3.5" /> Run checks now</Button>}
      />

      {error && <ErrorBox message={error} onRetry={load} />}
      {!data && !error && <Spinner />}

      {data && (
        <div className="space-y-4">
          <div className={`flex flex-wrap items-center gap-3 rounded-xl border px-5 py-4 ${overall === 'down' ? 'border-red-300 bg-red-50' : overall === 'degraded' ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
            <StatusIcon status={overall} className="w-6 h-6" />
            <div className="flex-1 min-w-0">
              <div className={`font-semibold ${STATUS_STYLE[overall].text}`}>
                {data.checks.length === 0 ? 'No checks have run yet' : overall === 'ok' ? 'All systems operational' : overall === 'degraded' ? 'Some systems are degraded' : 'Something is down'}
              </div>
              <div className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                <LiveDot /> Last check {data.last_run_at ? `${timeAgo(data.last_run_at)} (${fmtDate(data.last_run_at, true)})` : 'never'}
              </div>
            </div>
          </div>

          {cronStale && data.checks.length > 0 && (
            <ErrorBox message="Automatic checks have not run in the last 15 minutes, so faults are only found when this page is open. Re-run supabase/sql/supabase_system_health.sql, and check that the pg_cron and pg_net extensions are enabled." />
          )}

          {data.open_incidents.length > 0 && (
            <Card title={<span className="inline-flex items-center gap-2 text-red-700"><OctagonAlert className="w-4 h-4" /> Open incidents</span>}>
              <div className="divide-y divide-border">
                {data.open_incidents.map((i) => (
                  <div key={i.id} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={i.severity === 'down' ? 'red' : 'amber'}>{i.severity === 'down' ? 'Down' : 'Degraded'}</Badge>
                      <span className="font-medium">{i.title}</span>
                      <span className="ml-auto text-xs text-muted-foreground">for {duration(i.started_at)} · since {fmtDate(i.started_at, true)}</span>
                    </div>
                    {i.last_message && <div className="text-muted-foreground mt-1">{i.last_message}</div>}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {categories.map(({ cat, checks }) => (
            <Card key={cat} title={cat}>
              <div className="divide-y divide-border">
                {checks.map((c) => (
                  <div key={c.check_key} className="py-3 grid md:grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-2 items-center">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <StatusIcon status={c.status} className="w-4 h-4" />
                        <span className="text-sm font-medium">{c.label}</span>
                        <Badge tone={STATUS_STYLE[c.status].tone}>{STATUS_STYLE[c.status].label}</Badge>
                        {c.latency_ms != null && <span className="text-xs text-muted-foreground tabular-nums">{c.latency_ms} ms</span>}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5 break-words">{c.message}</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <HistoryBar history={c.history} />
                      <span className="text-xs tabular-nums w-14 text-right" title="Share of checks that passed in the last 24 hours">
                        {c.uptime_24h != null ? `${c.uptime_24h}%` : '—'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ))}

          <Card title="Past incidents">
            {data.recent_incidents.length ? (
              <div className="divide-y divide-border">
                {data.recent_incidents.map((i) => (
                  <div key={i.id} className="py-2 text-sm flex flex-wrap items-center gap-2">
                    <Badge tone="green">Resolved</Badge>
                    <span>{i.title}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{fmtDate(i.started_at, true)} · lasted {duration(i.started_at, i.resolved_at)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No incidents yet.</p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
