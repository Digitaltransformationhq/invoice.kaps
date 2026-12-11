import { useCallback, useEffect, useState } from 'react';
import { Megaphone, Pencil, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import { useAdminSession } from './AdminApp';
import { Badge, Button, Card, ConfirmDialog, ErrorBox, PageHeader, Toggle, fmtDate, inputClass, num, selectClass, useLiveRefresh } from './adminUi';
import type { AdminUserRow } from './AdminUsers';

interface Announcement {
  id?: string;
  message: string;
  level: 'info' | 'success' | 'warning' | 'critical';
  link_url?: string | null;
  link_label?: string | null;
  company_id?: string | null;
  is_active: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  created_at?: string;
  companies?: { company_name: string } | null;
}

const LEVELS: Array<{ value: Announcement['level']; label: string; tone: 'violet' | 'green' | 'amber' | 'red' }> = [
  { value: 'info', label: 'Info', tone: 'violet' },
  { value: 'success', label: 'Good news', tone: 'green' },
  { value: 'warning', label: 'Warning', tone: 'amber' },
  { value: 'critical', label: 'Critical (cannot be dismissed)', tone: 'red' },
];

const EMPTY: Announcement = { message: '', level: 'info', link_url: '', link_label: '', company_id: null, is_active: true, ends_at: null };

function toLocalInput(value?: string | null) {
  if (!value) return '';
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function useCompanies() {
  const [companies, setCompanies] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    adminApi<{ users: AdminUserRow[] }>('list_users')
      .then((r) => setCompanies(r.users.map((u) => ({ id: u.company_id, name: `${u.company_name}${u.email ? ` (${u.email})` : ''}` })).sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => setCompanies([]));
  }, []);
  return companies;
}

function CompanySelect({ value, onChange, companies, allLabel }: { value: string | null | undefined; onChange: (v: string | null) => void; companies: Array<{ id: string; name: string }>; allLabel: string }) {
  return (
    <select className={selectClass} value={value || ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{allLabel}</option>
      {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

// ---------------------------------------------------------------------------

function Announcements({ companies }: { companies: Array<{ id: string; name: string }> }) {
  const [list, setList] = useState<Announcement[]>([]);
  const [draft, setDraft] = useState<Announcement>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<Announcement | null>(null);

  const load = useCallback(async () => {
    try {
      setList((await adminApi<{ announcements: Announcement[] }>('list_announcements')).announcements);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load announcements');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(load, 30_000);

  const save = async () => {
    setSaving(true);
    try {
      await adminApi('save_announcement', {
        announcement: {
          ...draft,
          link_url: draft.link_url || null,
          link_label: draft.link_label || null,
          ends_at: draft.ends_at ? new Date(draft.ends_at).toISOString() : null,
        },
      });
      toast.success(draft.id ? 'Announcement updated' : 'Announcement posted');
      setDraft(EMPTY);
      load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const setActive = async (a: Announcement, is_active: boolean) => {
    try {
      await adminApi('save_announcement', { announcement: { ...a, is_active } });
      load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not update');
    }
  };

  return (
    <Card title={<span className="inline-flex items-center gap-2"><Megaphone className="w-4 h-4" /> In-app announcement banner</span>}>
      <div className="space-y-3">
        <textarea className={`${inputClass} h-20 py-2`} placeholder="e.g. GSTR-1 JSON export is now live under Reports!" value={draft.message} maxLength={500} onChange={(e) => setDraft({ ...draft, message: e.target.value })} />
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block text-xs text-muted-foreground">Type
            <select className={`${selectClass} mt-1`} value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value as Announcement['level'] })}>
              {LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
          </label>
          <label className="block text-xs text-muted-foreground">Who sees it
            <div className="mt-1"><CompanySelect value={draft.company_id} onChange={(v) => setDraft({ ...draft, company_id: v })} companies={companies} allLabel="Everyone" /></div>
          </label>
          <label className="block text-xs text-muted-foreground">Link (optional)
            <input className={`${inputClass} mt-1`} placeholder="/app/reports or https://…" value={draft.link_url || ''} onChange={(e) => setDraft({ ...draft, link_url: e.target.value })} />
          </label>
          <label className="block text-xs text-muted-foreground">Link text
            <input className={`${inputClass} mt-1`} placeholder="Try it" value={draft.link_label || ''} onChange={(e) => setDraft({ ...draft, link_label: e.target.value })} />
          </label>
          <label className="block text-xs text-muted-foreground">Hide automatically after (optional)
            <input className={`${inputClass} mt-1`} type="datetime-local" value={toLocalInput(draft.ends_at)} onChange={(e) => setDraft({ ...draft, ends_at: e.target.value || null })} />
          </label>
        </div>
        <div className="flex justify-end gap-2">
          {draft.id && <Button onClick={() => setDraft(EMPTY)}>Cancel edit</Button>}
          <Button variant="primary" busy={saving} disabled={!draft.message.trim()} onClick={save}>{draft.id ? 'Update' : 'Post announcement'}</Button>
        </div>
      </div>

      {error && <div className="mt-3"><ErrorBox message={error} onRetry={load} /></div>}
      <div className="mt-5 divide-y divide-border border-t border-border">
        {list.map((a) => {
          const level = LEVELS.find((l) => l.value === a.level) || LEVELS[0];
          const expired = a.ends_at && Date.parse(a.ends_at) < Date.now();
          return (
            <div key={a.id} className="py-3 flex items-start gap-3">
              <Toggle checked={a.is_active} onChange={(v) => setActive(a, v)} />
              <div className="flex-1 min-w-0">
                <div className="text-sm whitespace-pre-line">{a.message}</div>
                <div className="flex flex-wrap items-center gap-1.5 mt-1 text-xs text-muted-foreground">
                  <Badge tone={level.tone}>{level.label.split(' (')[0]}</Badge>
                  <span>{a.company_id ? a.companies?.company_name || 'one company' : 'Everyone'}</span>
                  <span>· posted {fmtDate(a.created_at)}</span>
                  {a.ends_at && <span>· {expired ? 'ended' : 'ends'} {fmtDate(a.ends_at, true)}</span>}
                </div>
              </div>
              <button onClick={() => setDraft({ ...a })} className="p-1.5 rounded hover:bg-muted" title="Edit"><Pencil className="w-3.5 h-3.5" /></button>
              <button onClick={() => setDeleting(a)} className="p-1.5 rounded hover:bg-red-50 hover:text-red-600" title="Delete"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
          );
        })}
        {!list.length && <p className="py-4 text-sm text-muted-foreground">No announcements yet.</p>}
      </div>

      {deleting && (
        <ConfirmDialog
          title="Delete announcement?"
          message="It disappears from the app straight away. To hide it temporarily, switch it off instead."
          confirmLabel="Delete"
          onConfirm={async () => {
            try {
              await adminApi('delete_announcement', { id: deleting.id });
              setDeleting(null);
              load();
            } catch (err: any) {
              toast.error(err?.message || 'Could not delete');
            }
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function BroadcastEmail({ companies }: { companies: Array<{ id: string; name: string }> }) {
  const { email: adminEmail } = useAdminSession();
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [buttonUrl, setButtonUrl] = useState('');
  const [buttonLabel, setButtonLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState<{ total: number } | null>(null);
  const [progress, setProgress] = useState<{ sent: number; failed: number; total: number } | null>(null);
  const [confirming, setConfirming] = useState(false);

  const params = () => ({
    subject, message,
    audience: companyId ? 'company' : 'all',
    company_id: companyId || undefined,
    button_url: buttonUrl || undefined,
    button_label: buttonLabel || undefined,
  });
  const ready = subject.trim() && message.trim();

  useEffect(() => {
    setPreview(null);
  }, [companyId]);

  const doPreview = async () => {
    setBusy('preview');
    try {
      setPreview(await adminApi<{ total: number }>('broadcast_email', { ...params(), mode: 'preview' }));
    } catch (err: any) {
      toast.error(err?.message || 'Preview failed');
    } finally {
      setBusy('');
    }
  };

  const doTest = async () => {
    setBusy('test');
    try {
      await adminApi('broadcast_email', { ...params(), mode: 'test', to: adminEmail });
      toast.success(`Test email sent to ${adminEmail}`);
    } catch (err: any) {
      toast.error(err?.message || 'Test failed');
    } finally {
      setBusy('');
    }
  };

  const doSend = async () => {
    setConfirming(false);
    setBusy('send');
    let offset = 0;
    let sent = 0;
    let failed = 0;
    try {
      for (let guard = 0; guard < 500; guard++) {
        const result = await adminApi<{ sent: number; failed: any[]; total: number; next_offset: number; done: boolean }>(
          'broadcast_email', { ...params(), mode: 'send', offset },
        );
        sent += result.sent;
        failed += result.failed.length;
        setProgress({ sent, failed, total: result.total });
        if (result.done) break;
        offset = result.next_offset;
      }
      toast.success(`Sent ${sent} email${sent === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}`);
    } catch (err: any) {
      toast.error(`Stopped after ${sent} sent: ${err?.message || 'error'}`);
    } finally {
      setBusy('');
    }
  };

  return (
    <Card title={<span className="inline-flex items-center gap-2"><Send className="w-4 h-4" /> Email users</span>}>
      <div className="space-y-3">
        <label className="block text-xs text-muted-foreground">Send to
          <div className="mt-1"><CompanySelect value={companyId} onChange={setCompanyId} companies={companies} allLabel="All active owners" /></div>
        </label>
        <input className={inputClass} placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        <textarea className={`${inputClass} h-40 py-2`} placeholder={'Hi {{first_name}},\n\nWrite your message. Leave a blank line between paragraphs.'} value={message} onChange={(e) => setMessage(e.target.value)} />
        <p className="text-xs text-muted-foreground">You can use {'{{first_name}}'}, {'{{name}}'} and {'{{company}}'}. They are filled in for each person.</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <input className={inputClass} placeholder="Button link (default: the app)" value={buttonUrl} onChange={(e) => setButtonUrl(e.target.value)} />
          <input className={inputClass} placeholder="Button text (default: Open GSTInvoice Pro)" value={buttonLabel} onChange={(e) => setButtonLabel(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {preview && <span className="text-xs text-muted-foreground mr-auto">{num(preview.total)} recipient{preview.total === 1 ? '' : 's'}</span>}
          {progress && <span className="text-xs text-muted-foreground mr-auto">Sent {progress.sent} of {progress.total}{progress.failed ? ` · ${progress.failed} failed` : ''}</span>}
          <Button onClick={doPreview} busy={busy === 'preview'} disabled={!ready || Boolean(busy)}>Count recipients</Button>
          <Button onClick={doTest} busy={busy === 'test'} disabled={!ready || Boolean(busy)}>Send test to me</Button>
          <Button variant="primary" busy={busy === 'send'} disabled={!ready || Boolean(busy)} onClick={async () => { if (!preview) await doPreview(); setConfirming(true); }}>Send</Button>
        </div>
      </div>
      {confirming && (
        <ConfirmDialog
          title="Send this email?"
          message={`It goes to ${preview ? num(preview.total) : 'all matching'} recipient${preview?.total === 1 ? '' : 's'} now and cannot be recalled. Send yourself a test first if you haven't.`}
          confirmLabel="Send now"
          danger={false}
          onConfirm={doSend}
          onClose={() => setConfirming(false)}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function AppreciationEmail() {
  const [busy, setBusy] = useState('');
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');

  const call = async (mode: 'preview' | 'test' | 'send') => {
    setBusy(mode);
    setError('');
    try {
      const result = await adminApi<{ result: any }>('appreciation', { mode, limit: 25 });
      if (mode === 'preview') setInfo(result.result);
      if (mode === 'test') toast.success('Test appreciation email sent to you');
      if (mode === 'send') {
        toast.success(`Sent ${result.result.sent}, ${result.result.remaining} remaining`);
        const fresh = await adminApi<{ result: any }>('appreciation', { mode: 'preview' });
        setInfo(fresh.result);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed');
    } finally {
      setBusy('');
    }
  };

  return (
    <Card title="Appreciation email (one-off, to owners who joined before the welcome email)">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">Each owner gets it at most once, personalised with their invoice count. Sends in batches of 25.</p>
        {info && (
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="border border-border rounded-lg py-2"><div className="text-lg font-semibold">{num(info.pending)}</div><div className="text-xs text-muted-foreground">Still to send</div></div>
            <div className="border border-border rounded-lg py-2"><div className="text-lg font-semibold">{num(info.alreadySent)}</div><div className="text-xs text-muted-foreground">Already sent</div></div>
            <div className="border border-border rounded-lg py-2"><div className="text-lg font-semibold">{num(info.newAccounts)}</div><div className="text-xs text-muted-foreground">Got welcome email instead</div></div>
          </div>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => call('preview')} busy={busy === 'preview'} disabled={Boolean(busy)}>Check status</Button>
          <Button onClick={() => call('test')} busy={busy === 'test'} disabled={Boolean(busy)}>Send test to me</Button>
          <Button variant="primary" onClick={() => call('send')} busy={busy === 'send'} disabled={Boolean(busy) || !info || info.pending === 0}>Send next 25</Button>
        </div>
      </div>
    </Card>
  );
}

export function AdminCommunication() {
  const companies = useCompanies();
  return (
    <>
      <PageHeader eyebrow="Assist" title="Communication" subtitle="Talk to your users inside the app and by email" />
      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <Announcements companies={companies} />
        <div className="space-y-4">
          <BroadcastEmail companies={companies} />
          <AppreciationEmail />
        </div>
      </div>
    </>
  );
}
