import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { LayoutDashboard, Users, ToggleRight, Megaphone, ScrollText, LogOut, Menu, X, ShieldCheck, ExternalLink, Bug, Layers, Activity } from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import { BrandLockup } from '../brand/BrandLogo';
import { useAdminSession } from './AdminApp';

const NAV = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/health', label: 'System health', icon: Activity },
  { to: '/admin/errors', label: 'Live errors', icon: Bug },
  { to: '/admin/users', label: 'Users & companies', icon: Users },
  { to: '/admin/features', label: 'Feature switches', icon: ToggleRight },
  { to: '/admin/bulk', label: 'Bulk changes', icon: Layers },
  { to: '/admin/communication', label: 'Communication', icon: Megaphone },
  { to: '/admin/audit-log', label: 'Audit log', icon: ScrollText },
];

export function AdminLayout() {
  const { email, signOut } = useAdminSession();
  const [open, setOpen] = useState(false);
  const [errorsLastHour, setErrorsLastHour] = useState(0);
  const [incidents, setIncidents] = useState<{ count: number; worst: string }>({ count: 0, worst: 'ok' });

  // Red count next to "Live errors": open errors in the last hour.
  useEffect(() => {
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      adminApi<{ summary: { last_hour: number } }>('errors_summary')
        .then((r) => setErrorsLastHour(r.summary?.last_hour || 0))
        .catch(() => undefined);
      adminApi<{ open_incidents: unknown[]; worst: string }>('health_brief')
        .then((r) => setIncidents({ count: r.open_incidents.length, worst: r.worst }))
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <aside className={`fixed inset-y-0 left-0 z-50 w-60 bg-primary transform transition-transform lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex flex-col h-full">
          <div className="flex items-center justify-between h-16 px-5 border-b border-white/10">
            <BrandLockup tone="paper" className="h-8 w-auto" />
            <button onClick={() => setOpen(false)} className="lg:hidden p-1 hover:bg-white/10 rounded" aria-label="Close menu">
              <X className="w-5 h-5 text-white" />
            </button>
          </div>
          <div className="px-5 py-3 border-b border-white/10 flex items-center gap-2 text-xs text-white/80">
            <ShieldCheck className="w-4 h-4" /> Platform admin
          </div>
          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded text-sm transition-colors ${isActive ? 'bg-accent text-white' : 'text-white/80 hover:bg-white/10 hover:text-white'}`
                }
              >
                <item.icon className="w-4 h-4" />
                <span className="flex-1">{item.label}</span>
                {item.to === '/admin/health' && incidents.count > 0 && (
                  <span
                    className={`min-w-5 h-5 px-1.5 rounded-full text-white text-[11px] font-semibold inline-flex items-center justify-center ${incidents.worst === 'down' ? 'bg-red-500' : 'bg-amber-500'}`}
                    title="Open incidents"
                  >
                    {incidents.count}
                  </span>
                )}
                {item.to === '/admin/errors' && errorsLastHour > 0 && (
                  <span className="min-w-5 h-5 px-1.5 rounded-full bg-red-500 text-white text-[11px] font-semibold inline-flex items-center justify-center" title="Errors in the last hour">
                    {errorsLastHour > 99 ? '99+' : errorsLastHour}
                  </span>
                )}
              </NavLink>
            ))}
            <a href="/" target="_blank" rel="noreferrer" className="flex items-center gap-3 px-3 py-2.5 rounded text-sm text-white/60 hover:bg-white/10 hover:text-white">
              <ExternalLink className="w-4 h-4" /> Open the app
            </a>
          </nav>
          <div className="px-4 py-4 border-t border-white/10">
            <div className="text-xs text-white/60 truncate mb-2" title={email}>{email}</div>
            <button onClick={signOut} className="w-full flex items-center gap-2 px-3 py-2 rounded text-sm text-white/80 hover:bg-white/10">
              <LogOut className="w-4 h-4" /> Sign out
            </button>
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="lg:pl-60">
        <header className="lg:hidden sticky top-0 z-30 h-14 bg-background/80 backdrop-blur border-b border-border flex items-center px-4 gap-3">
          <button onClick={() => setOpen(true)} className="h-9 w-9 inline-flex items-center justify-center rounded-md hover:bg-muted" aria-label="Open menu">
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-sm font-semibold">Admin</span>
        </header>
        <main className="p-4 sm:p-6 max-w-[1400px]">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
