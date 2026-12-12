import { createClient } from '@supabase/supabase-js';
import { clientUrl, resilientFetch, publicAnonKey } from './supabase';

/**
 * The admin panel's own Supabase client.
 *
 * It keeps its session under a different storage key from the app's client, so
 * signing in to /admin never replaces (or is replaced by) a business owner's
 * session in the same browser, and AuthContext never sees the admin login.
 */
export const adminSupabase = createClient(clientUrl, publicAnonKey, {
  global: { fetch: resilientFetch },
  auth: {
    storageKey: 'kaps-admin-auth',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    // No cross-tab lock. supabase-js otherwise serialises every session read
    // through navigator.locks; an admin tab left open (live polling every few
    // seconds) could hold that lock and leave a newly opened tab stuck on
    // "Checking admin session…" forever. There is a single admin, so tabs
    // racing a token refresh is harmless (refresh tokens tolerate reuse).
    lock: async (_name, _acquireTimeout, fn) => fn(),
  },
});

export class AdminApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/**
 * Calls one action of the admin-api Edge Function with the admin's session.
 * Throws AdminApiError with the server's message on failure.
 */
export async function adminApi<T = any>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await adminSupabase.functions.invoke('admin-api', {
    body: { action, ...params },
  });

  if (error) {
    let message = error.message || 'Request failed';
    const context: any = (error as any).context;
    if (context && typeof context.clone === 'function') {
      try {
        message = (await context.clone().json())?.error || message;
      } catch {
        /* non-JSON body */
      }
    }
    if (/not found|404/i.test(message)) {
      message = 'The admin-api function is not deployed yet. Run: npx supabase functions deploy admin-api --no-verify-jwt';
    }
    throw new AdminApiError(message);
  }

  if (!data?.success) {
    throw new AdminApiError(data?.error || 'Request failed', data?.status);
  }
  return data as T;
}
