import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import { Badge, Button, ErrorBox, LiveTag, PageHeader, Spinner, fmtDate, inputClass, inr, num, surface, tableHeadClass, timeAgo, useLiveRefresh } from './adminUi';

export interface AdminUserRow {
  company_id: string;
  company_name: string;
  gstin: string | null;
  phone: string | null;
  city: string | null;
  state: string | null;
  owner_name: string | null;
  email: string | null;
  company_active: boolean;
  owner_active: boolean | null;
  banned: boolean;
  email_confirmed: boolean;
  last_sign_in_at: string | null;
  created_at: string;
  mpin_set: boolean;
  is_platform_admin: boolean;
  invoices: number;
  issued_invoices: number;
  billed_total: number;
  last_invoice_at: string | null;
  customers: number;
  items: number;
  quotations: number;
  auditors: number;
}

type Filter = 'all' | 'active' | 'suspended' | 'dormant' | 'never_billed' | 'new';
type SortKey = 'created_at' | 'last_sign_in_at' | 'invoices' | 'billed_total' | 'company_name';

const DAY = 86_400_000;

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'new', label: 'New (7 days)' },
  { key: 'dormant', label: 'Inactive 14+ days' },
  { key: 'never_billed', label: 'Never invoiced' },
  { key: 'suspended', label: 'Suspended' },
];

export function isSuspended(row: Pick<AdminUserRow, 'company_active' | 'banned' | 'owner_active'>) {
  return !row.company_active || row.banned || row.owner_active === false;
}

function matchesFilter(row: AdminUserRow, filter: Filter) {
  const now = Date.now();
  const lastSeen = Math.max(
    row.last_sign_in_at ? Date.parse(row.last_sign_in_at) : 0,
    row.last_invoice_at ? Date.parse(row.last_invoice_at) : 0,
  );
  switch (filter) {
    case 'active': return !isSuspended(row);
    case 'suspended': return isSuspended(row);
    case 'new': return now - Date.parse(row.created_at) < 7 * DAY;
    case 'dormant': return !isSuspended(row) && now - lastSeen > 14 * DAY;
    case 'never_billed': return row.invoices === 0;
    default: return true;
  }
}

function toCsv(rows: AdminUserRow[]) {
  const columns: Array<keyof AdminUserRow> = [
    'company_name', 'owner_name', 'email', 'phone', 'gstin', 'city', 'state', 'created_at', 'last_sign_in_at',
    'invoices', 'issued_invoices', 'billed_total', 'last_invoice_at', 'customers', 'items', 'quotations', 'auditors', 'company_active', 'banned',
  ];
  const escape = (value: unknown) => {
    const text = value == null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [columns.join(','), ...rows.map((row) => columns.map((c) => escape(row[c])).join(','))].join('\n');
}

export function AdminUsers() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'created_at', desc: true });

  const load = useCallback(async () => {
    try {
      const result = await adminApi<{ users: AdminUserRow[] }>('list_users');
      setRows(result.users);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(load, 30_000);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (!matchesFilter(row, filter)) return false;
      if (!q) return true;
      return [row.company_name, row.owner_name, row.email, row.phone, row.gstin, row.city, row.state]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
    const dir = sort.desc ? -1 : 1;
    return filtered.sort((a, b) => {
      const av = a[sort.key] ?? '';
      const bv = b[sort.key] ?? '';
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
  }, [rows, query, filter, sort]);

  const counts = useMemo(() => {
    const map: Record<Filter, number> = { all: 0, active: 0, suspended: 0, dormant: 0, never_billed: 0, new: 0 };
    for (const row of rows) for (const f of FILTERS) if (matchesFilter(row, f.key)) map[f.key] += 1;
    return map;
  }, [rows]);

  const sortHeader = (key: SortKey, label: string, align = 'text-left') => (
    <th className={`px-3 py-2.5 font-medium ${align}`}>
      <button
        className="inline-flex items-center gap-1 hover:text-foreground"
        onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))}
      >
        {label}
        {sort.key === key && (sort.desc ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
      </button>
    </th>
  );

  const exportCsv = () => {
    const blob = new Blob([toCsv(visible)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gstinvoice-users-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <PageHeader
        eyebrow="Assist"
        title="Users & companies"
        subtitle={`${num(rows.length)} companies on the platform`}
        actions={
          <>
            <LiveTag />
            <Button onClick={exportCsv} disabled={!visible.length}><Download className="w-3.5 h-3.5" /> CSV</Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <input className={`${inputClass} pl-9`} placeholder="Search name, email, phone, GSTIN, city…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`h-8 px-3 rounded-full text-xs font-medium border transition-colors ${filter === f.key ? 'bg-accent text-white border-accent shadow-[0_6px_18px_-8px_rgba(139,92,246,0.8)]' : 'bg-card border-violet-200 dark:border-violet-400/25 hover:bg-violet-50 dark:hover:bg-violet-500/10'}`}
            >
              {f.label} <span className="opacity-70 tabular-nums">{counts[f.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {error && <ErrorBox message={error} onRetry={load} />}
      {loading && !rows.length ? (
        <Spinner />
      ) : (
        <div className={`${surface()} overflow-x-auto`}>
          <table className="w-full text-[13px]">
            <thead className={tableHeadClass}>
              <tr>
                {sortHeader('company_name', 'Company / owner')}
                <th className="px-3 py-2.5 text-left font-medium">Contact</th>
                <th className="px-3 py-2.5 text-left font-medium">Status</th>
                {sortHeader('invoices', 'Invoices', 'text-right')}
                {sortHeader('billed_total', 'Billed', 'text-right')}
                {sortHeader('last_sign_in_at', 'Last sign-in')}
                {sortHeader('created_at', 'Joined')}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr
                  key={row.company_id}
                  onClick={() => navigate(`/admin/users/${row.company_id}`)}
                  className="border-b border-violet-100 dark:border-violet-400/10 last:border-0 hover:bg-violet-50/70 dark:hover:bg-violet-500/[0.08] cursor-pointer transition-colors"
                >
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-3">
                      <span className={`w-8 h-8 rounded-lg flex-shrink-0 inline-flex items-center justify-center text-[13px] font-semibold ${isSuspended(row) ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300' : 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'}`}>
                        {String(row.company_name || '?')[0].toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="font-medium text-foreground">{row.company_name || '—'}</div>
                        <div className="text-xs text-muted-foreground">{row.owner_name || '—'}{row.gstin ? ` · ${row.gstin}` : ''}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="truncate max-w-[220px]">{row.email || '—'}</div>
                    <div className="text-xs text-muted-foreground">{row.phone || ''}{row.city ? ` · ${row.city}` : ''}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {isSuspended(row) ? <Badge tone="red">Suspended</Badge> : <Badge tone="green">Active</Badge>}
                      {!row.email_confirmed && <Badge tone="amber">Email unconfirmed</Badge>}
                      {row.is_platform_admin && <Badge tone="violet">Admin</Badge>}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {num(row.invoices)}
                    <div className="text-xs text-muted-foreground">{row.last_invoice_at ? timeAgo(row.last_invoice_at) : 'none yet'}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inr(row.billed_total)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{timeAgo(row.last_sign_in_at)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(row.created_at)}</td>
                </tr>
              ))}
              {!visible.length && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-muted-foreground">No companies match.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
