// @ts-nocheck — this is a Deno Edge Function; the `Deno` global resolves at
// deploy time, not in VSCode's Node-flavoured TS checker.
//
// Permanently deletes the signed-in owner's account: their company (which
// cascades to every company-scoped table — customers, items, invoices,
// quotations, challans, notes, receipts, auditors, settings) and then their
// Supabase Auth user (which cascades to app_users and user_mpins).
// Google Play requires in-app account deletion for apps with sign-up.
//
// Deploy:
//   npx supabase functions deploy delete-account --no-verify-jwt
//
// The gateway JWT check is off (see config.toml) because the function checks
// the caller itself: it resolves the bearer token through /auth/v1/user, so only
// a live owner session can delete, and only its own account.
//
// Body: { confirm: "DELETE" }

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || serviceKey;
  if (!supabaseUrl || !serviceKey) {
    return json({ success: false, error: 'Account deletion is not configured on the server.' }, 500);
  }

  let payload;
  try {
    payload = await req.json();
  } catch {
    return json({ success: false, error: 'Invalid JSON body' }, 400);
  }
  if (payload?.confirm !== 'DELETE') {
    return json({ success: false, error: 'Type DELETE to confirm.' }, 400);
  }

  // ---- 1. Who is asking? Resolve the caller's own session token. ----
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token === anonKey) {
    return json({ success: false, error: 'Please sign in again, then retry.' }, 401);
  }

  let userId;
  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      return json({ success: false, error: 'Your session has expired. Sign in again, then retry.' }, 401);
    }
    userId = (await response.json())?.id;
  } catch (error) {
    console.error('auth/v1/user threw:', error);
    return json({ success: false, error: 'Could not verify your session. Try again.' }, 500);
  }
  if (!userId) return json({ success: false, error: 'Please sign in again, then retry.' }, 401);

  const adminHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  // ---- 2. Delete the company this user owns (cascades all business data). ----
  try {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/companies?owner_auth_user_id=eq.${encodeURIComponent(userId)}`,
      { method: 'DELETE', headers: { ...adminHeaders, Prefer: 'return=minimal' } },
    );
    if (!response.ok) {
      console.error('delete companies failed:', response.status, await response.text());
      return json({ success: false, error: 'Could not delete your company data. Nothing was removed from your login; try again or contact support.' }, 500);
    }
  } catch (error) {
    console.error('delete companies threw:', error);
    return json({ success: false, error: 'Could not delete your company data. Try again.' }, 500);
  }

  // ---- 3. Delete the login itself. ----
  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    if (!response.ok && response.status !== 404) {
      console.error('admin delete user failed:', response.status, await response.text());
      return json({ success: false, error: 'Your data was deleted, but removing your login failed. Contact support to finish.' }, 500);
    }
  } catch (error) {
    console.error('admin delete user threw:', error);
    return json({ success: false, error: 'Your data was deleted, but removing your login failed. Contact support to finish.' }, 500);
  }

  console.log('Account deleted:', userId);
  return json({ success: true });
});
