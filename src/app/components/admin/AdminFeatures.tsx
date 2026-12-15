import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  BarChart3, Boxes, ChevronRight, ClipboardList, FileCheck, FileMinus, FileText, Package, Receipt, ShieldCheck, Truck, Users, Wallet,
} from 'lucide-react';
import { adminApi } from '../../../lib/adminSupabase';
import { ErrorBox, LiveTag, PageHeader, Spinner, Toggle, useLiveRefresh } from './adminUi';

export const FEATURE_LABELS: Record<string, string> = {
  customers: 'Customers',
  items: 'Items & Services',
  invoices: 'Tax Invoices / Bills of Supply',
  quotations: 'Estimates & Quotations',
  'delivery-challans': 'Delivery Challans',
  'credit-notes': 'Credit / Debit Notes',
  'e-invoice': 'E-invoice JSON',
  receipts: 'Receipts',
  outstanding: 'Outstanding',
  reports: 'Reports & GSTR-1',
  'auditor-management': 'Auditor Management',
};

/** One line on what the module is, so the admin knows what switching it off takes away. */
const FEATURE_INFO: Record<string, { icon: ComponentType<{ className?: string }>; about: string }> = {
  customers: { icon: Users, about: 'Customer list, addresses and GSTINs' },
  items: { icon: Package, about: 'Products and services with HSN and rates' },
  invoices: { icon: FileText, about: 'Creating, printing and sharing invoices' },
  quotations: { icon: ClipboardList, about: 'Estimates that convert into invoices' },
  'delivery-challans': { icon: Truck, about: 'Goods sent without a sale' },
  'credit-notes': { icon: FileMinus, about: 'Returns and price corrections' },
  'e-invoice': { icon: FileCheck, about: 'Checks invoices and makes the file for the e-invoice portal' },
  receipts: { icon: Receipt, about: 'Payments received against invoices' },
  outstanding: { icon: Wallet, about: 'Who owes what, and for how long' },
  reports: { icon: BarChart3, about: 'Sales reports and the GSTR-1 export' },
  'auditor-management': { icon: ShieldCheck, about: 'Read-only access for a CA or auditor' },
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
  const onCount = flags.filter((f) => f.enabled).length;
  const overridesByFeature = useMemo(() => {
    const map: Record<string, number> = {};
    overrides.forEach((o) => { map[o.feature_key] = (map[o.feature_key] || 0) + 1; });
    return map;
  }, [overrides]);
  const companiesWithOverrides = new Set(overrides.map((o) => o.company_id)).size;

  return (
    <>
      <PageHeader
        eyebrow="Control"
        title="Feature switches"
        subtitle="Turn app modules on or off for everyone. A company can have its own setting on its Features tab."
        actions={<LiveTag />}
      />
      {error && <div className="mb-4"><ErrorBox message={error} onRetry={load} /></div>}
      {loading && !flags.length ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {/* Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { label: 'Modules on', value: `${onCount} / ${flags.length}`, note: onCount === flags.length ? 'Everything is available' : `${flags.length - onCount} switched off for everyone` },
              { label: 'Company overrides', value: String(overrides.length), note: overrides.length ? `across ${companiesWithOverrides} compan${companiesWithOverrides === 1 ? 'y' : 'ies'}` : 'Everyone follows the switches below' },
              { label: 'How it works', value: null, note: 'A company’s own setting always wins over the platform-wide switch.' },
            ].map((s) => (
              <div key={s.label} className="hud-panel px-5 py-4">
                <div className="text-[13px] text-[#8b8a96]">{s.label}</div>
                {s.value != null && <div className="hud-display mt-2 text-[28px] leading-none font-semibold text-white tabular-nums">{s.value}</div>}
                <div className={`${s.value != null ? 'mt-1.5 text-[12px] text-[#6f6e7a]' : 'mt-2 text-[13.5px] text-white/80 leading-snug'}`}>{s.note}</div>
              </div>
            ))}
          </div>

          {/* Modules */}
          <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-5">
            {sorted.map((flag) => {
              const info = FEATURE_INFO[flag.feature_key];
              const Icon = info?.icon || Boxes;
              const differ = overridesByFeature[flag.feature_key] || 0;
              return (
                <div key={flag.feature_key} className={`hud-panel p-5 flex flex-col ${flag.enabled ? '' : 'is-alert'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <span className={`w-10 h-10 rounded-xl inline-flex items-center justify-center flex-shrink-0 ${flag.enabled ? 'bg-[#7c3aed]/15 text-violet-300' : 'bg-white/[0.05] text-[#6f6e7a]'}`}>
                      <Icon className="w-[18px] h-[18px]" />
                    </span>
                    <Toggle checked={flag.enabled} disabled={busy === flag.feature_key} onChange={(v) => toggle(flag.feature_key, v)} />
                  </div>
                  <div className="mt-4 text-[15px] font-semibold text-white">{FEATURE_LABELS[flag.feature_key] || flag.description || flag.feature_key}</div>
                  <div className="mt-1 mb-4 text-[13px] text-[#8b8a96]">{info?.about || flag.description || flag.feature_key}</div>
                  <div className="mt-auto pt-3 border-t border-white/[0.06] flex flex-col gap-0.5 text-[12.5px]">
                    <span className={flag.enabled ? 'text-emerald-400' : 'text-[#ff9a52]'}>{flag.enabled ? 'On for everyone' : 'Off for everyone'}</span>
                    <span className="text-[#6f6e7a]">{differ ? `${differ} compan${differ === 1 ? 'y has' : 'ies have'} own setting` : 'No overrides'}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Overrides: only takes space when there are some */}
          {overrides.length > 0 && (
            <section className="hud-panel p-5">
              <div className="text-[14px] font-medium text-white/90">Companies with their own setting</div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-[13.5px]">
                  <thead>
                    <tr className="hud-label border-b border-white/[0.06]">
                      <th className="text-left font-medium py-2.5 pr-3">Company</th>
                      <th className="text-left font-medium py-2.5 pr-3">Module</th>
                      <th className="text-left font-medium py-2.5 pr-3">Their setting</th>
                      <th className="py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {overrides.map((o) => (
                      <tr key={`${o.company_id}-${o.feature_key}`} className="border-b border-white/[0.04] last:border-0">
                        <td className="py-3 pr-3 text-white font-medium">{o.companies?.company_name || o.company_id}</td>
                        <td className="py-3 pr-3 text-[#a3a2ad]">{FEATURE_LABELS[o.feature_key] || o.feature_key}</td>
                        <td className="py-3 pr-3">
                          <span className={`px-1.5 py-0.5 rounded-md text-[11.5px] font-medium ${o.enabled ? 'bg-emerald-400/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'}`}>
                            {o.enabled ? 'Always on' : 'Always off'}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <Link to={`/admin/users/${o.company_id}?tab=features`} className="text-[12.5px] text-violet-300 hover:text-white inline-flex items-center gap-0.5">
                            Change <ChevronRight className="w-3.5 h-3.5" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}
