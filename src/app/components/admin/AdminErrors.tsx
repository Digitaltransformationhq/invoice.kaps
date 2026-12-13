import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { Bug, CheckCircle2, ChevronDown, ChevronUp, EyeOff, LifeBuoy, RotateCcw, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import { AssistDialog } from './AdminAssist';
import {
  Badge, Button, Card, ConfirmDialog, ErrorBox, IconTile, LiveDot, LiveTag, Modal, PageHeader, Spinner, fmtDate, inputClass, num, surface, tableHeadClass, timeAgo, useLiveRefresh,
} from './adminUi';

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

export type ErrorKind = 'crash' | 'api' | 'shown' | 'network';

export const KIND_INFO: Record<ErrorKind, { label: string; tone: 'red' | 'amber' | 'violet' | 'blue'; help: string }> = {
  crash: { label: 'Crash', tone: 'red', help: 'A screen broke or code threw an error' },
  api: { label: 'Server', tone: 'amber', help: 'The database or a server function refused a request' },
  network: { label: 'Network', tone: 'blue', help: 'The request never reached the server (offline, blocked)' },
  shown: { label: 'Shown to user', tone: 'violet', help: 'An error message the user saw on screen' },
};

export function KindBadge({ kind }: { kind: string }) {
  const info = KIND_INFO[kind as ErrorKind];
  return info ? <Badge tone={info.tone}>{info.label}</Badge> : <Badge>{kind}</Badge>;
}

const usePolling = useLiveRefresh;
export { LiveDot };

interface ErrorEventRow {
  id: string;
  created_at: string;
  fingerprint: string;
  kind: ErrorKind;
  message: string;
  detail: string | null;
  page: string | null;
  request: string | null;
  http_status: number | null;
  company_id: string | null;
  company_name: string | null;
  user_email: string | null;
  user_role: string | null;
  platform: string | null;
  user_agent: string | null;
  app_build: string | null;
  breadcrumbs: Array<{ t: string; at: string }> | null;
}

// ---------------------------------------------------------------------------
// Overview card
// ---------------------------------------------------------------------------

interface Summary {
  last_hour: number;
  last_24h: number;
  crashes_24h: number;
  open_issues: number;
  users_affected_24h: number;
  hourly: Array<{ hour: string; count: number }>;
  latest: Array<Pick<ErrorEventRow, 'id' | 'created_at' | 'kind' | 'message' | 'fingerprint' | 'page' | 'company_id' | 'company_name' | 'user_email'>>;
}

export function LiveErrorsCard() {
  const navigate = useNavigate();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [updated, setUpdated] = useState<Date | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await adminApi<{ summary: Summary }>('errors_summary');
      setSummary(result.summary);
      setUpdated(new Date());
      setError('');
    } catch (err: any) {
      setError(/admin_error_summary|does not exist|schema cache/i.test(err?.message || '')
        ? 'Error monitoring is not set up yet. Run supabase/sql/supabase_error_monitoring.sql in the Supabase SQL Editor.'
        : err?.message || 'Could not load errors');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  usePolling(load, 15_000);

  const tone = !summary ? 'default' : summary.crashes_24h > 0 ? 'danger' : summary.last_hour > 0 ? 'warning' : 'default';

  return (
    <section className={surface(tone)}>
      <header className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-violet-100 dark:border-violet-400/10">
        <h2 className="text-[14px] font-semibold tracking-tight inline-flex items-center gap-2.5">
          <IconTile tone={tone === 'danger' ? 'red' : tone === 'warning' ? 'amber' : 'violet'} size="sm"><Bug /></IconTile> Live errors in user accounts
        </h2>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><LiveDot on={!error} /> {updated ? `updated ${updated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'connecting…'}</span>
          <Link to="/admin/errors" className="font-semibold text-accent hover:underline">Open all</Link>
        </div>
      </header>
      <div className="p-5">
        {error && <ErrorBox message={error} onRetry={load} />}
        {!summary && !error && <Spinner />}
        {summary && (
          <div className="grid lg:grid-cols-[1fr_1.4fr] gap-5">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Metric label="Last hour" value={summary.last_hour} alert={summary.last_hour > 0} />
                <Metric label="Last 24 hours" value={summary.last_24h} />
                <Metric label="Crashes (24h)" value={summary.crashes_24h} alert={summary.crashes_24h > 0} />
                <Metric label="Users affected (24h)" value={summary.users_affected_24h} />
              </div>
              <div>
                <div className="text-xs text-muted-foreground mb-1">Errors per hour, last 24 hours · {num(summary.open_issues)} open issues this week</div>
                <div className="h-20" role="img" aria-label={`${summary.last_24h} errors in the last 24 hours`}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={summary.hourly} margin={{ top: 2, right: 0, left: 0, bottom: 0 }} barCategoryGap={2}>
                      <XAxis dataKey="hour" hide />
                      <Tooltip
                        cursor={{ fill: 'currentColor', fillOpacity: 0.05 }}
                        labelFormatter={(v) => new Date(v as string).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                        formatter={(v) => [num(v as number), 'Errors']}
                        contentStyle={{ fontSize: 12, borderRadius: 8 }}
                      />
                      <Bar dataKey="count" fill="#dc2626" radius={[3, 3, 0, 0]} maxBarSize={14} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground mb-2">Latest</div>
              {summary.latest.length ? (
                <ul className="divide-y divide-border border border-border rounded-lg">
                  {summary.latest.map((e) => (
                    <li key={e.id}>
                      <button
                        onClick={() => navigate(`/admin/errors?issue=${e.fingerprint}`)}
                        className="w-full text-left px-3 py-2 hover:bg-muted/40 flex items-start gap-2"
                      >
                        <KindBadge kind={e.kind} />
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13px] truncate">{e.message}</span>
                          <span className="block text-xs text-muted-foreground truncate">
                            {e.company_name || e.user_email || 'Signed-out visitor'} · {e.page || ''}
                          </span>
                        </span>
                        <span className="text-xs text-muted-foreground whitespace-nowrap">{timeAgo(e.created_at)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex items-center gap-2 text-sm text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-lg px-3 py-3">
                  <CheckCircle2 className="w-4 h-4" /> No open errors. Everything is running smoothly.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function Metric({ label, value, alert = false }: { label: string; value: number; alert?: boolean }) {
  return (
    <div className={`rounded-xl border px-3 py-2 ${alert ? 'border-red-200 bg-red-50/60 dark:border-red-500/30 dark:bg-red-500/10' : 'border-violet-100 bg-violet-50/40 dark:border-violet-400/15 dark:bg-violet-500/[0.04]'}`}>
      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`text-xl font-semibold tabular-nums ${alert ? 'text-red-600' : ''}`}>{num(value)}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// One event, expandable
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Plain-language reading of an error: what happened, and what to do about it.
// ---------------------------------------------------------------------------

const PAGE_NAMES: Array<[RegExp, string]> = [
  [/^\/app\/?$/, 'Dashboard'],
  [/^\/app\/invoices\/new/, 'Create invoice'],
  [/^\/app\/invoices\/[^/]+\/edit/, 'Edit invoice'],
  [/^\/app\/invoices/, 'Invoices'],
  [/^\/app\/quotations/, 'Quotations'],
  [/^\/app\/customers/, 'Customers'],
  [/^\/app\/items/, 'Items'],
  [/^\/app\/receipts/, 'Receipts'],
  [/^\/app\/credit-notes/, 'Credit notes'],
  [/^\/app\/debit-notes/, 'Debit notes'],
  [/^\/app\/delivery-challans/, 'Delivery challans'],
  [/^\/app\/reports/, 'Reports'],
  [/^\/app\/settings/, 'Settings'],
  [/^\/app\/profile/, 'My profile'],
  [/^\/app\/auditors/, 'Auditors'],
  [/^\/(login|signin|$)/, 'Sign-in page'],
];

/** "/app/customers" → "Customers". */
export function pageName(path: string | null) {
  if (!path) return 'Unknown page';
  const clean = path.split('?')[0];
  return PAGE_NAMES.find(([re]) => re.test(clean))?.[1] || clean;
}

/** "Mozilla/5.0 (Windows NT 10.0…) Chrome/…" → "Chrome on Windows". */
function deviceName(userAgent: string | null, platform: string | null) {
  const ua = userAgent || '';
  if (platform && platform !== 'web') return platform === 'android' ? 'Android app' : platform === 'ios' ? 'iPhone app' : platform;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android phone' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

function requestLabel(request: string | null) {
  if (!request) return null;
  if (/\/auth\/v1\/token/.test(request)) return 'Signing in / keeping them signed in';
  if (/\/auth\/v1\/(recover|otp)/.test(request)) return 'Password reset';
  if (/\/auth\/v1\/signup/.test(request)) return 'Creating an account';
  if (/\/auth\//.test(request)) return 'Sign-in service';
  if (/\/rpc\/([a-z_]+)/.test(request)) return `Server task: ${humanizeName(request.match(/\/rpc\/([a-z_]+)/)![1])}`;
  if (/\/rest\/v1\/([a-z_]+)/.test(request)) return `Reading or saving ${humanizeName(request.match(/\/rest\/v1\/([a-z_]+)/)![1])}`;
  if (/\/functions\/v1\/([a-z-]+)/.test(request)) return `Server function: ${request.match(/\/functions\/v1\/([a-z-]+)/)![1]}`;
  return null;
}

const humanizeName = (s: string) => s.replace(/[_-]/g, ' ');

export function explainError(e: Pick<ErrorEventRow, 'kind' | 'request' | 'http_status' | 'message'>) {
  const auth = /\/auth\//.test(e.request || '');
  const status = e.http_status || 0;
  if (e.kind === 'network') {
    return {
      title: auth ? 'Sign-in couldn’t reach the server' : 'A request couldn’t reach the server',
      meaning: auth
        ? 'The user’s device tried to sign in, or to keep them signed in, but the request never got through.'
        : 'The app tried to load or save something, but the request never got through.',
      advice: 'Usually the user’s internet dropped for a moment, or an ad blocker or office firewall blocked it. If only one user has it, no action is needed; it fixes itself when they are back online. If many users hit it at the same time, check System health.',
      severity: 'low' as const,
    };
  }
  if (e.kind === 'crash') {
    return {
      title: 'A screen crashed',
      meaning: 'The app hit a bug and the screen could not be shown.',
      advice: 'This is a bug in the app. Use the page and the steps they took (below) to reproduce it, then it needs a fix in the code. Help the user meanwhile.',
      severity: 'high' as const,
    };
  }
  if (e.kind === 'api') {
    if (status === 401 || status === 403) {
      return {
        title: 'The server refused permission',
        meaning: 'The user tried something the server did not allow, often because their login had expired.',
        advice: 'Ask them to sign out and in again. If it keeps happening for many users, a database permission (RLS) may be wrong.',
        severity: 'medium' as const,
      };
    }
    if (status >= 500) {
      return {
        title: 'The server failed',
        meaning: 'The request reached the server, but something broke there.',
        advice: 'Check System health. If a database function is missing or failing, it needs fixing on the server side.',
        severity: 'high' as const,
      };
    }
    return {
      title: 'The server rejected a request',
      meaning: 'The server received the request but said it was not valid (for example a duplicate number or a missing field).',
      advice: 'Read the technical detail below. It is often a data problem you can fix for the user in Data fixes.',
      severity: 'medium' as const,
    };
  }
  return {
    title: 'The user saw an error message',
    meaning: 'The app showed this message on their screen.',
    advice: 'Look at what they did just before (below) to see what they were trying to do, then help them.',
    severity: 'medium' as const,
  };
}

const SEVERITY_LOOK = {
  low: { tone: 'sky' as const, box: 'border-sky-200 bg-sky-50/70 dark:border-sky-500/30 dark:bg-sky-500/10', label: 'Usually harmless' },
  medium: { tone: 'amber' as const, box: 'border-amber-200 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10', label: 'Worth a look' },
  high: { tone: 'red' as const, box: 'border-red-200 bg-red-50/70 dark:border-red-500/30 dark:bg-red-500/10', label: 'Needs fixing' },
};

/** A label above a value: the building block of the structured views. */
function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-[13px] text-foreground break-words">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// One occurrence, as a card with labelled fields
// ---------------------------------------------------------------------------

export function ErrorEventItem({ event, onHelp, showCompany = true }: { event: ErrorEventRow; onHelp?: (e: ErrorEventRow) => void; showCompany?: boolean }) {
  const [open, setOpen] = useState(false);
  const action = requestLabel(event.request);
  return (
    <div className="rounded-xl border border-violet-100 dark:border-violet-400/15 bg-card">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-violet-100 dark:border-violet-400/10 bg-violet-50/40 dark:bg-violet-500/[0.04] rounded-t-xl">
        <KindBadge kind={event.kind} />
        <span className="text-[13px] font-medium">{fmtDate(event.created_at, true)}</span>
        <span className="text-xs text-muted-foreground">({timeAgo(event.created_at)})</span>
        <span className="ml-auto flex items-center gap-1.5">
          {onHelp && event.company_id && (
            <Button className="h-8 px-2.5 text-xs" onClick={() => onHelp(event)}><LifeBuoy className="w-3.5 h-3.5" /> Help this user</Button>
          )}
        </span>
      </div>

      <div className="px-4 py-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3">
        {showCompany && (
          <Fact label="Who">
            {event.company_id
              ? <Link to={`/admin/users/${event.company_id}`} className="font-medium hover:text-accent">{event.company_name || 'Company'}</Link>
              : <span className="text-muted-foreground">Signed-out visitor</span>}
            {event.user_email && (
              <div className="text-xs text-muted-foreground">{event.user_email}{event.user_role === 'auditor' ? ' · auditor' : ' · owner'}</div>
            )}
          </Fact>
        )}
        <Fact label="Where in the app">
          {pageName(event.page)}
          {event.page && <div className="text-xs text-muted-foreground font-mono">{event.page}</div>}
        </Fact>
        <Fact label="What it was doing">
          {action || (event.request ? 'A server request' : 'Showing the screen')}
          {event.request && <div className="text-xs text-muted-foreground font-mono break-all">{event.request}</div>}
        </Fact>
        <Fact label="Device">{deviceName(event.user_agent, event.platform)}</Fact>
        <Fact label="Server reply">{event.http_status ? `${event.http_status}` : <span className="text-muted-foreground">None (didn’t reach the server)</span>}</Fact>
        <Fact label="App version">{event.app_build ? <span className="font-mono">{event.app_build}</span> : '—'}</Fact>
      </div>

      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-center gap-1.5 px-4 py-2 border-t border-violet-100 dark:border-violet-400/10 text-xs font-semibold text-accent hover:bg-violet-50/60 dark:hover:bg-violet-500/[0.06] rounded-b-xl"
      >
        {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        {open ? 'Hide the steps and technical detail' : 'Show what they did just before, and technical detail'}
      </button>

      {open && (
        <div className="px-4 pb-4 grid lg:grid-cols-2 gap-4">
          <div>
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">What they did just before</div>
            {event.breadcrumbs?.length ? (
              <ol className="relative border-l-2 border-violet-200 dark:border-violet-400/25 ml-1.5 space-y-2">
                {event.breadcrumbs.map((c, i) => (
                  <li key={i} className="pl-4 relative text-[12.5px]">
                    <span className="absolute -left-[5px] top-1.5 w-2 h-2 rounded-full bg-violet-400" />
                    <span className="text-muted-foreground font-mono text-[11px] mr-2">{c.at}</span>{c.t}
                  </li>
                ))}
                <li className="pl-4 relative text-[12.5px] font-semibold text-red-600 dark:text-red-400">
                  <span className="absolute -left-[5px] top-1.5 w-2 h-2 rounded-full bg-red-500" />
                  The error happened here
                </li>
              </ol>
            ) : <p className="text-xs text-muted-foreground">No steps recorded.</p>}
          </div>
          <div>
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">Technical detail (for fixing)</div>
            <pre className="text-[11px] whitespace-pre-wrap break-words bg-muted/50 border border-border rounded-lg p-2.5 max-h-64 overflow-auto">{event.detail || event.message}</pre>
            {event.user_agent && <div className="text-[11px] text-muted-foreground mt-2 break-words font-mono">{event.user_agent}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Issue (group) detail
// ---------------------------------------------------------------------------

function IssueModal({ fingerprint, onClose, onChanged }: { fingerprint: string; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<{ events: ErrorEventRow[]; total: number; issue: { status: string; note: string | null } } | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [helping, setHelping] = useState<ErrorEventRow | null>(null);
  const noteLoaded = useRef(false);

  const load = useCallback(async () => {
    try {
      const result = await adminApi<any>('error_events', { fingerprint, limit: 100 });
      // Fill the note in once; later live updates must not overwrite typing.
      setData(result);
      if (!noteLoaded.current) {
        noteLoaded.current = true;
        setNote(result.issue?.note || '');
      }
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load');
    }
  }, [fingerprint]);

  useEffect(() => {
    load();
  }, [load]);
  usePolling(load, 15_000);

  const setStatus = async (status: 'open' | 'resolved' | 'ignored') => {
    setBusy(status);
    try {
      await adminApi('set_error_status', { fingerprint, status, note });
      toast.success(status === 'resolved' ? 'Marked as fixed. It reopens by itself if it happens again.' : status === 'ignored' ? 'Ignored. New occurrences are no longer stored.' : 'Reopened');
      onChanged();
      onClose();
    } catch (err: any) {
      toast.error(err?.message || 'Could not update');
    } finally {
      setBusy('');
    }
  };

  const first = data?.events[0];
  const last = data?.events[data.events.length - 1];
  const companies = data ? Array.from(new Map(data.events.filter((e) => e.company_id).map((e) => [e.company_id!, e])).values()) : [];
  const story = first ? explainError(first) : null;
  const look = story ? SEVERITY_LOOK[story.severity] : null;
  const statusLabel = data?.issue.status === 'open' ? 'Open' : data?.issue.status === 'resolved' ? 'Fixed' : 'Ignored';

  return (
    <Modal title={<span className="inline-flex items-center gap-2"><Bug className="w-4 h-4 text-accent" /> Error report</span>} onClose={onClose} wide>
      {error && <ErrorBox message={error} onRetry={load} />}
      {!data && !error && <Spinner />}
      {data && first && story && look && (
        <div className="space-y-5">
          {/* 1. What happened, in plain words */}
          <section className="flex items-start gap-4">
            <IconTile tone={look.tone} size="lg"><Bug /></IconTile>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <KindBadge kind={first.kind} />
                <Badge tone={data.issue.status === 'open' ? 'red' : data.issue.status === 'resolved' ? 'green' : 'gray'}>{statusLabel}</Badge>
                <Badge tone={look.tone === 'sky' ? 'blue' : look.tone}>{look.label}</Badge>
              </div>
              <h3 className="text-lg font-semibold tracking-tight">{story.title}</h3>
              <p className="text-sm text-muted-foreground mt-0.5">{story.meaning}</p>
              <div className="mt-2 inline-flex max-w-full items-start gap-2 rounded-lg bg-muted/60 border border-border px-2.5 py-1.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground mt-px">Error</span>
                <code className="text-[12px] break-all">{first.message}</code>
              </div>
            </div>
          </section>

          {/* 2. Key facts at a glance */}
          <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: 'Happened', value: `${num(data.total)} time${data.total === 1 ? '' : 's'}` },
              { label: 'Users affected', value: num(companies.length) },
              { label: 'First seen', value: timeAgo(last?.created_at) },
              { label: 'Last seen', value: timeAgo(first.created_at) },
            ].map((f) => (
              <div key={f.label} className="rounded-xl border border-violet-100 dark:border-violet-400/15 bg-violet-50/40 dark:bg-violet-500/[0.04] px-3 py-2.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{f.label}</div>
                <div className="text-[17px] font-semibold tracking-tight tabular-nums mt-0.5">{f.value}</div>
              </div>
            ))}
          </section>

          {/* 3. What to do */}
          <section className={`rounded-xl border px-4 py-3 ${look.box}`}>
            <div className="text-[10.5px] font-semibold uppercase tracking-wider mb-1">What to do</div>
            <p className="text-[13px]">{story.advice}</p>
          </section>

          {/* 4. Affected users */}
          {companies.length > 0 && (
            <section>
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">Affected users</div>
              <div className="rounded-xl border border-violet-100 dark:border-violet-400/15 divide-y divide-violet-100 dark:divide-violet-400/10">
                {companies.map((e) => (
                  <div key={e.company_id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="w-8 h-8 rounded-lg flex-shrink-0 inline-flex items-center justify-center text-[13px] font-semibold bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                      {String(e.company_name || e.user_email || '?')[0].toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <Link to={`/admin/users/${e.company_id}`} className="block text-[13px] font-medium truncate hover:text-accent">{e.company_name || 'Company'}</Link>
                      <div className="text-xs text-muted-foreground truncate">{e.user_email || '—'}</div>
                    </div>
                    <Link to={`/admin/users/${e.company_id}`} className="hidden sm:inline text-xs font-semibold text-accent hover:underline">Open account</Link>
                    <Button className="h-8 px-2.5 text-xs" onClick={() => setHelping(e)}><LifeBuoy className="w-3.5 h-3.5" /> Help</Button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 5. Every time it happened */}
          <section>
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
              Each time it happened (newest first)
            </div>
            <div className="space-y-3">{data.events.map((e) => <ErrorEventItem key={e.id} event={e} onHelp={setHelping} />)}</div>
          </section>

          {/* 6. Close it out */}
          <section className="rounded-xl border border-violet-200 dark:border-violet-400/25 p-4 bg-violet-50/30 dark:bg-violet-500/[0.04]">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">When you are done</div>
            <input className={inputClass} placeholder="Note for yourself (optional), e.g. fixed in build abc123" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {data.issue.status !== 'resolved' && <Button variant="primary" busy={busy === 'resolved'} onClick={() => setStatus('resolved')}><CheckCircle2 className="w-3.5 h-3.5" /> Mark fixed</Button>}
              {data.issue.status !== 'ignored' && <Button busy={busy === 'ignored'} onClick={() => setStatus('ignored')}><EyeOff className="w-3.5 h-3.5" /> Ignore</Button>}
              {data.issue.status !== 'open' && <Button busy={busy === 'open'} onClick={() => setStatus('open')}><RotateCcw className="w-3.5 h-3.5" /> Reopen</Button>}
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              <strong>Mark fixed</strong> clears it from the list; it comes back by itself if it happens again.{' '}
              <strong>Ignore</strong> stops recording it, for harmless errors you never want to see.
            </p>
          </section>
        </div>
      )}
      {helping?.company_id && (
        <AssistDialog
          companyId={helping.company_id}
          companyName={helping.company_name}
          defaultMessage={'Hi {{first_name}}, we noticed you ran into a problem in GSTInvoice Pro. '}
          onClose={() => setHelping(null)}
        />
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

interface Group {
  fingerprint: string;
  kind: ErrorKind;
  message: string;
  events: number;
  users_affected: number;
  companies: number;
  first_seen: string;
  last_seen: string;
  status: string;
  note: string | null;
  last_page: string | null;
  last_request: string | null;
  last_http: number | null;
  sample_company: string | null;
}

export function AdminErrors() {
  const [params, setParams] = useSearchParams();
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [period, setPeriod] = useState('7d');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [purging, setPurging] = useState(false);
  const issue = params.get('issue');

  const load = useCallback(async () => {
    try {
      const result = await adminApi<{ groups: Group[] }>('error_groups', { status, kind: kind || null, period, search: query });
      setGroups(result.groups);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load errors');
    } finally {
      setLoading(false);
    }
  }, [status, kind, period, query]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);
  usePolling(load, 15_000);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const select = (className: string) =>
    `kaps-compact-select h-9 pl-3 border border-input bg-input-background rounded-lg text-[13px] focus:outline-none focus:ring-2 focus:ring-accent/30 ${className}`;

  return (
    <>
      <PageHeader
        eyebrow="Monitor"
        title="Live errors"
        subtitle="Errors your users hit, grouped into issues. Updates live."
        actions={
          <>
            <span className="mr-1"><LiveTag /></span>
            <Button onClick={() => setPurging(true)}><Trash2 className="w-3.5 h-3.5" /> Clean up</Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[16rem]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <input className={`${inputClass} pl-9`} placeholder="Search message, user email, page…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className={select('')} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="open">Open</option>
          <option value="resolved">Fixed</option>
          <option value="ignored">Ignored</option>
          <option value="all">All</option>
        </select>
        <select className={select('')} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All kinds</option>
          {(Object.keys(KIND_INFO) as ErrorKind[]).map((k) => <option key={k} value={k}>{KIND_INFO[k].label}</option>)}
        </select>
        <select className={select('')} value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="1h">Last hour</option>
          <option value="24h">Last 24 hours</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
          <option value="60d">Last 60 days</option>
        </select>
      </div>

      {error && <ErrorBox message={error} onRetry={load} />}
      {loading && !groups.length ? (
        <Spinner />
      ) : (
        <div className={`${surface()} overflow-x-auto`}>
          <table className="w-full text-[13px]">
            <thead className={tableHeadClass}>
              <tr>
                <th className="px-3 py-2.5 text-left font-medium">Issue</th>
                <th className="px-3 py-2.5 text-right font-medium">Times</th>
                <th className="px-3 py-2.5 text-right font-medium">Users</th>
                <th className="px-3 py-2.5 text-left font-medium">Last seen</th>
                <th className="px-3 py-2.5 text-left font-medium">First seen</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.fingerprint} className="border-b border-violet-100 dark:border-violet-400/10 last:border-0 hover:bg-violet-50/70 dark:hover:bg-violet-500/[0.08] cursor-pointer transition-colors" onClick={() => setParams({ issue: g.fingerprint })}>
                  <td className="px-3 py-2.5 max-w-[520px]">
                    <div className="flex items-center gap-2 mb-0.5">
                      <KindBadge kind={g.kind} />
                      {g.status !== 'open' && <Badge tone={g.status === 'resolved' ? 'green' : 'gray'}>{g.status === 'resolved' ? 'fixed' : g.status}</Badge>}
                      {g.note?.includes('reopened') && <Badge tone="red">came back</Badge>}
                    </div>
                    <div className="truncate font-medium">{explainError({ kind: g.kind, request: g.last_request, http_status: g.last_http, message: g.message }).title}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      <span className="font-mono">{g.message}</span>
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {pageName(g.last_page)}{g.sample_company ? ` · e.g. ${g.sample_company}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(g.events)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(g.users_affected)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{timeAgo(g.last_seen)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(g.first_seen)}</td>
                </tr>
              ))}
              {!groups.length && (
                <tr><td colSpan={5} className="px-3 py-10 text-center text-muted-foreground">No errors match. 🎉</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {issue && <IssueModal fingerprint={issue} onClose={() => setParams({})} onChanged={load} />}

      {purging && (
        <ConfirmDialog
          title="Delete old error records?"
          message="Removes every stored error older than 30 days. Issue statuses (fixed / ignored) are kept."
          confirmLabel="Delete old records"
          onConfirm={async () => {
            try {
              await adminApi('purge_errors', { older_than_days: 30 });
              toast.success('Old errors deleted');
              setPurging(false);
              load();
            } catch (err: any) {
              toast.error(err?.message || 'Failed');
            }
          }}
          onClose={() => setPurging(false)}
        />
      )}
    </>
  );
}

/** Errors tab on a user's page. */
export function CompanyErrors({ companyId, companyName }: { companyId: string; companyName?: string }) {
  const [events, setEvents] = useState<ErrorEventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [helping, setHelping] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await adminApi<{ events: ErrorEventRow[] }>('error_events', { company_id: companyId, limit: 100 });
      setEvents(result.events);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load errors');
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    load();
  }, [load]);
  usePolling(load, 20_000);

  return (
    <Card
      title={<span className="inline-flex items-center gap-2"><LiveDot /> Errors this user hit (last 60 days)</span>}
      actions={<Button onClick={() => setHelping(true)}><LifeBuoy className="w-3.5 h-3.5" /> Help this user</Button>}
    >
      {error && <ErrorBox message={error} onRetry={load} />}
      {loading && !events.length ? <Spinner /> : events.length ? (
        <div className="space-y-3">{events.map((e) => <ErrorEventItem key={e.id} event={e} showCompany={false} onHelp={() => setHelping(true)} />)}</div>
      ) : (
        <p className="text-sm text-muted-foreground">No errors recorded for this user.</p>
      )}
      {helping && <AssistDialog companyId={companyId} companyName={companyName} defaultMessage={'Hi {{first_name}}, '} onClose={() => setHelping(false)} />}
    </Card>
  );
}
