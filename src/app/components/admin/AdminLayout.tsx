import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import {
  Activity, Bug, ExternalLink, Layers, LayoutDashboard, LogOut, Megaphone, Menu, ScrollText, Search, ShieldCheck, ToggleRight, Users, X,
} from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import { BrandLockup } from '../brand/BrandLogo';
import { useAdminSession } from './AdminApp';
import { AdminFinder, openFinder } from './AdminCommand';
import { useLiveRefresh } from './adminUi';

// ---------------------------------------------------------------------------
// Pulse: one live feed of "is anything wrong?" shared by the top bar, the
// sidebar badges and the command centre, so they always agree.
// ---------------------------------------------------------------------------

export type PulseStatus = 'ok' | 'degraded' | 'down';

export interface Pulse {
  loaded: boolean;
  health: PulseStatus;
  incidents: Array<{ severity: 'degraded' | 'down'; title: string; started_at: string }>;
  healthCheckedAt: string | null;
  errorsLastHour: number;
  crashes24h: number;
  usersAffected24h: number;
  refresh: () => void;
}

const PulseContext = createContext<Pulse | null>(null);

export function usePulse(): Pulse {
  return useContext(PulseContext) || {
    loaded: false, health: 'ok', incidents: [], healthCheckedAt: null, errorsLastHour: 0, crashes24h: 0, usersAffected24h: 0, refresh: () => undefined,
  };
}

/** Overall state in plain words, used by the top bar and the command centre. */
export function pulseLevel(p: Pulse): PulseStatus {
  if (p.health === 'down' || p.incidents.some((i) => i.severity === 'down')) return 'down';
  if (p.health === 'degraded' || p.incidents.length > 0 || p.errorsLastHour > 0) return 'degraded';
  return 'ok';
}

function usePulseFeed(): Pulse {
  const [state, setState] = useState<Omit<Pulse, 'refresh'>>({
    loaded: false, health: 'ok', incidents: [], healthCheckedAt: null, errorsLastHour: 0, crashes24h: 0, usersAffected24h: 0,
  });

  const refresh = useCallback(() => {
    Promise.allSettled([
      adminApi<{ summary: { last_hour: number; crashes_24h: number; users_affected_24h: number } }>('errors_summary'),
      adminApi<{ open_incidents: Pulse['incidents']; worst: PulseStatus; last_run_at: string | null }>('health_brief'),
    ]).then(([errors, health]) => {
      setState((s) => ({
        ...s,
        loaded: true,
        ...(errors.status === 'fulfilled' ? {
          errorsLastHour: errors.value.summary?.last_hour || 0,
          crashes24h: errors.value.summary?.crashes_24h || 0,
          usersAffected24h: errors.value.summary?.users_affected_24h || 0,
        } : {}),
        ...(health.status === 'fulfilled' ? {
          health: health.value.worst || 'ok',
          incidents: health.value.open_incidents || [],
          healthCheckedAt: health.value.last_run_at,
        } : {}),
      }));
    });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);
  useLiveRefresh(refresh, 20_000);

  return { ...state, refresh };
}

// ---------------------------------------------------------------------------
// Navigation, grouped by what the admin is trying to do.
// ---------------------------------------------------------------------------

type NavItem = { to: string; label: string; icon: typeof Users; end?: boolean; badge?: 'health' | 'errors' };

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Monitor',
    items: [
      { to: '/admin', label: 'Command centre', icon: LayoutDashboard, end: true },
      { to: '/admin/health', label: 'System health', icon: Activity, badge: 'health' },
      { to: '/admin/errors', label: 'Live errors', icon: Bug, badge: 'errors' },
    ],
  },
  {
    label: 'Assist',
    items: [
      { to: '/admin/users', label: 'Users & companies', icon: Users },
      { to: '/admin/communication', label: 'Communication', icon: Megaphone },
    ],
  },
  {
    label: 'Control',
    items: [
      { to: '/admin/features', label: 'Feature switches', icon: ToggleRight },
      { to: '/admin/bulk', label: 'Bulk changes', icon: Layers },
    ],
  },
  {
    label: 'Records',
    items: [{ to: '/admin/audit-log', label: 'Audit log', icon: ScrollText }],
  },
];

