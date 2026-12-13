import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Search } from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import { Badge, Button, ErrorBox, LiveTag, PageHeader, Spinner, fmtDate, humanize, inputClass, surface, tableHeadClass, useLiveRefresh } from './adminUi';

export interface AuditRow {
  id: string;
  admin_email: string;
  action: string;
  target_table: string | null;
  target_id: string | null;
  company_id: string | null;
  before_data: Record<string, any> | null;
  after_data: Record<string, any> | null;
  note: string | null;
  created_at: string;
  companies?: { company_name: string } | null;
}

const ACTION_TONE: Record<string, 'red' | 'amber' | 'green' | 'violet' | 'gray'> = {
  delete_record: 'red',
  delete_account: 'red',
  suspend_account: 'red',
  reactivate_account: 'green',
  update_record: 'violet',
};

function show(value: unknown) {
  if (value === null || value === undefined) return 'empty';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function AuditEntry({ entry, showCompany = false }: { entry: AuditRow; showCompany?: boolean }) {
  const [open, setOpen] = useState(false);
  const changedKeys = Object.keys(entry.after_data || {});
  const hasDetail = Boolean(entry.before_data || entry.after_data);

  return (
    <div className="py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={ACTION_TONE[entry.action] || 'gray'}>{humanize(entry.action)}</Badge>
        {entry.target_table && <span className="text-muted-foreground font-mono text-xs">{entry.target_table}</span>}
        {showCompany && entry.company_id && (
          <Link to={`/admin/users/${entry.company_id}`} className="text-xs font-medium hover:text-accent">
            {entry.companies?.company_name || 'company'}
          </Link>
        )}
        <span className="ml-auto text-xs text-muted-foreground whitespace-nowrap">{fmtDate(entry.created_at, true)}</span>
      </div>
      {entry.action === 'update_record' && changedKeys.length > 0 && (
        <div className="mt-1 text-xs text-muted-foreground">Changed: {changedKeys.map(humanize).join(', ')}</div>
      )}
      {entry.note && <div className="mt-1 text-xs">Reason: {entry.note}</div>}
      {hasDetail && (
        <button onClick={() => setOpen((v) => !v)} className="mt-1 inline-flex items-center gap-1 text-xs text-accent hover:underline">
          {open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />} {open ? 'Hide' : 'Show'} details
        </button>
      )}
      {open && (
        <div className="mt-2 border border-border rounded-lg overflow-x-auto">
          <table className="w-full text-xs">
            <thead className={tableHeadClass}>
              <tr><th className="px-3 py-1.5 text-left font-medium">Field</th><th className="px-3 py-1.5 text-left font-medium">Before</th><th className="px-3 py-1.5 text-left font-medium">After</th></tr>
            </thead>
            <tbody>
              {Array.from(new Set([...Object.keys(entry.before_data || {}), ...Object.keys(entry.after_data || {})])).map((key) => (
                <tr key={key} className="border-t border-border align-top">
                  <td className="px-3 py-1.5 font-medium whitespace-nowrap">{humanize(key)}</td>
                  <td className="px-3 py-1.5 font-mono break-all text-red-700">{entry.before_data ? show(entry.before_data[key]) : ''}</td>
                  <td className="px-3 py-1.5 font-mono break-all text-emerald-700">{entry.after_data ? show(entry.after_data[key]) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const PAGE = 50;

export function AdminAuditLog() {
  const [entries, setEntries] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await adminApi<{ entries: AuditRow[]; total: number }>('audit_log', { limit: PAGE, offset, search: query });
      setEntries(result.entries);
      setTotal(result.total);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load the audit log');
    } finally {
      setLoading(false);
    }
  }, [offset, query]);

  // New page or filter: show the spinner. Live updates stay quiet.
  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);
  useLiveRefresh(load, 15_000);

  useEffect(() => {
    const timer = window.setTimeout(() => { setOffset(0); setQuery(search); }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  return (
    <>
      <PageHeader eyebrow="Records" title="Audit log" subtitle="Every change made from the admin panel, newest first" actions={<LiveTag />} />
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[16rem]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <input className={`${inputClass} pl-9`} placeholder="Filter by action, table or reason…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{total ? `${offset + 1}–${Math.min(offset + PAGE, total)} of ${total}` : '0 entries'}</span>
          <Button onClick={() => setOffset((o) => Math.max(0, o - PAGE))} disabled={offset === 0 || loading} className="h-8 px-2" title="Previous page"><ChevronLeft className="w-4 h-4" /></Button>
          <Button onClick={() => setOffset((o) => o + PAGE)} disabled={offset + PAGE >= total || loading} className="h-8 px-2" title="Next page"><ChevronRight className="w-4 h-4" /></Button>
        </div>
      </div>
      {error && <ErrorBox message={error} onRetry={load} />}
      {loading && !entries.length ? (
        <Spinner />
      ) : (
        <div className={`${surface()} px-5 divide-y divide-violet-100 dark:divide-violet-400/10`}>
          {entries.map((entry) => <AuditEntry key={entry.id} entry={entry} showCompany />)}
          {!entries.length && <p className="py-10 text-center text-sm text-muted-foreground">Nothing logged yet.</p>}
        </div>
      )}
    </>
  );
}
