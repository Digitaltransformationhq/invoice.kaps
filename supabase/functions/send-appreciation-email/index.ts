// @ts-nocheck — this is a Deno Edge Function; the `Deno` global resolves at
// deploy time, not in VSCode's Node-flavoured TS checker.
//
// One-off appreciation email to existing owners ("You've come a long way"),
// personalised with how many invoices their company has created.
//
// ADMIN ONLY. Every request must carry the header
//   x-admin-token: <EMAIL_ADMIN_TOKEN secret>
// and the function refuses to run at all if that secret isn't set.
//
// Modes (POST JSON body):
//   { "mode": "preview" }
//       Sends nothing. Returns how many owners are eligible / already mailed,
//       and a few sample rows (first name, company, invoice count).
//   { "mode": "test", "to": "you@example.com", "sampleEmail"?: "owner@x.com" }
//       Sends ONE email to `to`, rendered for `sampleEmail` (or the first
//       eligible owner). Marks nobody.
//   { "mode": "send", "limit"?: 25 }
//       Mails up to `limit` (max 50) owners who haven't had it yet, stamping
//       auth app_metadata.appreciation_email_sent_at on each, and returns
//       { sent, failed, remaining }. Call again until remaining is 0. Each
//       owner is mailed at most once, ever.
//
// Deploy:
//   npx supabase functions deploy send-appreciation-email --no-verify-jwt
// Secrets: EMAIL_ADMIN_TOKEN (new) + the SES secrets the other mail
// functions use; optional SUPPORT_REPLY_TO, APPRECIATION_FROM_EMAIL/NAME.

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
const APP_URL = 'https://invoice.kapsca.in';
const MAX_BATCH = 50;
// Owners who joined from this point on get the welcome email instead (keep in
// sync with send-welcome-email's DEFAULT_SINCE / WELCOME_EMAIL_SINCE).
const DEFAULT_SINCE = '2026-12-09T00:00:00Z';
const SES_GAP_MS = 120; // well under SES's per-second sending rate

// ---------------------------------------------------------------------------
// AWS SigV4 for SES v2 SendEmail (single-file deploy, same as the others).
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
// Content — Option 2 "You've come a long way".
// ---------------------------------------------------------------------------

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Names are often stored in CAPS ("SHREE"); greet in title case ("Shree").
const firstNameOf = (fullName) => (String(fullName || '').trim().split(/\s+/)[0] || '').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const fmtCount = (n) => Number(n).toLocaleString('en-IN');

function subjectFor(v) {
  return v.invoiceCount > 0
    ? `You've come a long way, ${v.firstName || 'friend'} 🌱`
    : `We're so glad you're here, ${v.firstName || 'friend'} 🌱`;
}

/** The personal middle paragraph, plain text (HTML adds bold to the numbers). */
function story(v, html) {
  const b = (s) => (html ? `<strong style="color:#1f1b47;">${esc(s)}</strong>` : s);
  if (v.invoiceCount > 1) {
    return `We noticed something lovely: ${b(v.companyName)} has created ${b(`${fmtCount(v.invoiceCount)} invoices`)} with us so far. That's real work, real customers and real growth, and we're proud to be alongside you.`;
  }
  if (v.invoiceCount === 1) {
    return `We noticed something lovely: ${b(v.companyName)} has created its ${b('very first invoice')} with us. Every big story starts with one, and we're proud to be alongside you.`;
  }
  return `Thank you for choosing GSTInvoice Pro for ${b(v.companyName)}. Your first invoice is just a minute away, and we'll be cheering you on.`;
}

/**
 * Hidden inbox-preview line. Gmail and others show the first text in the email
 * next to the subject; without this it reads "GSTInvoice Pro Hi Jay…". The
 * trailing zero-width padding stops the body text from bleeding into it.
 */
const preheader = (text) =>
  `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f4f3fb;opacity:0;">${esc(text)}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>`;

function previewFor(v) {
  if (v.invoiceCount > 1) return `${fmtCount(v.invoiceCount)} invoices and counting — thank you for growing with us! 💜`;
  if (v.invoiceCount === 1) return 'Your very first invoice — and many more to come! 💜';
  return 'Your first invoice is just a minute away — we’re cheering you on! 💜';
}

