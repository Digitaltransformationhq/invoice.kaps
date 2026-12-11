import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Activity, ArrowRight, Bug, Building2, CornerDownLeft, Layers, LayoutDashboard, LifeBuoy, Megaphone, ScrollText, Search, ToggleRight, Users,
} from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import type { AdminUserRow } from './AdminUsers';
import { IconTile, timeAgo } from './adminUi';

/** Any page can open the quick finder with this event (or Ctrl/⌘ + K). */
export const OPEN_FINDER_EVENT = 'admin-open-finder';
export const openFinder = () => window.dispatchEvent(new Event(OPEN_FINDER_EVENT));

const PAGES = [
  { label: 'Command centre', hint: 'Overview of everything', to: '/admin', icon: LayoutDashboard },
  { label: 'System health', hint: 'Is anything down?', to: '/admin/health', icon: Activity },
  { label: 'Live errors', hint: 'Errors users are hitting', to: '/admin/errors', icon: Bug },
  { label: 'Users & companies', hint: 'Everyone on the platform', to: '/admin/users', icon: Users },
  { label: 'Communication', hint: 'Banner or email to users', to: '/admin/communication', icon: Megaphone },
  { label: 'Feature switches', hint: 'Turn a module off or on', to: '/admin/features', icon: ToggleRight },
  { label: 'Bulk changes', hint: 'One setting for many companies', to: '/admin/bulk', icon: Layers },
  { label: 'Audit log', hint: 'Every change made here', to: '/admin/audit-log', icon: ScrollText },
];

// Kept between openings, so the finder is instant after the first time.
let cachedUsers: AdminUserRow[] | null = null;

type Result =
  | { kind: 'user'; user: AdminUserRow; help?: boolean }
  | { kind: 'page'; page: (typeof PAGES)[number] };

/**
 * Quick finder: type a name, company, email, phone or GSTIN to jump to that
 * account (or straight to helping them), or the name of a page.
 */
export function AdminFinder() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<AdminUserRow[]>(cachedUsers || []);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener(OPEN_FINDER_EVENT, show);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(OPEN_FINDER_EVENT, show);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    window.setTimeout(() => inputRef.current?.focus(), 0);
    setLoading(!cachedUsers);
    adminApi<{ users: AdminUserRow[] }>('list_users')
      .then((r) => {
        cachedUsers = r.users;
        setUsers(r.users);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [open]);

  const results = useMemo<Result[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Nothing typed: the pages, then the most recently active accounts.
      const recent = [...users]
        .sort((a, b) => String(b.last_sign_in_at || '').localeCompare(String(a.last_sign_in_at || '')))
        .slice(0, 5)
        .map((user) => ({ kind: 'user' as const, user }));
      return [...recent, ...PAGES.map((page) => ({ kind: 'page' as const, page }))];
    }
    const digits = q.replace(/\D/g, '');
    const matchedUsers = users
      .filter((u) =>
        [u.company_name, u.owner_name, u.email, u.gstin, u.city].some((v) => String(v || '').toLowerCase().includes(q))
        || (digits.length >= 4 && String(u.phone || '').replace(/\D/g, '').includes(digits)))
      .slice(0, 6);
    const userResults: Result[] = matchedUsers.flatMap((user, index) =>
      index === 0 ? [{ kind: 'user' as const, user }, { kind: 'user' as const, user, help: true }] : [{ kind: 'user' as const, user }]);
    const pageResults: Result[] = PAGES
      .filter((p) => `${p.label} ${p.hint}`.toLowerCase().includes(q))
      .map((page) => ({ kind: 'page' as const, page }));
    return [...userResults, ...pageResults];
  }, [query, users]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (result: Result | undefined) => {
    if (!result) return;
    setOpen(false);
    if (result.kind === 'page') navigate(result.page.to);
    else navigate(`/admin/users/${result.user.company_id}${result.help ? '?help=1' : ''}`);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[85] flex items-start justify-center bg-[#0b0b22]/55 backdrop-blur-[2px] p-3 pt-[12vh]" onMouseDown={() => setOpen(false)}>
      <div
        className="w-full max-w-xl bg-card border border-violet-200 dark:border-violet-400/25 rounded-2xl shadow-[0_24px_64px_-16px_rgba(31,27,71,0.5)] overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 h-14 border-b border-violet-100 dark:border-violet-400/10">
          <Search className="w-4 h-4 text-accent" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
              if (e.key === 'Enter') { e.preventDefault(); choose(results[active]); }
              if (e.key === 'Escape') setOpen(false);
            }}
            placeholder="Find a user: name, company, email, phone or GSTIN…"
            className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
          />
          <kbd className="hidden sm:inline text-[10px] font-semibold text-muted-foreground border border-border rounded px-1.5 py-0.5">ESC</kbd>
        </div>

        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
          {loading && !users.length && <div className="px-3 py-6 text-sm text-center text-muted-foreground">Loading accounts…</div>}
          {!loading && query && results.length === 0 && (
            <div className="px-3 py-8 text-sm text-center text-muted-foreground">No account or page matches “{query}”.</div>
          )}
          {results.map((result, index) => {
            const selected = index === active;
            const base = `w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${selected ? 'bg-violet-100/80 dark:bg-violet-500/15' : 'hover:bg-violet-50 dark:hover:bg-violet-500/10'}`;
            const heading = index === 0 || results[index - 1].kind !== result.kind;
            return (
              <div key={`${result.kind}-${result.kind === 'user' ? result.user.company_id + (result.help ? '-help' : '') : result.page.to}`}>
                {heading && (
                  <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-violet-600 dark:text-violet-300">
                    {result.kind === 'user' ? (query ? 'Accounts' : 'Recently active') : 'Go to'}
                  </div>
                )}
                <button data-index={index} className={base} onMouseEnter={() => setActive(index)} onClick={() => choose(result)}>
                  {result.kind === 'user' ? (
                    result.help ? (
                      <>
                        <IconTile tone="green" size="sm"><LifeBuoy /></IconTile>
                        <span className="flex-1 min-w-0 text-[13px]">Help <strong>{result.user.owner_name || result.user.company_name}</strong> now (message in their app and by email)</span>
                      </>
                    ) : (
                      <>
                        <IconTile tone={result.user.banned || !result.user.company_active ? 'red' : 'violet'} size="sm"><Building2 /></IconTile>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13px] font-medium truncate">{result.user.company_name}</span>
                          <span className="block text-xs text-muted-foreground truncate">
                            {[result.user.owner_name, result.user.email, result.user.phone].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                          {result.user.banned || !result.user.company_active ? 'Suspended' : `seen ${timeAgo(result.user.last_sign_in_at)}`}
                        </span>
                      </>
                    )
                  ) : (
                    <>
                      <IconTile tone="slate" size="sm"><result.page.icon /></IconTile>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[13px] font-medium">{result.page.label}</span>
                        <span className="block text-xs text-muted-foreground">{result.page.hint}</span>
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                    </>
                  )}
                  {selected && <CornerDownLeft className="w-3.5 h-3.5 text-accent" />}
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-4 px-4 py-2 border-t border-violet-100 dark:border-violet-400/10 text-[11px] text-muted-foreground">
          <span>↑ ↓ to move</span><span>Enter to open</span><span className="ml-auto">Ctrl / ⌘ + K anywhere</span>
        </div>
      </div>
    </div>
  );
}
