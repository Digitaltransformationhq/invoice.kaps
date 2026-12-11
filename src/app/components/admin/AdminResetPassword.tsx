import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Eye, EyeOff } from 'lucide-react';
import { adminSupabase } from '../../../lib/adminSupabase';
import { useAdminSession } from './AdminApp';
import { Button, ErrorBox, inputClass } from './adminUi';

const MIN_LENGTH = 10;

/**
 * Lands from the emailed admin link (?token_hash=…&type=recovery). Like the
 * owner reset page, the single-use token is held and only spent on submit, so
 * mail scanners that open links can't burn it.
 */
export function AdminResetPassword() {
  const navigate = useNavigate();
  const { refresh } = useAdminSession();
  const [tokenHash, setTokenHash] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dead, setDead] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token_hash');
    if (token) {
      setTokenHash(token);
      window.history.replaceState({}, '', window.location.pathname);
    } else {
      setDead(true);
    }
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (password.length < MIN_LENGTH) return setError(`Use at least ${MIN_LENGTH} characters.`);
    if (password !== confirm) return setError('The two passwords do not match.');

    setBusy(true);
    try {
      const { error: verifyError } = await adminSupabase.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash });
      if (verifyError) {
        setDead(true);
        setError(/expired/i.test(verifyError.message) ? 'This link has expired.' : 'This link is no longer valid. It may already have been used.');
        return;
      }
      const { error: updateError } = await adminSupabase.auth.updateUser({ password });
      if (updateError) {
        setError(updateError.message);
        return;
      }
      const result = await refresh();
      navigate(result.ok ? '/admin' : '/admin/login', { replace: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.16),transparent_60%)]">
      <div className="w-full max-w-sm bg-card border border-violet-200 dark:border-violet-400/25 rounded-2xl p-6 shadow-[0_24px_64px_-24px_rgba(31,27,71,0.35)]">
        {dead ? (
          <div className="space-y-4">
            <h1 className="text-lg font-semibold">Link not usable</h1>
            <ErrorBox message={error || 'This page needs the link from the admin password email.'} />
            <Link to="/admin/login" className="text-sm text-accent hover:underline">Request a new link</Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <h1 className="text-lg font-semibold">Choose admin password</h1>
            <label className="block">
              <span className="block text-xs text-muted-foreground mb-1">New password (min {MIN_LENGTH} characters)</span>
              <div className="relative">
                <input className={`${inputClass} pr-10`} type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
                <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground" aria-label="Show password">
                  {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>
            <label className="block">
              <span className="block text-xs text-muted-foreground mb-1">Repeat password</span>
              <input className={inputClass} type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </label>
            {error && <ErrorBox message={error} />}
            <Button type="submit" variant="primary" busy={busy} className="w-full">Save and sign in</Button>
          </form>
        )}
      </div>
    </div>
  );
}