export const LEVEL_STYLE: Record<PulseStatus, { pill: string; dot: string; text: string }> = {
  ok: {
    pill: 'bg-emerald-400/[0.08] border-emerald-400/40 text-emerald-300 shadow-[0_0_22px_-8px_rgba(52,211,153,0.9)]',
    dot: 'bg-emerald-400', text: 'Systems nominal',
  },
  degraded: {
    pill: 'bg-[#ff7a1a]/10 border-[#ff7a1a]/50 text-[#ffb27a] shadow-[0_0_22px_-6px_rgba(255,122,26,0.9)]',
    dot: 'bg-[#ff7a1a]', text: 'Attention needed',
  },
  down: {
    pill: 'bg-rose-500/10 border-rose-500/60 text-rose-300 shadow-[0_0_24px_-4px_rgba(244,63,94,0.9)]',
    dot: 'bg-rose-500', text: 'System fault',
  },
};

function StatusPill({ pulse }: { pulse: Pulse }) {
  const level = pulseLevel(pulse);
  const style = LEVEL_STYLE[level];
  const detail = pulse.incidents.length
    ? `${pulse.incidents.length} incident${pulse.incidents.length === 1 ? '' : 's'}`
    : pulse.errorsLastHour ? `${pulse.errorsLastHour} error${pulse.errorsLastHour === 1 ? '' : 's'} this hour` : '';
  return (
    <Link
      to={pulse.incidents.length || level === 'ok' ? '/admin/health' : '/admin/errors'}
      className={`hud-mono inline-flex items-center gap-2 h-9 px-3.5 rounded-full border text-[11.5px] font-semibold uppercase tracking-[0.12em] whitespace-nowrap transition-colors ${style.pill}`}
      title="Live platform status"
    >
      <span className="relative inline-flex w-2 h-2">
        <span className={`absolute inset-0 rounded-full ${style.dot} animate-ping opacity-60`} />
        <span className={`relative inline-flex w-2 h-2 rounded-full ${style.dot}`} />
      </span>
      <span className="hidden sm:inline">{pulse.loaded ? style.text : 'Checking…'}</span>
      {detail && <span className="hidden md:inline font-medium opacity-80">· {detail}</span>}
    </Link>
  );
}

