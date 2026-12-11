import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Ban, CheckCircle2, Eye, KeyRound, LifeBuoy, Mail, PlayCircle, ShieldAlert, Trash2, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import {
  Badge, Button, Card, ConfirmDialog, ErrorBox, LiveTag, Modal, Spinner, StatTile, fmtDate, inputClass, inr, num, timeAgo, useLiveRefresh,
} from './adminUi';
import { DataBrowser, RecordEditor } from './AdminData';
import { FEATURE_LABELS, featureOrder } from './AdminFeatures';
import { AuditEntry } from './AdminAuditLog';
import { CompanyErrors } from './AdminErrors';
import { AssistDialog } from './AdminAssist';

interface Detail {
  company: Record<string, any>;
  settings: Record<string, any> | null;
  owner: Record<string, any> | null;
  auth: {
    id: string; email: string; phone: string | null; created_at: string; last_sign_in_at: string | null;
    email_confirmed_at: string | null; banned_until: string | null; providers: string[];
  } | null;
  mpin: { failed_attempts: number; locked_until: string | null; last_used_at: string | null; updated_at: string } | null;
  auditors: Record<string, any>[];
  stats: Record<string, any> | null;
  feature_overrides: Array<{ feature_key: string; enabled: boolean }>;
  features: Record<string, boolean>;
  activity: any[];
}

type Tab = 'account' | 'errors' | 'company' | 'features' | 'view' | 'data' | 'activity';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'account', label: 'Account' },
  { key: 'errors', label: 'Errors' },
  { key: 'company', label: 'Company & settings' },
  { key: 'features', label: 'Features' },
  { key: 'view', label: 'View as user' },
  { key: 'data', label: 'Data fixes' },
  { key: 'activity', label: 'Activity' },
];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 border-b border-border last:border-0 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right text-foreground">{children}</span>
    </div>
  );
}

