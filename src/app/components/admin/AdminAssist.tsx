import { useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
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
          placeholder={'Hi {{first_name}}, we saw the error you hit while saving an invoice. It is fixed now. Please try again.'}
          autoFocus
          maxLength={500}
        />
        <p className="text-xs text-muted-foreground">{'{{first_name}}'} and {'{{company}}'} are filled in for the email.</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={banner} onChange={(e) => setBanner(e.target.checked)} />
          Show it inside their app for
          <select className="kaps-compact-select h-8 pl-2 border border-input rounded-md bg-input-background text-xs" value={days} onChange={(e) => setDays(Number(e.target.value))} disabled={!banner}>
            {[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} day{d === 1 ? '' : 's'}</option>)}
          </select>
        </label>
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