function renderHtml(v) {
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Arial,sans-serif";
  const p = 'margin:0 0 16px;font-size:15.5px;line-height:1.7;color:#334155;';
  const cta = v.invoiceCount > 0
    ? { href: `${APP_URL}/app/dashboard`, label: 'Open GSTInvoice Pro' }
    : { href: `${APP_URL}/app/invoices/new`, label: 'Create my first invoice' };
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subjectFor(v))}</title></head>
<body style="margin:0;padding:0;background:#f4f3fb;">
${preheader(previewFor(v))}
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
        <p style="${p}">Hi ${esc(v.firstName || 'there')},</p>
        <p style="${p}">${story(v, true)}</p>
        ${v.invoiceCount > 0 ? `<p style="${p}">Here&rsquo;s to many more milestones together.</p>` : ''}
      </td></tr>
      <tr><td style="padding:4px 32px 22px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="background:#7c3aed;border-radius:999px;">
            <a href="${cta.href}" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">${cta.label}</a>
          </td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:0 32px 6px;">
        ${v.canReply ? `<p style="${p}">If there&rsquo;s ever anything we can do better, just hit reply &mdash; we read every message.</p>` : ''}
        <p style="margin:0 0 28px;font-size:15.5px;line-height:1.7;color:#334155;">Cheering for you,<br>Team GSTInvoice Pro 💜</p>
      </td></tr>
    </table>
    <p style="max-width:520px;margin:16px auto 0;font-size:11.5px;line-height:1.6;color:#a3a3b5;font-family:${font};">You&rsquo;re receiving this one-time note because you have a GSTInvoice Pro account.</p>
  </td></tr>
</table>
</body></html>`;
}

function renderText(v) {
  return [
    `Hi ${v.firstName || 'there'},`,
    '',
    story(v, false),
    ...(v.invoiceCount > 0 ? ['', 'Here’s to many more milestones together.'] : []),
    '',
    v.invoiceCount > 0 ? `${APP_URL}/app/dashboard` : `${APP_URL}/app/invoices/new`,
    ...(v.canReply ? ['', 'If there’s ever anything we can do better, just hit reply — we read every message.'] : []),
    '',
    'Cheering for you,',
    'Team GSTInvoice Pro',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

async function listOwners(supabaseUrl, admin) {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/app_users?role=eq.owner&is_active=eq.true&auth_user_id=not.is.null` +
      `&select=auth_user_id,email,full_name,company_id,companies(company_name,is_active)&order=created_at.asc`,
    { headers: admin },
  );
  if (!res.ok) throw new Error(`app_users: ${res.status} ${await res.text()}`);
  return (await res.json()).filter((row) => {
    const company = Array.isArray(row.companies) ? row.companies[0] : row.companies;
    return company && company.is_active !== false;
  });
}