export function AdminLayout() {
  const { email, signOut } = useAdminSession();
  const [open, setOpen] = useState(false);
  const pulse = usePulseFeed();

  const badgeFor = (kind?: 'health' | 'errors') => {
    if (kind === 'health' && pulse.incidents.length > 0) {
      const down = pulse.incidents.some((i) => i.severity === 'down');
      return { text: String(pulse.incidents.length), tone: down ? 'bg-red-500' : 'bg-amber-500', title: 'Open incidents' };
    }
    if (kind === 'errors' && pulse.errorsLastHour > 0) {
      return { text: pulse.errorsLastHour > 99 ? '99+' : String(pulse.errorsLastHour), tone: 'bg-red-500', title: 'Errors in the last hour' };
    }
    return null;
  };

  return (
    <PulseContext.Provider value={pulse}>
      <div className="hud-root min-h-screen text-foreground">
        <div className="hud-backdrop" aria-hidden />
        <aside className={`kaps-app-sidebar fixed inset-y-0 left-0 z-50 w-64 bg-[#0a0920]/85 backdrop-blur-xl border-r border-violet-400/15 transform transition-transform duration-200 lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="flex flex-col h-full">
            <div className="flex items-center justify-between h-16 px-6 border-b border-white/10">
              <BrandLockup tone="paper" className="h-9 w-auto" />
              <button onClick={() => setOpen(false)} className="lg:hidden p-1 hover:bg-white/10 rounded" aria-label="Close menu">
                <X className="w-5 h-5 text-white" />
              </button>
            </div>

            <div className="px-4 py-4 border-b border-white/10">
              <div className="flex items-center gap-3 px-3 py-2 bg-violet-500/[0.07] border border-violet-400/15 rounded-lg">
                <div className="w-8 h-8 bg-gradient-to-br from-violet-400 to-violet-700 rounded-lg flex items-center justify-center flex-shrink-0 shadow-[0_0_18px_-2px_rgba(139,92,246,0.9)]">
                  <ShieldCheck className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white">Platform admin</div>
                  <div className="hud-mono text-[10.5px] text-violet-200/60">ROOT · ACCESS</div>
                </div>
              </div>
            </div>

            <nav className="flex-1 px-4 py-3 overflow-y-auto">
              {NAV_GROUPS.map((group) => (
                <div key={group.label} className="mb-3">
                  <div className="px-3 pt-2 pb-1.5 hud-label !text-[10px] !text-violet-300/50">// {group.label}</div>
                  <ul className="space-y-0.5">
                    {group.items.map((item) => {
                      const badge = badgeFor(item.badge);
                      return (
                        <li key={item.to}>
                          <NavLink
                            to={item.to}
                            end={item.end}
                            onClick={() => setOpen(false)}
                            className={({ isActive }) =>
                              `relative flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${isActive ? 'bg-gradient-to-r from-violet-500/25 to-violet-500/[0.03] text-white shadow-[inset_0_0_0_1px_rgba(167,139,250,0.35),0_0_22px_-6px_rgba(139,92,246,0.8)] before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-full before:bg-[#c4b5fd] before:shadow-[0_0_10px_#a78bfa]' : 'text-white/70 hover:bg-white/[0.06] hover:text-white'}`}
                          >
                            <item.icon className="w-[18px] h-[18px]" />
                            <span className="flex-1">{item.label}</span>
                            {badge && (
                              <span className={`min-w-5 h-5 px-1.5 rounded-full text-white text-[11px] font-semibold inline-flex items-center justify-center ${badge.tone}`} title={badge.title}>
                                {badge.text}
                              </span>
                            )}
                          </NavLink>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
              <a href="/" target="_blank" rel="noreferrer" className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-white/60 hover:bg-white/10 hover:text-white">
                <ExternalLink className="w-[18px] h-[18px]" /> Open the app
              </a>
            </nav>

            <div className="px-4 py-4 border-t border-white/10">
              <div className="flex items-center gap-3 px-3 py-2">
                <div className="w-8 h-8 bg-accent rounded-full flex items-center justify-center flex-shrink-0">
                  <span className="text-sm text-white font-medium">{(email[0] || 'A').toUpperCase()}</span>
                </div>
                <div className="flex-1 overflow-hidden">
                  <div className="text-sm font-medium text-white">Admin</div>
                  <div className="text-xs text-white/60 truncate" title={email}>{email}</div>
                </div>
                <button onClick={signOut} className="p-2 rounded-lg text-white/70 hover:bg-white/10 hover:text-white" title="Sign out" aria-label="Sign out">
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </aside>
        {open && <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setOpen(false)} />}

        <div className="lg:pl-64 relative z-10">
          <header className="kaps-app-header sticky top-0 z-30 h-16 bg-[#07061a]/60 backdrop-blur-xl border-b border-violet-400/15">
            <div className="flex items-center gap-3 h-full px-4 sm:px-6">
              <button onClick={() => setOpen(true)} className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-md hover:bg-muted" aria-label="Open menu">
                <Menu className="w-5 h-5" />
              </button>
              <button
                onClick={openFinder}
                className="hud-mono flex-1 min-w-0 max-w-xl h-9 flex items-center gap-2.5 px-3.5 border border-violet-400/25 bg-white/[0.03] rounded-lg text-[12.5px] text-violet-200/60 hover:border-violet-400/60 hover:shadow-[0_0_20px_-6px_rgba(139,92,246,0.8)] transition text-left"
              >
                <Search className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="flex-1 truncate">&gt; locate user · company · phone · GSTIN</span>
                <kbd className="hidden sm:inline text-[10px] font-semibold border border-border rounded px-1.5 py-0.5">Ctrl K</kbd>
              </button>
              <div className="ml-auto"><StatusPill pulse={pulse} /></div>
            </div>
          </header>
          <main className="p-4 sm:p-6 max-w-[1480px]">
            <Outlet />
          </main>
        </div>
        <AdminFinder />
      </div>
    </PulseContext.Provider>
  );
}
