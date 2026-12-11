import { FormEvent, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi, adminSupabase } from '../../../lib/adminSupabase';
import { BrandMark } from '../brand/BrandLogo';
import { useAdminSession } from './AdminApp';
import { Button, ErrorBox, inputClass } from './adminUi';

export function AdminLogin() {
  const navigate = useNavigate();
  const location = useLocation() as { state?: { from?: string } };
  const { status, refresh } = useAdminSession();
  const [mode, setMode] = useState<'signin' | 'link'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [linkSent, setLinkSent] = useState(false);

  useEffect(() => {
    if (status === 'ready') navigate(location.state?.from || '/admin', { replace: true });
  }, [status, navigate, location.state]);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { error: authError } = await adminSupabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (authError) {
        setError(/invalid login/i.test(authError.message)
          ? 'Wrong email or password. First time here? Use "Set or reset password" below.'
          : authError.message);
        return;
      }
      const result = await refresh();
      if (!result.ok) {
        setError(result.error === 'Not an admin' ? 'This account does not have admin access.' : result.error || 'Sign-in failed');
      }
    } finally {
      setBusy(false);
    }
  };

  const requestLink = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await adminApi('request_admin_password_link', { email: email.trim(), origin: window.location.origin });
      setLinkSent(true);
      toast.success('If that address is an admin, a link is on its way.');
    } catch (err: any) {
      setError(err?.message || 'Could not send the link');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.16),transparent_60%)]">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-3 mb-6 justify-center">
          <BrandMark className="h-10 w-10" />
          <div>
            <div className="text-base font-semibold">GSTInvoice Pro</div>
            <div className="text-[11px] uppercase tracking-[0.16em] font-semibold text-accent/80 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> Platform admin
            </div>
          </div>
        </div>

        <div className="bg-card border border-violet-200 dark:border-violet-400/25 rounded-2xl p-6 shadow-[0_24px_64px_-24px_rgba(31,27,71,0.35)]">
          {mode === 'signin' ? (
            <form onSubmit={signIn} className="space-y-4">
              <h1 className="text-lg font-semibold">Sign in</h1>
              <label className="block">
                <span className="block text-xs text-muted-foreground mb-1">Email</span>
                <input className={inputClass} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
              </label>
              <label className="block">
                <span className="block text-xs text-muted-foreground mb-1">Password</span>
                <div className="relative">
                  <input
                    className={`${inputClass} pr-10`}
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground" aria-label="Show password">
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
              {error && <ErrorBox message={error} />}
              <Button type="submit" variant="primary" busy={busy} className="w-full">Sign in</Button>
              <button type="button" onClick={() => { setMode('link'); setError(''); setLinkSent(false); }} className="w-full text-xs text-accent hover:underline">
                Set or reset password
              </button>
            </form>
          ) : (
            <form onSubmit={requestLink} className="space-y-4">
              <h1 className="text-lg font-semibold">Set or reset password</h1>
              <p className="text-sm text-muted-foreground">
                Enter the admin email. We'll send a link to choose a new password. This works the first time too.
              </p>
              <label className="block">
                <span className="block text-xs text-muted-foreground mb-1">Admin email</span>
                <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
              </label>
              {error && <ErrorBox message={error} />}
              {linkSent && (
                <div className="text-sm border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-lg px-3 py-2">
                  Check your inbox for the link. It can be used once.
                </div>
              )}
              <Button type="submit" variant="primary" busy={busy} className="w-full">Email me a link</Button>
              <button type="button" onClick={() => { setMode('signin'); setError(''); }} className="w-full text-xs text-accent hover:underline">
                Back to sign in
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
