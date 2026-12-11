import { useEffect, useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import { AppSelect } from '../common/AppSelect';
import { Button, Modal, inputClass } from './adminUi';

/**
 * Reach one user straight away: an in-app message on their dashboard (shown
 * until it expires or they dismiss it) and/or an email.
 */
export function AssistDialog({
  companyId, companyName, defaultMessage = '', onClose,
}: {
  companyId: string;
  companyName?: string | null;
  defaultMessage?: string;
  onClose: () => void;
}) {
  const [message, setMessage] = useState(defaultMessage);
  const [subject, setSubject] = useState('About the issue you ran into');
  const [banner, setBanner] = useState(true);
  const [email, setEmail] = useState(true);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [recipient, setRecipient] = useState<{ name: string; email: string } | null>(null);

  // Look up who this goes to, and put their real name into the message instead
  // of the {{first_name}} placeholder.
  useEffect(() => {
    let cancelled = false;
    adminApi<{ owner: Record<string, any> | null; auth: Record<string, any> | null; company: Record<string, any> }>(
      'user_detail', { company_id: companyId },
    ).then((detail) => {
      if (cancelled) return;
      const fullName = String(detail.owner?.full_name || '').trim();
      const first = fullName.split(/\s+/)[0] || 'there';
      const company = detail.company?.company_name || companyName || 'your business';
      const fill = (text: string) => text
        .replace(/\{\{\s*first_name\s*\}\}/gi, first)
        .replace(/\{\{\s*name\s*\}\}/gi, fullName || first)
        .replace(/\{\{\s*company\s*\}\}/gi, company);
      setRecipient({ name: fullName, email: detail.auth?.email || detail.owner?.email || detail.company?.email || '' });
      setMessage(fill);
      setSubject(fill);
    }).catch(() => { /* the server still fills the placeholders in when sending */ });
    return () => { cancelled = true; };
  }, [companyId, companyName]);

  const send = async () => {
    setBusy(true);
    try {
      const result = await adminApi<{ banner: boolean; email: boolean; emailError?: string }>('assist_user', {
        company_id: companyId, message, subject, banner, email, days,
      });
      const parts = [result.banner && 'in-app message posted', result.email && 'email sent'].filter(Boolean);
      toast.success(`Done: ${parts.join(' and ')}`);
      if (result.emailError) toast.error(`Email failed: ${result.emailError}`);
      onClose();
    } catch (err: any) {
      toast.error(err?.message || 'Could not send');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={<span className="inline-flex items-center gap-2"><LifeBuoy className="w-4 h-4" /> Help {companyName || 'this user'}</span>} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <textarea
          className={`${inputClass} h-32 py-2`}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Write your message"
          autoFocus
          maxLength={500}
        />
        <p className="text-xs text-muted-foreground">
          {recipient
            ? <>To {recipient.name || 'the owner'}{recipient.email && <> · {recipient.email}</>}</>
            : 'Looking up the owner…'}
        </p>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={banner} onChange={(e) => setBanner(e.target.checked)} />
            Show it inside their app for
          </label>
          <div className="w-28">
            <AppSelect
              value={String(days)}
              onChange={(v) => setDays(Number(v))}
              options={[1, 3, 7, 14, 30].map((d) => ({ value: String(d), label: `${d} day${d === 1 ? '' : 's'}` }))}
              disabled={!banner}
              ariaLabel="How long to show it"
              className={inputClass}
            />
          </div>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} />
          Also email them
        </label>
        {email && <input className={inputClass} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Email subject" />}
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!message.trim() || (!banner && !email)} onClick={send}>Send</Button>
        </div>
      </div>
    </Modal>
  );
}
