// @ts-nocheck — this is a Deno Edge Function; the `Deno` global resolves at
// deploy time, not in VSCode's Node-flavoured TS checker.
//
// Welcome email for new owners, delivered through AWS SES.
//
// The app calls this with the signed-in user's own session — right after
// signup when signup returns one, and otherwise on the first sign-in (both go
// through it; it is safe to call on every sign-in). The function:
//   1. resolves the caller from their access token (never from the body), so
//      it can only ever mail the caller's own address;
//   2. skips accounts created before WELCOME_EMAIL_SINCE, so people who were
//      already using the platform never get a "welcome";
//   3. claims the send by stamping auth app_metadata.welcome_email_sent_at
//      BEFORE sending (two quick sign-ins can't both mail), and un-stamps it if
//      SES fails so the next sign-in retries.
// app_metadata is server-only and tiny, so it can't bloat the JWT the way
// user metadata did (see supabase_jwt_size_guard.sql).
//
// Deploy:
//   npx supabase functions deploy send-welcome-email --no-verify-jwt
//
// Secrets (already set for the other mail functions):
//   AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION,
//   PASSWORD_RESET_FROM_EMAIL (noreply@kapsca.in) or INVOICE_FROM_EMAIL
// Optional:
//   WELCOME_FROM_EMAIL / WELCOME_FROM_NAME — override sender
//   SUPPORT_REPLY_TO      — where "just reply" lands; without it the email
//                            doesn't invite a reply
//   WELCOME_EMAIL_SINCE   — ISO date; accounts created earlier are skipped
//   EMAIL_ADMIN_TOKEN     — enables the admin test send below (x-admin-token)
//
// Responses (HTTP 200): { success, sent?, skipped?, reason?, error? }

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const JSON_HEADERS = { ...CORS_HEADERS, 'Content-Type': 'application/json' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

const APP_URL = 'https://invoice.kapsca.in';
// Launch of the welcome email. Owners who signed up before this were already
// on the platform; they get the one-off appreciation email instead.
const DEFAULT_SINCE = '2026-12-09T00:00:00Z';

// ---------------------------------------------------------------------------
// AWS SigV4 for SES v2 SendEmail (same as the other mail functions; Edge
// Functions deploy as single files).
// ---------------------------------------------------------------------------

const enc = new TextEncoder();
async function sha256Hex(input) {
  const hash = await crypto.subtle.digest('SHA-256', typeof input === 'string' ? enc.encode(input) : input);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function hmacSha256(key, data) {
  const k = await crypto.subtle.importKey('raw', key instanceof Uint8Array ? key : new Uint8Array(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}
async function sesSend({ region, accessKeyId, secretAccessKey, body }) {
  const host = `email.${region}.amazonaws.com`;
  const path = '/v2/email/outbound-emails';
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const signedHeaders = 'content-type;host;x-amz-date';
  const canonical = ['POST', path, '', `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`, signedHeaders, await sha256Hex(body)].join('\n');
  const scope = `${dateStamp}/${region}/ses/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonical)].join('\n');
  let key = await hmacSha256(enc.encode('AWS4' + secretAccessKey), dateStamp);
  key = await hmacSha256(key, region);
  key = await hmacSha256(key, 'ses');
  key = await hmacSha256(key, 'aws4_request');
  const signature = [...new Uint8Array(await hmacSha256(key, toSign))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const response = await fetch(`https://${host}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Amz-Date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body,
  });
  if (response.ok) return { ok: true };
  let result = null;
  try { result = await response.json(); } catch { result = null; }
  return { ok: false, error: `${result?.__type || result?.code || `HTTP ${response.status}`} ${result?.message || result?.Message || ''}`.trim() };
}

// ---------------------------------------------------------------------------
// Delivery — Resend when RESEND_API_KEY is set (or EMAIL_PROVIDER=resend),
// otherwise AWS SES. Switching providers is a secrets change, not a deploy.
// The FROM domain must be verified with whichever provider sends.
// ---------------------------------------------------------------------------

function emailProvider() {
  const forced = (Deno.env.get('EMAIL_PROVIDER') || '').trim().toLowerCase();
  if (forced === 'resend' || forced === 'ses') return forced;
  return Deno.env.get('RESEND_API_KEY') ? 'resend' : 'ses';
}

function emailConfigured() {
  return emailProvider() === 'resend'
    ? Boolean(Deno.env.get('RESEND_API_KEY'))
    : Boolean(Deno.env.get('AWS_ACCESS_KEY_ID') && Deno.env.get('AWS_SECRET_ACCESS_KEY'));
}

/** { from: 'Name <a@b>', to: string | string[], subject, html, text?, replyTo? } → { ok, id?, error? } */
async function deliverEmail({ from, to, subject, html, text, replyTo }) {
  const toList = Array.isArray(to) ? to : [to];
  if (emailProvider() === 'resend') {
    const key = Deno.env.get('RESEND_API_KEY');
    if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' };
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: toList,
        subject,
        html,
        ...(text ? { text } : {}),
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
    });
    let result = null;
    try { result = await response.json(); } catch { result = null; }
    if (response.ok) return { ok: true, id: result?.id };
    return { ok: false, status: response.status, error: `${result?.name || 'ResendError'}: ${result?.message || `HTTP ${response.status}`}` };
  }

  const accessKeyId = Deno.env.get('AWS_ACCESS_KEY_ID');
  const secretAccessKey = Deno.env.get('AWS_SECRET_ACCESS_KEY');
  const region = Deno.env.get('AWS_REGION') || 'ap-south-1';
  if (!accessKeyId || !secretAccessKey) return { ok: false, error: 'AWS SES credentials are not set' };
  const body = JSON.stringify({
    FromEmailAddress: from,
    Destination: { ToAddresses: toList },
    ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}),
    Content: { Simple: {
      Subject: { Data: subject, Charset: 'UTF-8' },
      Body: { Html: { Data: html, Charset: 'UTF-8' }, ...(text ? { Text: { Data: text, Charset: 'UTF-8' } } : {}) },
    } },
  });
  return sesSend({ region, accessKeyId, secretAccessKey, body });
}

