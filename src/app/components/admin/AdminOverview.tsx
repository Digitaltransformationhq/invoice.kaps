import { useCallback, useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { adminApi } from '../../../lib/adminSupabase';
import { Button, Card, ErrorBox, PageHeader, Spinner, StatTile, inr, num } from './adminUi';
import { LiveErrorsCard } from './AdminErrors';
import { SystemHealthCard } from './AdminHealth';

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
    <Card title={`${label} per day, last 30 days`} actions={<span className="text-xs text-muted-foreground tabular-nums">{num(total)} total</span>}>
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

export function AdminOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await adminApi<{ overview: Overview }>('overview');
      setData(result.overview);
    } catch (err: any) {
      setError(err?.message || 'Could not load the overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <PageHeader title="Overview" subtitle="The whole platform at a glance" actions={<Button onClick={load} busy={loading}>Refresh</Button>} />
      <div className="space-y-4 mb-5">
        <SystemHealthCard />
        <LiveErrorsCard />
      </div>
      {error && <ErrorBox message={error} onRetry={load} />}
      {!data && loading && <Spinner />}
      {data && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label="Companies" value={num(data.companies)} hint={`${num(data.active_companies)} active · ${num(data.signups_7d)} new this week`} />
            <StatTile label="Signed in (7 days)" value={num(data.active_logins_7d)} hint={`${num(data.active_companies_7d)} companies billed this week`} />
            <StatTile label="Invoices" value={num(data.invoices)} hint={`${num(data.issued_invoices)} issued · ${num(data.invoices_7d)} this week`} />
            <StatTile label="Billed on platform" value={inr(data.billed_total)} hint={`${inr(data.billed_this_month)} this month`} />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile label="New signups (30 days)" value={num(data.signups_30d)} />
            <StatTile label="Customers" value={num(data.customers)} />
            <StatTile label="Items" value={num(data.items)} />
            <StatTile label="Quotations · Auditors" value={`${num(data.quotations)} · ${num(data.auditors)}`} />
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
