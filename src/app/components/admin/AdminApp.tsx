import { ReactElement, createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { adminApi, adminSupabase } from '../../../lib/adminSupabase';
import { Spinner } from './adminUi';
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

type Status = 'loading' | 'signedOut' | 'ready';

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
  const { status } = useAdminSession();
  const location = useLocation();
  if (status === 'loading') return <Spinner label="Checking admin session…" />;
  if (status !== 'ready') return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  return children;
}

/** Everything under /admin. Loaded lazily, so normal users never download it. */
export default function AdminApp() {
  const [status, setStatus] = useState<Status>('loading');
  const [email, setEmail] = useState('');

  const refresh = useCallback(async () => {
    const { data } = await adminSupabase.auth.getSession();
    if (!data.session) {
      setStatus('signedOut');
      setEmail('');
      return { ok: false };
    }
    try {
      const result = await adminApi<{ email: string }>('whoami');
      setEmail(result.email);
      setStatus('ready');
      return { ok: true };
    } catch (error: any) {
      // Not on the admin list (or an expired session): drop the session.
      await adminSupabase.auth.signOut();
      setStatus('signedOut');
      setEmail('');
      return { ok: false, error: error?.message || 'Not an admin' };
    }
  }, []);

  const signOut = useCallback(async () => {
    await adminSupabase.auth.signOut();
    setStatus('signedOut');
    setEmail('');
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
    return () => {
      document.title = previous;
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