// ---------------------------------------------------------------------------
// Email content — kept short and warm on purpose.
// ---------------------------------------------------------------------------

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Names are often stored in CAPS ("SHREE"); greet in title case ("Shree").
const firstNameOf = (fullName) => (String(fullName || '').trim().split(/\s+/)[0] || '').toLowerCase().replace(/^./, (c) => c.toUpperCase());

/**
 * Hidden inbox-preview line. Gmail and others show the first text in the email
 * next to the subject; without this it reads "GSTInvoice Pro Hi Jay…". The
 * trailing zero-width padding stops the body text from bleeding into it.
 */
const preheader = (text) =>
  `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f4f3fb;opacity:0;">${esc(text)}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>`;

function renderHtml({ firstName, companyName, canReply }) {
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Arial,sans-serif";
  const p = 'margin:0 0 16px;font-size:15.5px;line-height:1.7;color:#334155;';
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Welcome to GSTInvoice Pro</title></head>
<body style="margin:0;padding:0;background:#f4f3fb;">
${preheader(`Your workspace for ${companyName} is all set ✨`)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f3fb;padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:16px;border:1px solid #e6e3f5;font-family:${font};">
      <tr><td style="padding:28px 32px 4px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td><img src="${APP_URL}/icons/icon-192.png" width="36" height="36" alt="" style="display:block;border-radius:9px;"></td>
          <td style="padding-left:10px;font-size:17px;font-weight:700;color:#1f1b47;">GSTInvoice&nbsp;<span style="color:#7c3aed;">Pro</span></td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:22px 32px 6px;">
        <p style="${p}">Hi ${esc(firstName || 'there')},</p>
        <p style="${p}">Welcome to GSTInvoice Pro &mdash; we&rsquo;re really glad you&rsquo;re here! 🎉</p>
        <p style="${p}">Your workspace for <strong style="color:#1f1b47;">${esc(companyName)}</strong> is all set, and your first invoice is just a minute away.</p>
      </td></tr>
      <tr><td style="padding:4px 32px 22px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="background:#7c3aed;border-radius:999px;">
            <a href="${APP_URL}/app/invoices/new" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">Create my first invoice</a>
          </td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:0 32px 6px;">
        <p style="${p}">${canReply ? 'If you ever need a hand, just reply to this email &mdash; a real person will help you.' : 'If you ever need a hand, we&rsquo;re always here to help.'}</p>
        <p style="${p}">Here&rsquo;s to smooth billing and happy customers!</p>
        <p style="margin:0 0 28px;font-size:15.5px;line-height:1.7;color:#334155;">Team GSTInvoice Pro 💜</p>
      </td></tr>
    </table>
    <p style="max-width:520px;margin:16px auto 0;font-size:11.5px;line-height:1.6;color:#a3a3b5;font-family:${font};">You&rsquo;re receiving this because you just created a GSTInvoice Pro account.</p>
  </td></tr>
</table>
</body></html>`;
}

function renderText({ firstName, companyName, canReply }) {
  return [
    `Hi ${firstName || 'there'},`,
    '',
    "Welcome to GSTInvoice Pro — we're really glad you're here!",
    '',
    `Your workspace for ${companyName} is all set, and your first invoice is just a minute away:`,
    `${APP_URL}/app/invoices/new`,
    '',
    canReply ? 'If you ever need a hand, just reply to this email — a real person will help you.' : "If you ever need a hand, we're always here to help.",
    '',
    "Here's to smooth billing and happy customers!",
    '',
    'Team GSTInvoice Pro',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SERVICE_ROLE_KEY');
  const senderEmail = Deno.env.get('WELCOME_FROM_EMAIL') || Deno.env.get('PASSWORD_RESET_FROM_EMAIL') || Deno.env.get('INVOICE_FROM_EMAIL');
  const senderName = Deno.env.get('WELCOME_FROM_NAME') || 'GSTInvoice Pro';
  const replyTo = (Deno.env.get('SUPPORT_REPLY_TO') || '').trim();
  const since = Date.parse(Deno.env.get('WELCOME_EMAIL_SINCE') || DEFAULT_SINCE);

  if (!supabaseUrl || !serviceKey || !emailConfigured() || !senderEmail) {
    console.error('send-welcome-email: missing configuration');
    return json({ success: false, error: 'Welcome email is not configured on the server.' });
  }

  // ---- Admin preview: { testTo, firstName?, companyName? } -----------------
  // Lets the team see the real email without creating an account. Requires
  // the EMAIL_ADMIN_TOKEN secret; stamps nothing.
  const adminToken = Deno.env.get('EMAIL_ADMIN_TOKEN') || '';
  const givenAdmin = req.headers.get('x-admin-token') || '';
  if (givenAdmin) {
    let diff = adminToken.length < 24 || givenAdmin.length !== adminToken.length ? 1 : 0;
    for (let i = 0; i < Math.min(adminToken.length, givenAdmin.length); i++) diff |= adminToken.charCodeAt(i) ^ givenAdmin.charCodeAt(i);
    if (diff !== 0) return json({ success: false, error: 'Forbidden' }, 403);
    let payload = {};
    try { payload = await req.json(); } catch { payload = {}; }
    const testTo = String(payload.testTo || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testTo)) return json({ success: false, error: 'Give a valid "testTo"' }, 400);
    const view = { firstName: firstNameOf(payload.firstName || 'Friend'), companyName: payload.companyName || 'Your Company', canReply: Boolean(replyTo) };
    const result = await deliverEmail({
      from: `${senderName} <${senderEmail}>`,
      to: testTo,
      replyTo: replyTo || undefined,
      subject: `Welcome aboard, ${view.firstName} 🎉`,
      html: renderHtml(view),
      text: renderText(view),
    });
    return json({ success: result.ok, test: true, error: result.error });
  }

  // ---- Who is calling? Only their own token decides. -----------------------
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ success: false, error: 'Not signed in' }, 401);
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: serviceKey, Authorization: `Bearer ${token}` } });
  if (!userRes.ok) return json({ success: false, error: 'Not signed in' }, 401);
  const authUser = await userRes.json();

  if (authUser?.app_metadata?.welcome_email_sent_at) return json({ success: true, skipped: true, reason: 'already-sent' });
  if (!(Date.parse(authUser?.created_at) >= since)) return json({ success: true, skipped: true, reason: 'existing-account' });

  const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };

  // ---- Owner profile + company name ------------------------------------------
  const profileRes = await fetch(
    `${supabaseUrl}/rest/v1/app_users?auth_user_id=eq.${encodeURIComponent(authUser.id)}&role=eq.owner&select=email,full_name,companies(company_name)&limit=1`,
    { headers: admin },
  );
  const profile = profileRes.ok ? (await profileRes.json())[0] : null;
  if (!profile) {
    // The signup trigger may not have created the row yet — don't stamp, so
    // the next sign-in tries again.
    return json({ success: false, retry: true, error: 'Profile not ready yet' });
  }
  const company = Array.isArray(profile.companies) ? profile.companies[0] : profile.companies;
  const meta = authUser.user_metadata || {};
  const to = authUser.email || profile.email;
  const view = {
    firstName: firstNameOf(profile.full_name || meta.full_name),
    companyName: company?.company_name || meta.company_name || 'your business',
    canReply: Boolean(replyTo),
  };

  // ---- Claim, send, release on failure -----------------------------------------
  const stamp = (value) => fetch(`${supabaseUrl}/auth/v1/admin/users/${authUser.id}`, {
    method: 'PUT',
    headers: admin,
    body: JSON.stringify({ app_metadata: { welcome_email_sent_at: value } }),
  });
  const claimed = await stamp(new Date().toISOString());
  if (!claimed.ok) {
    console.error('send-welcome-email: could not stamp app_metadata', claimed.status, await claimed.text());
    return json({ success: false, error: 'Could not record the welcome email' });
  }

  const sent = await deliverEmail({
    from: `${senderName} <${senderEmail}>`,
    to,
    replyTo: replyTo || undefined,
    subject: `Welcome aboard, ${view.firstName || 'friend'} 🎉`,
    html: renderHtml(view),
    text: renderText(view),
  });
  if (!sent.ok) {
    console.error('send-welcome-email: delivery failed', sent.error);
    await stamp(null);
    return json({ success: false, error: 'Could not send the welcome email' });
  }
  return json({ success: true, sent: true });
});