export function AdminUserDetail() {
  const { companyId = '' } = useParams();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('account');
  const [busy, setBusy] = useState('');
  const [dialog, setDialog] = useState<null | 'suspend' | 'delete' | 'password' | 'email' | 'assist'>(null);
  const [newPassword, setNewPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');

  const load = useCallback(async () => {
    try {
      setDetail(await adminApi<Detail>('user_detail', { company_id: companyId }));
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load this account');
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);
  // Live, but paused while a dialog is open or an action is running.
  useLiveRefresh(load, 20_000, !dialog && !busy);

  const run = async (key: string, action: string, params: Record<string, unknown>, success: string) => {
    setBusy(key);
    try {
      await adminApi(action, { company_id: companyId, ...params });
      toast.success(success);
      await load();
      return true;
    } catch (err: any) {
      toast.error(err?.message || 'Action failed');
      return false;
    } finally {
      setBusy('');
    }
  };

  if (loading && !detail) return <Spinner />;
  if (error && !detail) return <ErrorBox message={error} onRetry={load} />;
  if (!detail) return null;

  const { company, auth, owner, mpin, stats } = detail;
  const banned = Boolean(auth?.banned_until && Date.parse(auth.banned_until) > Date.now());
  const suspended = banned || company.is_active === false || owner?.is_active === false;
  const mpinLocked = Boolean(mpin?.locked_until && Date.parse(mpin.locked_until) > Date.now());

  return (
    <>
      <Link to="/admin/users" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground mb-3">
        <ArrowLeft className="w-3.5 h-3.5" /> All users
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-lg border border-border bg-muted/40 flex items-center justify-center overflow-hidden">
            {company.company_logo ? <img src={company.company_logo} alt="" className="max-w-full max-h-full object-contain" /> : <span className="text-lg font-semibold text-muted-foreground">{String(company.company_name || '?')[0]}</span>}
          </div>
          <div>
            <h1 className="text-xl font-semibold">{company.company_name}</h1>
            <div className="text-sm text-muted-foreground">
              {owner?.full_name || '—'} · {auth?.email || owner?.email || company.email}
              {company.gstin ? ` · ${company.gstin}` : ''}
            </div>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {suspended ? <Badge tone="red">Suspended</Badge> : <Badge tone="green">Active</Badge>}
              {auth && !auth.email_confirmed_at && <Badge tone="amber">Email unconfirmed</Badge>}
              {detail.settings?.taxpayer_type === 'composition' && <Badge tone="blue">Composition</Badge>}
              {mpin && <Badge tone="violet">MPIN set</Badge>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <LiveTag />
          <Button variant="primary" onClick={() => setDialog('assist')}><LifeBuoy className="w-3.5 h-3.5" /> Help this user</Button>
        </div>
      </div>

      <div className="flex gap-1 border-b border-border mb-4 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-3.5 py-2 text-sm whitespace-nowrap border-b-2 -mb-px transition-colors ${tab === t.key ? 'border-accent text-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'account' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <Card title="Login">
            <Row label="Login email">{auth?.email || '—'}</Row>
            <Row label="Email confirmed">{auth?.email_confirmed_at ? fmtDate(auth.email_confirmed_at, true) : 'No'}</Row>
            <Row label="Joined">{fmtDate(auth?.created_at || company.created_at, true)}</Row>
            <Row label="Last sign-in">{auth?.last_sign_in_at ? `${fmtDate(auth.last_sign_in_at, true)} (${timeAgo(auth.last_sign_in_at)})` : 'never'}</Row>
            <Row label="Phone">{company.phone || auth?.phone || '—'}</Row>
            <Row label="MPIN">
              {mpin ? `${mpinLocked ? 'Locked until ' + fmtDate(mpin.locked_until, true) : 'Set'} · ${mpin.failed_attempts} failed tries` : 'Not set'}
            </Row>
            <Row label="Suspended">{suspended ? 'Yes' : 'No'}</Row>
          </Card>

          <Card title="Actions">
            <div className="grid sm:grid-cols-2 gap-2">
              <Button busy={busy === 'reset'} onClick={() => run('reset', 'send_user_reset', {}, 'Password reset email sent')}>
                <Mail className="w-3.5 h-3.5" /> Email reset link
              </Button>
              <Button onClick={() => { setNewPassword(''); setDialog('password'); }}>
                <KeyRound className="w-3.5 h-3.5" /> Set a password
              </Button>
              <Button onClick={() => { setNewEmail(auth?.email || ''); setDialog('email'); }}>
                <Mail className="w-3.5 h-3.5" /> Change login email
              </Button>
              <Button disabled={!auth || Boolean(auth.email_confirmed_at)} busy={busy === 'confirm'} onClick={() => run('confirm', 'confirm_email', {}, 'Email marked as confirmed')}>
                <CheckCircle2 className="w-3.5 h-3.5" /> Confirm email
              </Button>
              <Button disabled={!mpin} busy={busy === 'unlock'} onClick={() => run('unlock', 'mpin', { mode: 'unlock' }, 'MPIN unlocked')}>
                <KeyRound className="w-3.5 h-3.5" /> Unlock MPIN
              </Button>
              <Button disabled={!mpin} busy={busy === 'clear'} onClick={() => run('clear', 'mpin', { mode: 'clear' }, 'MPIN removed. They can set a new one.')}>
                <KeyRound className="w-3.5 h-3.5" /> Remove MPIN
              </Button>
              <Button variant={suspended ? 'primary' : 'secondary'} onClick={() => setDialog('suspend')}>
                {suspended ? <><PlayCircle className="w-3.5 h-3.5" /> Reactivate account</> : <><Ban className="w-3.5 h-3.5" /> Suspend account</>}
              </Button>
              <Button variant="danger" onClick={() => setDialog('delete')}>
                <Trash2 className="w-3.5 h-3.5" /> Delete account
              </Button>
            </div>
          </Card>

          <Card title="Usage" className="lg:col-span-2">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <StatTile label="Invoices" value={num(stats?.invoices)} hint={`${num(stats?.issued_invoices)} issued · last ${timeAgo(stats?.last_invoice_at)}`} />
              <StatTile label="Billed" value={inr(stats?.billed_total)} />
              <StatTile label="Customers · Items" value={`${num(stats?.customers)} · ${num(stats?.items)}`} />
              <StatTile label="Quotations · Auditors" value={`${num(stats?.quotations)} · ${num(stats?.auditors)}`} />
            </div>
          </Card>
        </div>
      )}

      {tab === 'errors' && <CompanyErrors companyId={companyId} companyName={company.company_name} />}

      {tab === 'company' && (
        <div className="space-y-4">
          <Card title="Company profile (what prints on invoices)">
            <RecordEditor table="companies" row={company} onSaved={() => load()} hide={['owner_auth_user_id']} />
          </Card>
          <Card title="Invoice settings">
            {detail.settings ? (
              <RecordEditor table="company_settings" row={detail.settings} onSaved={() => load()} />
            ) : (
              <p className="text-sm text-muted-foreground">This company has no settings row yet. It is created the first time they open Settings.</p>
            )}
          </Card>
        </div>
      )}

      {tab === 'features' && <CompanyFeatures detail={detail} companyId={companyId} onChanged={load} />}

      {tab === 'view' && (
        <div className="space-y-4">
          <div className="flex items-start gap-2 text-sm border border-sky-200 bg-sky-50 text-sky-900 rounded-lg px-4 py-3">
            <Eye className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>Read-only. Invoices open exactly as the user issued them, in their own format, and you can print or download them. Other records show their saved details. Nothing can be changed from this tab; use <strong>Data fixes</strong> to edit.</span>
          </div>
          <DataBrowser companyId={companyId} editable={false} />
        </div>
      )}

      {tab === 'data' && (
        <div className="space-y-4">
          <div className="flex items-start gap-2 text-sm border border-amber-200 bg-amber-50 text-amber-900 rounded-lg px-4 py-3">
            <Wrench className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>Edits here change the user's live data straight away. Totals are <strong>not</strong> recalculated automatically: if you change a line item, update the document's totals too. Every change is recorded in the audit log with its old value.</span>
          </div>
          <DataBrowser companyId={companyId} editable />
        </div>
      )}

      {tab === 'activity' && (
        <Card title="Admin changes to this account">
          {detail.activity.length ? (
            <div className="divide-y divide-border">{detail.activity.map((entry) => <AuditEntry key={entry.id} entry={entry} />)}</div>
          ) : (
            <p className="text-sm text-muted-foreground">No admin changes yet.</p>
          )}
        </Card>
      )}

      {dialog === 'suspend' && (
        <ConfirmDialog
          title={suspended ? 'Reactivate this account?' : 'Suspend this account?'}
          message={suspended
            ? 'The owner and their auditors can sign in again straight away.'
            : 'The owner and their auditors are blocked from signing in. Their data is kept, and you can reactivate them at any time.'}
          confirmLabel={suspended ? 'Reactivate' : 'Suspend'}
          danger={!suspended}
          withNote
          onConfirm={async ({ note }) => {
            if (await run('suspend', 'set_suspended', { suspended: !suspended, note }, suspended ? 'Account reactivated' : 'Account suspended')) setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'delete' && (
        <ConfirmDialog
          title="Delete this account permanently?"
          message={<span className="flex gap-2"><ShieldAlert className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />This deletes the login, the company and all of its invoices, customers, items, receipts and auditors. It cannot be undone.</span>}
          confirmLabel="Delete forever"
          typeToConfirm={company.company_name}
          withNote
          onConfirm={async ({ typed, note }) => {
            try {
              await adminApi('delete_account', { company_id: companyId, confirm_name: typed, note });
              toast.success('Account deleted');
              navigate('/admin/users');
            } catch (err: any) {
              toast.error(err?.message || 'Delete failed');
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'assist' && (
        <AssistDialog companyId={companyId} companyName={company.company_name} defaultMessage={'Hi {{first_name}}, '} onClose={() => setDialog(null)} />
      )}

      {dialog === 'password' && (
        <Modal title="Set a password for this user" onClose={() => setDialog(null)}>
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">Their current password stops working. Tell them the new one privately and ask them to change it from the app.</p>
            <input className={inputClass} type="text" placeholder="New password (min 8 characters)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoFocus />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setDialog(null)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={newPassword.length < 8}
                busy={busy === 'password'}
                onClick={async () => { if (await run('password', 'set_user_password', { password: newPassword }, 'Password changed')) setDialog(null); }}
              >
                Set password
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {dialog === 'email' && (
        <Modal title="Change login email" onClose={() => setDialog(null)}>
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">They sign in with the new address from now on. It is marked as confirmed.</p>
            <input className={inputClass} type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} autoFocus />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setDialog(null)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={!newEmail.includes('@') || newEmail === auth?.email}
                busy={busy === 'email'}
                onClick={async () => { if (await run('email', 'set_login_email', { email: newEmail }, 'Login email changed')) setDialog(null); }}
              >
                Change email
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

function CompanyFeatures({ detail, companyId, onChanged }: { detail: Detail; companyId: string; onChanged: () => void }) {
  const [busy, setBusy] = useState('');
  const overrides = new Map(detail.feature_overrides.map((o) => [o.feature_key, o.enabled]));
  const keys = featureOrder(Object.keys(detail.features));

  const setOverride = async (key: string, value: 'default' | 'on' | 'off') => {
    setBusy(key);
    try {
      await adminApi('set_feature', { company_id: companyId, feature_key: key, enabled: value === 'default' ? null : value === 'on' });
      toast.success('Saved. The user sees it the next time the app loads or regains focus.');
      onChanged();
    } catch (err: any) {
      toast.error(err?.message || 'Could not save');
    } finally {
      setBusy('');
    }
  };

  return (
    <Card title="Modules for this company">
      <p className="text-sm text-muted-foreground mb-3">"Default" follows the platform-wide switch on the Feature switches page. On or Off applies to this company only.</p>
      <div className="divide-y divide-border">
        {keys.map((key) => {
          const override = overrides.has(key) ? (overrides.get(key) ? 'on' : 'off') : 'default';
          const effective = detail.features[key] !== false;
          return (
            <div key={key} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div>
                <div className="text-sm font-medium">{FEATURE_LABELS[key] || key}</div>
                <div className="text-xs text-muted-foreground">Now: {effective ? 'visible' : 'hidden'} for this company</div>
              </div>
              <div className="inline-flex rounded-lg border border-border overflow-hidden text-xs">
                {(['default', 'on', 'off'] as const).map((value) => (
                  <button
                    key={value}
                    disabled={busy === key}
                    onClick={() => override !== value && setOverride(key, value)}
                    className={`px-3 h-8 capitalize transition-colors ${override === value ? (value === 'off' ? 'bg-red-600 text-white' : value === 'on' ? 'bg-emerald-600 text-white' : 'bg-primary text-white') : 'hover:bg-muted'}`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
