import { ReactElement, createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { adminApi, adminSupabase } from '../../../lib/adminSupabase';
import { Button, Spinner } from './adminUi';
import './admin-hud.css';
import { AdminLogin } from './AdminLogin';
import { AdminResetPassword } from './AdminResetPassword';
import { AdminLayout } from './AdminLayout';
import { AdminOverview } from './AdminOverview';
import { AdminUsers } from './AdminUsers';
import { AdminUserDetail } from './AdminUserDetail';
import { AdminFeatures } from './AdminFeatures';
import { AdminCommunication } from './AdminCommunication';
import { AdminAuditLog } from './AdminAuditLog';
import { AdminErrors } from './AdminErrors';
import { AdminBulk } from './AdminBulk';
import { AdminHealth } from './AdminHealth';

type Status = 'loading' | 'signedOut' | 'ready' | 'stuck';

interface AdminSession {
  status: Status;
  email: string;
  /** Re-checks the current admin session with the server (after sign-in). */
  refresh: () => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
}

const AdminSessionContext = createContext<AdminSession | null>(null);

export function useAdminSession() {
  const value = useContext(AdminSessionContext);
  if (!value) throw new Error('useAdminSession must be used inside AdminApp');
  return value;
}

function RequireAdmin({ children }: { children: ReactElement }) {
  const { status, refresh, signOut } = useAdminSession();
  const location = useLocation();
  if (status === 'loading') return <Spinner label="Checking admin session…" />;
  if (status === 'stuck') {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-sm text-center">
          <h1 className="text-xl font-semibold">The admin panel couldn’t load</h1>
          <p className="text-sm text-muted-foreground mt-2">
            Checking your admin session took too long. This is usually a slow connection, or an old admin tab holding on to the login.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <Button variant="primary" onClick={() => { refresh(); }}>Try again</Button>
            <Button onClick={() => { signOut(); }}>Sign in again</Button>
          </div>
        </div>
      </div>
    );
  }
  if (status !== 'ready') return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  return children;
}

/** Everything under /admin. Loaded lazily, so normal users never download it. */
export default function AdminApp() {
  const [status, setStatus] = useState<Status>('loading');
  const [email, setEmail] = useState('');

  const refresh = useCallback(async () => {
    // Never spin forever: if the session check doesn't answer in 15 s, say so
    // and offer to retry or sign in again.
    const timeout = <T,>(promise: Promise<T>) => Promise.race([
      promise,
      new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), 15_000)),
    ]);
    let session;
    try {
      session = (await timeout(adminSupabase.auth.getSession())).data.session;
    } catch {
      setStatus('stuck');
      return { ok: false, error: 'The admin session check timed out' };
    }
    if (!session) {
      setStatus('signedOut');
      setEmail('');
      return { ok: false };
    }
    try {
      const result = await timeout(adminApi<{ email: string }>('whoami'));
      setEmail(result.email);
      setStatus('ready');
      return { ok: true };
    } catch (error: any) {
      if (error?.message === 'timeout') {
        setStatus('stuck');
        return { ok: false, error: 'The server did not answer in time' };
      }
      // Not on the admin list (or an expired session): drop the session.
      await adminSupabase.auth.signOut({ scope: 'local' });
      setStatus('signedOut');
      setEmail('');
      return { ok: false, error: error?.message || 'Not an admin' };
    }
  }, []);

  const signOut = useCallback(async () => {
    // Leave the panel straight away; telling the server can finish behind it.
    setStatus('signedOut');
    setEmail('');
    await adminSupabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    const { data } = adminSupabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setStatus('signedOut');
        setEmail('');
      }
    });
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  useEffect(() => {
    const previous = document.title;
    document.title = 'Admin · GSTInvoice Pro';
    // The admin deck is always dark. Set on <html> so menus and dialogs that
    // render outside the admin tree (portals, toasts) are dark too.
    const root = document.documentElement;
    const hadDark = root.classList.contains('dark');
    root.classList.add('dark');
    root.style.colorScheme = 'dark';
    return () => {
      document.title = previous;
      if (!hadDark) root.classList.remove('dark');
      root.style.colorScheme = '';
    };
  }, []);

  return (
    <AdminSessionContext.Provider value={{ status, email, refresh, signOut }}>
      <Routes>
        <Route path="login" element={<AdminLogin />} />
        <Route path="reset-password" element={<AdminResetPassword />} />
        <Route element={<RequireAdmin><AdminLayout /></RequireAdmin>}>
          <Route index element={<AdminOverview />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="users/:companyId" element={<AdminUserDetail />} />
          <Route path="features" element={<AdminFeatures />} />
          <Route path="communication" element={<AdminCommunication />} />
          <Route path="audit-log" element={<AdminAuditLog />} />
          <Route path="errors" element={<AdminErrors />} />
          <Route path="bulk" element={<AdminBulk />} />
          <Route path="health" element={<AdminHealth />} />
        </Route>
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </AdminSessionContext.Provider>
  );
}
