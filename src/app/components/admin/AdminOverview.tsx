import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity, ArrowRight, Bug, CheckCircle2, CircleAlert, FileText, IndianRupee, Layers, LifeBuoy, LogIn, Megaphone, OctagonAlert,
  Siren, ToggleRight, UserPlus, Users,
} from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import { Card, ErrorBox, IconTile, LiveTag, PageHeader, Spinner, StatTile, inr, num, surface, timeAgo, useLiveRefresh } from './adminUi';
import { LiveErrorsCard } from './AdminErrors';
import { SystemHealthCard } from './AdminHealth';
import { openFinder } from './AdminCommand';
import { pulseLevel, usePulse } from './AdminLayout';

interface Overview {
  companies: number;
  active_companies: number;
  auditors: number;
  customers: number;
  items: number;
  quotations: number;
  invoices: number;
  issued_invoices: number;
  billed_total: number;
  billed_this_month: number;
  invoices_7d: number;
  signups_7d: number;
  signups_30d: number;
  active_companies_7d: number;
  active_logins_7d: number;
  daily: Array<{ day: string; signups: number; invoices: number }>;
}

const BAR_COLOR = 'var(--accent, #8B5CF6)';

function shortDay(value: string) {
  return new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

/** One measure per chart: signups and invoices differ in scale, so no shared axis. */
function DailyChart({ data, dataKey, label }: { data: Overview['daily']; dataKey: 'signups' | 'invoices'; label: string }) {
  const total = data.reduce((sum, d) => sum + Number(d[dataKey] || 0), 0);
  return (
    <Card title={`${label} per day`} subtitle="Last 30 days" actions={<span className="text-xs font-semibold text-muted-foreground tabular-nums">{num(total)} total</span>}>
      <div className="h-48" role="img" aria-label={`${label} per day for the last 30 days, ${total} in total`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, left: -24, bottom: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} />
            <XAxis dataKey="day" tickFormatter={shortDay} tick={{ fontSize: 11, fill: 'currentColor', opacity: 0.6 }} tickLine={false} axisLine={false} interval={6} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'currentColor', opacity: 0.6 }} tickLine={false} axisLine={false} />
            <Tooltip
              cursor={{ fill: 'currentColor', fillOpacity: 0.05 }}
              labelFormatter={(value) => new Date(value as string).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}
              formatter={(value) => [num(value as number), label]}
              contentStyle={{ fontSize: 12, borderRadius: 8 }}
            />
            <Bar dataKey={dataKey} fill={BAR_COLOR} radius={[4, 4, 0, 0]} maxBarSize={18} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Status hero: one sentence that says whether anything needs the admin now.
// ---------------------------------------------------------------------------

function StatusHero() {
  const pulse = usePulse();
  const level = pulseLevel(pulse);

  const look = {
    ok: {
      wrap: 'from-emerald-500/10 via-emerald-500/5 to-transparent border-emerald-200 dark:border-emerald-500/30',
      icon: <CheckCircle2 />, tone: 'green' as const,
      title: 'All clear. Everything is running normally.',
      text: 'No incidents and no new errors in the last hour. Nothing needs you right now.',
    },
    degraded: {
      wrap: 'from-amber-500/15 via-amber-500/5 to-transparent border-amber-300 dark:border-amber-500/40',
      icon: <CircleAlert />, tone: 'amber' as const,
      title: 'Something needs your attention.',
      text: 'Most things work, but users may be running into problems. Start with the items below.',
    },
    down: {
      wrap: 'from-red-500/15 via-red-500/5 to-transparent border-red-300 dark:border-red-500/40',
      icon: <OctagonAlert />, tone: 'red' as const,
      title: 'Emergency: part of the platform is down.',
      text: 'Users are affected. Follow the steps below, and tell users with a banner if it will take a while.',
    },
  }[level];

  const items: Array<{ key: string; icon: ReactNode; text: ReactNode; to: string; action: string; tone: 'red' | 'amber' }> = [];
  for (const i of pulse.incidents) {
    items.push({
      key: `inc-${i.title}`, icon: <Activity />, tone: i.severity === 'down' ? 'red' : 'amber',
      text: <><strong>{i.title}</strong> <span className="text-muted-foreground">· {i.severity === 'down' ? 'down' : 'degraded'} for {timeAgo(i.started_at).replace(' ago', '')}</span></>,
      to: '/admin/health', action: 'See what failed',
    });
  }
  if (pulse.errorsLastHour > 0) {
    items.push({
      key: 'errors', icon: <Bug />, tone: pulse.crashes24h > 0 ? 'red' : 'amber',
      text: <><strong>{num(pulse.errorsLastHour)} error{pulse.errorsLastHour === 1 ? '' : 's'}</strong> users hit in the last hour <span className="text-muted-foreground">· {num(pulse.usersAffected24h)} users affected today</span></>,
      to: '/admin/errors', action: 'See the errors',
    });
  }

  return (
    <section className={`relative overflow-hidden rounded-2xl border bg-gradient-to-r ${look.wrap} bg-card p-5 sm:p-6 mb-6`}>
      <div className="flex flex-col md:flex-row md:items-center gap-4">
        <IconTile tone={look.tone} size="lg">{look.icon}</IconTile>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg sm:text-xl font-semibold tracking-tight">{pulse.loaded ? look.title : 'Checking the platform…'}</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {pulse.loaded ? look.text : 'Looking at system health and live errors.'}
            {pulse.healthCheckedAt && <> Last health check {timeAgo(pulse.healthCheckedAt)}.</>}
          </p>
        </div>
        {level !== 'ok' && (
          <Link
            to="/admin/communication"
            className="inline-flex items-center justify-center gap-1.5 h-10 px-5 rounded-full bg-accent text-white text-[13px] font-semibold shadow-[0_8px_24px_-8px_rgba(139,92,246,0.65)] hover:bg-accent/90 transition-all whitespace-nowrap"
          >
            <Megaphone className="w-3.5 h-3.5" /> Tell all users
          </Link>
        )}
      </div>

      {items.length > 0 && (
        <ul className="mt-4 grid gap-2">
          {items.map((item) => (
            <li key={item.key}>
              <Link to={item.to} className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-card/80 border border-border hover:border-violet-300 dark:hover:border-violet-400/40 transition-colors">
                <IconTile tone={item.tone} size="sm">{item.icon}</IconTile>
                <span className="flex-1 min-w-0 text-sm truncate">{item.text}</span>
                <span className="text-xs font-semibold text-accent inline-flex items-center gap-1 whitespace-nowrap">{item.action} <ArrowRight className="w-3.5 h-3.5" /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Quick actions: the four things an admin does most when helping.
// ---------------------------------------------------------------------------

function QuickAction({ icon, tone, title, text, onClick, to }: {
  icon: ReactNode; tone: 'violet' | 'sky' | 'amber' | 'green'; title: string; text: string; onClick?: () => void; to?: string;
}) {
  const inner = (
    <>
      <IconTile tone={tone}>{icon}</IconTile>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-muted-foreground mt-0.5">{text}</span>
      </span>
      <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-accent group-hover:translate-x-0.5 transition-all" />
    </>
  );
  const cls = `${surface()} group flex items-center gap-3 p-4 text-left hover:shadow-[0_8px_24px_-8px_rgba(139,92,246,0.25)] hover:border-violet-300 dark:hover:border-violet-400/40 transition-all`;
  return to ? <Link to={to} className={cls}>{inner}</Link> : <button onClick={onClick} className={cls}>{inner}</button>;
}

// ---------------------------------------------------------------------------
// Emergency playbook: what to do, in plain steps, for the common cases.
// ---------------------------------------------------------------------------

const PLAYBOOK: Array<{ icon: ReactNode; tone: 'red' | 'amber' | 'violet' | 'sky'; title: string; steps: Array<{ text: string; to?: string; finder?: boolean }> }> = [
  {
    icon: <Siren />, tone: 'red', title: 'The app is down for everyone',
    steps: [
      { text: 'Open System health and see which check is red', to: '/admin/health' },
      { text: 'Post a critical banner so users know you are on it', to: '/admin/communication' },
      { text: 'When it recovers, you get an email; remove the banner' },
    ],
  },
  {
    icon: <LogIn />, tone: 'amber', title: 'One user can’t sign in',
    steps: [
      { text: 'Find them (Ctrl K) and open their account', finder: true },
      { text: 'Use the quick fixes: unlock MPIN, confirm email, or email a reset link' },
      { text: 'Press Help this user to tell them it’s sorted' },
    ],
  },
  {
    icon: <Bug />, tone: 'violet', title: 'A screen or module is broken',
    steps: [
      { text: 'Open Live errors to see who is hitting what', to: '/admin/errors' },
      { text: 'If it is spreading, switch that module off for now', to: '/admin/features' },
      { text: 'Mark the issue resolved when fixed; it reopens if it happens again' },
    ],
  },
  {
    icon: <FileText />, tone: 'sky', title: 'A user’s data or settings are wrong',
    steps: [
      { text: 'Find the user and open View as user to see what they see', finder: true },
      { text: 'Fix the record in Data fixes or Company & settings' },
      { text: 'Every change is in the Audit log and can be checked later', to: '/admin/audit-log' },
    ],
  },
];

function Playbook() {
  return (
    <Card title="Emergency playbook" subtitle="What to do, step by step" icon={<LifeBuoy />}>
      <div className="grid md:grid-cols-2 gap-3">
        {PLAYBOOK.map((p) => (
          <div key={p.title} className="rounded-xl border border-violet-100 dark:border-violet-400/15 bg-violet-50/40 dark:bg-violet-500/[0.04] p-4">
            <div className="flex items-center gap-2.5 mb-2.5">
              <IconTile tone={p.tone} size="sm">{p.icon}</IconTile>
              <div className="text-sm font-semibold">{p.title}</div>
            </div>
            <ol className="space-y-1.5">
              {p.steps.map((s, i) => (
                <li key={i} className="flex items-start gap-2 text-[13px]">
                  <span className="mt-px w-5 h-5 flex-shrink-0 rounded-full bg-card border border-violet-200 dark:border-violet-400/25 text-[11px] font-semibold text-violet-700 dark:text-violet-300 inline-flex items-center justify-center">{i + 1}</span>
                  {s.to ? <Link to={s.to} className="hover:text-accent underline-offset-2 hover:underline">{s.text}</Link>
                    : s.finder ? <button onClick={openFinder} className="text-left hover:text-accent hover:underline underline-offset-2">{s.text}</button>
                      : <span>{s.text}</span>}
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

function SectionTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-2 mb-3 px-1">
      <h3 className="text-[15px] font-semibold tracking-tight">{children}</h3>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

export function AdminOverview() {
  const navigate = useNavigate();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const result = await adminApi<{ overview: Overview }>('overview');
      setData(result.overview);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load the overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(load, 30_000);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <PageHeader
        eyebrow="Command centre"
        title={greeting}
        subtitle="Everything that needs you, live. Problems show at the top the moment they happen."
        actions={<LiveTag />}
      />

      <StatusHero />

      <SectionTitle>Quick actions</SectionTitle>
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-6">
        <QuickAction icon={<LifeBuoy />} tone="green" title="Find & help a user" text="Search by name, phone, email or GSTIN" onClick={openFinder} />
        <QuickAction icon={<Megaphone />} tone="violet" title="Tell all users" text="Banner in the app or an email" to="/admin/communication" />
        <QuickAction icon={<ToggleRight />} tone="amber" title="Switch a module off" text="Stop a broken screen for everyone" to="/admin/features" />
        <QuickAction icon={<Layers />} tone="sky" title="Change a setting for many" text="One setting, every company, undoable" to="/admin/bulk" />
      </div>

      <SectionTitle hint="Updates live">Live monitoring</SectionTitle>
      <div className="grid gap-4 mb-6">
        <SystemHealthCard />
        <LiveErrorsCard />
      </div>

      <div className="mb-6"><Playbook /></div>

      <SectionTitle hint={<button onClick={() => navigate('/admin/users')} className="font-semibold text-accent hover:underline">All users</button>}>Platform at a glance</SectionTitle>
      {error && <ErrorBox message={error} onRetry={load} />}
      {!data && loading && <Spinner />}
      {data && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label="Companies" icon={<Users />} value={num(data.companies)} hint={`${num(data.active_companies)} active · ${num(data.signups_7d)} new this week`} />
            <StatTile label="Signed in (7 days)" icon={<LogIn />} tone="sky" value={num(data.active_logins_7d)} hint={`${num(data.active_companies_7d)} companies billed this week`} />
            <StatTile label="Invoices" icon={<FileText />} tone="amber" value={num(data.invoices)} hint={`${num(data.issued_invoices)} issued · ${num(data.invoices_7d)} this week`} />
            <StatTile label="Billed on platform" icon={<IndianRupee />} tone="green" value={inr(data.billed_total)} hint={`${inr(data.billed_this_month)} this month`} />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label="New signups (30 days)" icon={<UserPlus />} value={num(data.signups_30d)} />
            <StatTile label="Customers" icon={<Users />} tone="sky" value={num(data.customers)} />
            <StatTile label="Items" icon={<Layers />} tone="amber" value={num(data.items)} />
            <StatTile label="Quotations · Auditors" icon={<FileText />} tone="slate" value={`${num(data.quotations)} · ${num(data.auditors)}`} />
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <DailyChart data={data.daily || []} dataKey="signups" label="Signups" />
            <DailyChart data={data.daily || []} dataKey="invoices" label="Invoices created" />
          </div>
        </div>
      )}
    </>
  );
}
