import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { Bug, CheckCircle2, ChevronDown, ChevronUp, EyeOff, LifeBuoy, RotateCcw, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import { AssistDialog } from './AdminAssist';
import { Badge, Button, Card, ConfirmDialog, ErrorBox, Modal, PageHeader, Spinner, fmtDate, inputClass, num, timeAgo } from './adminUi';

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

/** Polls while the tab is visible. */
function usePolling(callback: () => void, ms: number, enabled = true) {
  const saved = useRef(callback);
  saved.current = callback;
  useEffect(() => {
    if (!enabled) return;
    const tick = () => document.visibilityState === 'visible' && saved.current();
    const timer = window.setInterval(tick, ms);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [ms, enabled]);
}

export function LiveDot({ on = true }: { on?: boolean }) {
  return (
    <span className="relative inline-flex w-2 h-2">
      {on && <span className="absolute inset-0 rounded-full bg-emerald-500 animate-ping opacity-60" />}
      <span className={`relative inline-flex w-2 h-2 rounded-full ${on ? 'bg-emerald-500' : 'bg-slate-400'}`} />
    </span>
  );
}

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

  const tone = !summary ? 'border-border' : summary.crashes_24h > 0 ? 'border-red-300' : summary.last_hour > 0 ? 'border-amber-300' : 'border-border';

  return (
    <section className={`bg-card border rounded-xl ${tone}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-border">
        <h2 className="text-sm font-semibold inline-flex items-center gap-2"><Bug className="w-4 h-4" /> Live errors in user accounts</h2>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><LiveDot on={!error} /> {updated ? `updated ${updated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'connecting…'}</span>
          <Link to="/admin/errors" className="text-accent hover:underline">Open all</Link>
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
    <div className="border border-border rounded-lg px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={`text-xl font-semibold tabular-nums ${alert ? 'text-red-600' : ''}`}>{num(value)}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// One event, expandable
// ---------------------------------------------------------------------------

export function ErrorEventItem({ event, onHelp, showCompany = true }: { event: ErrorEventRow; onHelp?: (e: ErrorEventRow) => void; showCompany?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <KindBadge kind={event.kind} />
        {event.http_status ? <Badge>{event.http_status}</Badge> : null}
        <span className="text-xs text-muted-foreground">{fmtDate(event.created_at, true)}</span>
        {showCompany && (event.company_id ? (
          <Link to={`/admin/users/${event.company_id}`} className="text-xs font-medium hover:text-accent">{event.company_name || 'company'}</Link>
        ) : (
          <span className="text-xs text-muted-foreground">Signed-out visitor</span>
        ))}
        {event.user_email && <span className="text-xs text-muted-foreground">{event.user_email}{event.user_role === 'auditor' ? ' (auditor)' : ''}</span>}
        <span className="ml-auto flex items-center gap-1">
          {onHelp && event.company_id && (
            <Button className="h-7 px-2 text-xs" onClick={() => onHelp(event)}><LifeBuoy className="w-3.5 h-3.5" /> Help</Button>
          )}
          <button onClick={() => setOpen((v) => !v)} className="h-7 px-2 rounded text-xs inline-flex items-center gap-1 hover:bg-muted">
            {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />} Details
          </button>
        </span>
      </div>
      <div className="mt-1 break-words">{event.message}</div>
      <div className="text-xs text-muted-foreground mt-0.5">
        Page {event.page || '—'}{event.request ? ` · ${event.request}` : ''} · {event.platform || 'web'}{event.app_build ? ` · build ${event.app_build}` : ''}
      </div>
      {open && (
        <div className="mt-2 grid lg:grid-cols-2 gap-3">
          <div>
            <div className="text-xs font-medium mb-1">What they did just before</div>
            {event.breadcrumbs?.length ? (
              <ol className="text-xs font-mono bg-muted/40 border border-border rounded-lg p-2 space-y-0.5">
                {event.breadcrumbs.map((c, i) => <li key={i}><span className="text-muted-foreground">{c.at}</span> {c.t}</li>)}
                <li className="text-red-600">→ error</li>
              </ol>
            ) : <p className="text-xs text-muted-foreground">No trail recorded.</p>}
            <div className="text-xs text-muted-foreground mt-2 break-words">{event.user_agent}</div>
          </div>
          <div>
            <div className="text-xs font-medium mb-1">Technical detail</div>
            <pre className="text-[11px] whitespace-pre-wrap break-words bg-muted/40 border border-border rounded-lg p-2 max-h-64 overflow-auto">{event.detail || 'None'}</pre>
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

  const load = useCallback(async () => {
    try {
      const result = await adminApi<any>('error_events', { fingerprint, limit: 100 });
      setData(result);
      setNote(result.issue?.note || '');
    } catch (err: any) {
      setError(err?.message || 'Could not load');
    }
  }, [fingerprint]);

  useEffect(() => {
    load();
  }, [load]);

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
  const companies = data ? Array.from(new Map(data.events.filter((e) => e.company_id).map((e) => [e.company_id!, e])).values()) : [];

  return (
    <Modal title="Issue" onClose={onClose} wide>
      {error && <ErrorBox message={error} onRetry={load} />}
      {!data && !error && <Spinner />}
      {data && first && (
        <div className="space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <KindBadge kind={first.kind} />
              <Badge tone={data.issue.status === 'open' ? 'red' : data.issue.status === 'resolved' ? 'green' : 'gray'}>{data.issue.status}</Badge>
              <span className="text-xs text-muted-foreground">{num(data.total)} occurrence{data.total === 1 ? '' : 's'} · {companies.length} compan{companies.length === 1 ? 'y' : 'ies'}</span>
            </div>
            <div className="text-base font-medium break-words">{first.message}</div>
            <div className="text-xs text-muted-foreground mt-1">{KIND_INFO[first.kind]?.help}</div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input className={`${inputClass} flex-1 min-w-[200px]`} placeholder="Note to yourself (e.g. fixed in build abc123)" value={note} onChange={(e) => setNote(e.target.value)} />
            {data.issue.status !== 'resolved' && <Button variant="primary" busy={busy === 'resolved'} onClick={() => setStatus('resolved')}><CheckCircle2 className="w-3.5 h-3.5" /> Mark fixed</Button>}
            {data.issue.status !== 'ignored' && <Button busy={busy === 'ignored'} onClick={() => setStatus('ignored')}><EyeOff className="w-3.5 h-3.5" /> Ignore</Button>}
            {data.issue.status !== 'open' && <Button busy={busy === 'open'} onClick={() => setStatus('open')}><RotateCcw className="w-3.5 h-3.5" /> Reopen</Button>}
          </div>

          {companies.length > 0 && (
            <div>
              <div className="text-sm font-semibold mb-2">Affected users</div>
              <div className="flex flex-wrap gap-2">
                {companies.map((e) => (
                  <span key={e.company_id} className="inline-flex items-center gap-1 border border-border rounded-full pl-3 pr-1 py-0.5 text-xs">
                    <Link to={`/admin/users/${e.company_id}`} className="hover:text-accent">{e.company_name || e.user_email}</Link>
                    <button onClick={() => setHelping(e)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent/10 text-accent hover:bg-accent/20">
                      <LifeBuoy className="w-3 h-3" /> Help
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="text-sm font-semibold mb-1">Occurrences (newest first)</div>
            <div className="divide-y divide-border">{data.events.map((e) => <ErrorEventItem key={e.id} event={e} onHelp={setHelping} />)}</div>
          </div>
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
  const [live, setLive] = useState(true);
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
  usePolling(load, 15_000, live);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const select = (className: string) =>
    `kaps-compact-select h-9 pl-3 border border-input bg-input-background rounded-lg text-[13px] focus:outline-none focus:ring-2 focus:ring-accent/30 ${className}`;

  return (
    <>
      <PageHeader
        title="Live errors"
        subtitle="Errors your users hit, grouped into issues. Refreshes every 15 seconds."
        actions={
          <>
            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground mr-1">
              <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> <LiveDot on={live} /> Live
            </label>
            <Button onClick={() => setPurging(true)}><Trash2 className="w-3.5 h-3.5" /> Clean up</Button>
            <Button onClick={load} busy={loading}>Refresh</Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="relative w-full sm:w-72">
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
        <div className="bg-card border border-border rounded-xl overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-xs text-muted-foreground border-b border-border bg-muted/40">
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
                <tr key={g.fingerprint} className="border-b border-border last:border-0 hover:bg-muted/40 cursor-pointer" onClick={() => setParams({ issue: g.fingerprint })}>
                  <td className="px-3 py-2.5 max-w-[520px]">
                    <div className="flex items-center gap-2 mb-0.5">
                      <KindBadge kind={g.kind} />
                      {g.status !== 'open' && <Badge tone={g.status === 'resolved' ? 'green' : 'gray'}>{g.status === 'resolved' ? 'fixed' : g.status}</Badge>}
                      {g.note?.includes('reopened') && <Badge tone="red">came back</Badge>}
                    </div>
                    <div className="truncate font-medium">{g.message}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {g.last_page || ''}{g.last_request ? ` · ${g.last_request}` : ''}{g.sample_company ? ` · e.g. ${g.sample_company}` : ''}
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
        <div className="divide-y divide-border">{events.map((e) => <ErrorEventItem key={e.id} event={e} showCompany={false} onHelp={() => setHelping(true)} />)}</div>
      ) : (
        <p className="text-sm text-muted-foreground">No errors recorded for this user.</p>
      )}
      {helping && <AssistDialog companyId={companyId} companyName={companyName} defaultMessage={'Hi {{first_name}}, '} onClose={() => setHelping(false)} />}
    </Card>
  );
}