/** Invoices the company actually issued — drafts and cancelled ones don't count. */
async function invoiceCount(supabaseUrl, admin, companyId) {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/invoices?company_id=eq.${companyId}&status=not.in.(draft,cancelled)&select=id`,
    { method: 'HEAD', headers: { ...admin, Prefer: 'count=exact', Range: '0-0' } },
  );
  const range = res.headers.get('content-range') || '';
  return Number(range.split('/')[1]) || 0;
}

async function authUser(supabaseUrl, admin, id) {
  const res = await fetch(`${supabaseUrl}/auth/v1/admin/users/${id}`, { headers: admin });
  return res.ok ? res.json() : null;
}

async function viewFor(supabaseUrl, admin, owner, canReply) {
  const company = Array.isArray(owner.companies) ? owner.companies[0] : owner.companies;
  return {
    firstName: firstNameOf(owner.full_name),
    companyName: company?.company_name || 'your business',
    invoiceCount: await invoiceCount(supabaseUrl, admin, owner.company_id),
    canReply,
  };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const adminToken = Deno.env.get('EMAIL_ADMIN_TOKEN') || '';
  const given = req.headers.get('x-admin-token') || '';
  if (adminToken.length < 24 || given.length !== adminToken.length) return json({ success: false, error: 'Forbidden' }, 403);
  let diff = 0;
  for (let i = 0; i < adminToken.length; i++) diff |= adminToken.charCodeAt(i) ^ given.charCodeAt(i);
  if (diff !== 0) return json({ success: false, error: 'Forbidden' }, 403);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SERVICE_ROLE_KEY');
  const senderEmail = Deno.env.get('APPRECIATION_FROM_EMAIL') || Deno.env.get('PASSWORD_RESET_FROM_EMAIL') || Deno.env.get('INVOICE_FROM_EMAIL');
  const senderName = Deno.env.get('APPRECIATION_FROM_NAME') || 'GSTInvoice Pro';
  const replyTo = (Deno.env.get('SUPPORT_REPLY_TO') || '').trim();
  if (!supabaseUrl || !serviceKey || !emailConfigured() || !senderEmail) {
    return json({ success: false, error: 'Not configured' });
  }
  const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const since = Date.parse(Deno.env.get('WELCOME_EMAIL_SINCE') || DEFAULT_SINCE);
  /** Already mailed, or new enough to have had the welcome email instead. */
  const skip = (user) => !user || Boolean(user.app_metadata?.appreciation_email_sent_at) || Date.parse(user.created_at) >= since;

  let payload = {};
  try { payload = await req.json(); } catch { payload = {}; }
  const mode = payload.mode;

  const send = (to, view) => deliverEmail({
    from: `${senderName} <${senderEmail}>`,
    to,
    replyTo: replyTo || undefined,
    subject: subjectFor(view),
    html: renderHtml(view),
    text: renderText(view),
  });

  // { mode: 'resend-domain', domain?, create?, region?, verify? }
  // Admin helper for setting up Resend with the key already stored in
  // Supabase: lists the account's domains, optionally adds ours, returns the
  // DNS records to publish, and can ask Resend to re-check them.
  if (mode === 'resend-domain') {
    const key = Deno.env.get('RESEND_API_KEY');
    if (!key) return json({ success: false, error: 'RESEND_API_KEY is not set' });
    const h = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    const domainName = String(payload.domain || 'kapsca.in').toLowerCase();
    const listRes = await fetch('https://api.resend.com/domains', { headers: h });
    const listed = await listRes.json().catch(() => null);
    if (!listRes.ok) return json({ success: false, step: 'list', status: listRes.status, error: listed });
    let domain = (listed?.data || []).find((d) => d.name === domainName) || null;
    if (!domain && payload.create) {
      const createRes = await fetch('https://api.resend.com/domains', {
        method: 'POST', headers: h, body: JSON.stringify({ name: domainName, region: payload.region || 'ap-northeast-1' }),
      });
      const created = await createRes.json().catch(() => null);
      if (!createRes.ok) return json({ success: false, step: 'create', status: createRes.status, error: created });
      domain = created;
    }
    if (domain && payload.verify) {
      await fetch(`https://api.resend.com/domains/${domain.id}/verify`, { method: 'POST', headers: h });
    }
    if (domain) {
      const getRes = await fetch(`https://api.resend.com/domains/${domain.id}`, { headers: h });
      if (getRes.ok) domain = await getRes.json();
    }
    return json({
      success: true,
      domains: (listed?.data || []).map((d) => ({ name: d.name, status: d.status, region: d.region })),
      domain: domain && { name: domain.name, status: domain.status, region: domain.region, records: domain.records },
    });
  }

  try {
    const owners = await listOwners(supabaseUrl, admin);

    if (mode === 'preview') {
      let alreadySent = 0;
      let newAccounts = 0;
      const pending = [];
      for (const owner of owners) {
        const user = await authUser(supabaseUrl, admin, owner.auth_user_id);
        if (user?.app_metadata?.appreciation_email_sent_at) alreadySent += 1;
        else if (skip(user)) newAccounts += 1;
        else pending.push(owner);
      }
      const samples = [];
      for (const owner of pending.slice(0, 5)) {
        const v = await viewFor(supabaseUrl, admin, owner, Boolean(replyTo));
        samples.push({ firstName: v.firstName, company: v.companyName, invoices: v.invoiceCount, subject: subjectFor(v) });
      }
      return json({ success: true, owners: owners.length, alreadySent, newAccounts, pending: pending.length, replyTo: replyTo || null, samples });
    }

    if (mode === 'test') {
      const to = String(payload.to || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json({ success: false, error: 'Give a valid "to" address' }, 400);
      const wanted = String(payload.sampleEmail || '').trim().toLowerCase();
      const owner = (wanted && owners.find((o) => String(o.email).toLowerCase() === wanted)) || owners[0];
      if (!owner) return json({ success: false, error: 'No owners found' });
      const view = await viewFor(supabaseUrl, admin, owner, Boolean(replyTo));
      const result = await send(to, view);
      const matched = Boolean(wanted) && String(owner.email).toLowerCase() === wanted;
      return json({ success: result.ok, matched, renderedFor: { email: owner.email, firstName: view.firstName, company: view.companyName, invoices: view.invoiceCount }, error: result.error });
    }

    if (mode === 'send') {
      const limit = Math.max(1, Math.min(MAX_BATCH, Number(payload.limit) || 25));
      let sent = 0;
      const failed = [];
      let remaining = 0;
      for (const owner of owners) {
        const user = await authUser(supabaseUrl, admin, owner.auth_user_id);
        if (skip(user)) continue;
        if (sent + failed.length >= limit) { remaining += 1; continue; }

        // Claim first so a retried batch can never mail anyone twice.
        const claim = await fetch(`${supabaseUrl}/auth/v1/admin/users/${user.id}`, {
          method: 'PUT', headers: admin,
          body: JSON.stringify({ app_metadata: { appreciation_email_sent_at: new Date().toISOString() } }),
        });
        if (!claim.ok) { failed.push({ email: owner.email, error: `claim ${claim.status}` }); continue; }

        const view = await viewFor(supabaseUrl, admin, owner, Boolean(replyTo));
        const result = await send(user.email || owner.email, view);
        if (result.ok) sent += 1;
        else {
          failed.push({ email: owner.email, error: result.error });
          await fetch(`${supabaseUrl}/auth/v1/admin/users/${user.id}`, {
            method: 'PUT', headers: admin, body: JSON.stringify({ app_metadata: { appreciation_email_sent_at: null } }),
          });
        }
        await new Promise((r) => setTimeout(r, SES_GAP_MS));
      }
      return json({ success: true, sent, failed, remaining });
    }

    return json({ success: false, error: 'mode must be "preview", "test" or "send"' }, 400);
  } catch (error) {
    console.error('send-appreciation-email:', error);
    return json({ success: false, error: String(error?.message || error) });
  }
});
