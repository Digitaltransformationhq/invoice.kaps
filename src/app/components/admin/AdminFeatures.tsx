import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import { Badge, Button, Card, ErrorBox, LiveTag, PageHeader, Spinner, Toggle, useLiveRefresh } from './adminUi';

export const FEATURE_LABELS: Record<string, string> = {
  customers: 'Customers',
  items: 'Items & Services',
  invoices: 'Tax Invoices / Bills of Supply',
  quotations: 'Estimates & Quotations',
  'delivery-challans': 'Delivery Challans',
  'credit-notes': 'Credit / Debit Notes',
  receipts: 'Receipts',
  outstanding: 'Outstanding',
  reports: 'Reports & GSTR-1',
  'auditor-management': 'Auditor Management',
};

const ORDER = Object.keys(FEATURE_LABELS);

export function featureOrder(keys: string[]) {
  return [...keys].sort((a, b) => {
    const ia = ORDER.indexOf(a);
    const ib = ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
}

interface Flag { feature_key: string; enabled: boolean; description: string | null }
interface Override { company_id: string; feature_key: string; enabled: boolean; companies: { company_name: string } | null }

export function AdminFeatures() {
  const [flags, setFlags] = useState<Flag[]>([]);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await adminApi<{ flags: Flag[]; overrides: Override[] }>('list_features');
      setFlags(result.flags);
      setOverrides(result.overrides);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load features');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(load, 30_000, !busy);

  const toggle = async (key: string, enabled: boolean) => {
    setBusy(key);
    try {
      await adminApi('set_feature', { feature_key: key, enabled });
      setFlags((list) => list.map((f) => (f.feature_key === key ? { ...f, enabled } : f)));
      toast.success(`${FEATURE_LABELS[key] || key} is now ${enabled ? 'on' : 'off'} for everyone without an override`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not save');
    } finally {
      setBusy('');
    }
  };

  const sorted = featureOrder(flags.map((f) => f.feature_key)).map((k) => flags.find((f) => f.feature_key === k)!);

  return (
    <>
      <PageHeader
        eyebrow="Control"
        title="Feature switches"
        subtitle="Turn app modules on or off for everyone. Per-company overrides live on each user's Features tab."
        actions={<LiveTag />}
      />
      {error && <ErrorBox message={error} onRetry={load} />}
      {loading && !flags.length ? (
        <Spinner />
      ) : (
        <div className="grid lg:grid-cols-2 gap-4 items-start">
          <Card title="Platform-wide">
            <div className="divide-y divide-border">
              {sorted.map((flag) => (
                <div key={flag.feature_key} className="flex items-center justify-between gap-3 py-2.5">
                  <div>
                    <div className="text-sm font-medium">{FEATURE_LABELS[flag.feature_key] || flag.description || flag.feature_key}</div>
                    <div className="text-xs text-muted-foreground font-mono">{flag.feature_key}</div>
                  </div>
                  <Toggle checked={flag.enabled} disabled={busy === flag.feature_key} onChange={(v) => toggle(flag.feature_key, v)} />
                </div>
              ))}
            </div>
          </Card>
          <Card title={`Company overrides (${overrides.length})`}>
            {overrides.length ? (
              <div className="divide-y divide-border">
                {overrides.map((o) => (
                  <div key={`${o.company_id}-${o.feature_key}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <div>
                      <Link to={`/admin/users/${o.company_id}`} className="font-medium hover:text-accent">{o.companies?.company_name || o.company_id}</Link>
                      <div className="text-xs text-muted-foreground">{FEATURE_LABELS[o.feature_key] || o.feature_key}</div>
                    </div>
                    {o.enabled ? <Badge tone="green">Forced on</Badge> : <Badge tone="red">Forced off</Badge>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No company has its own setting. Everyone follows the platform-wide switches.</p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
