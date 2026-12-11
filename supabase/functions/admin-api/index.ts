// @ts-nocheck — this is a Deno Edge Function; the `Deno` global resolves at
// deploy time, not in VSCode's Node-flavoured TS checker.
//
// Platform admin API — everything the /admin panel does goes through here.
//
// Security model
//   • The browser never holds the service-role key. It sends its own Supabase
//     session (a separate "admin" session, see src/lib/adminSupabase.ts).
//   • Every action except `request_admin_password_link` resolves the caller via
//     /auth/v1/user and refuses unless that email is in public.platform_admins
//     and confirmed. Only then is the service role used.
//   • Every change is written to public.admin_audit_log with before/after data.
//
// Body: { action: string, ...params }   → always JSON { success, ... }
//
// Deploy:
//   npx supabase functions deploy admin-api --no-verify-jwt
// Prerequisite: run supabase/sql/supabase_admin_panel.sql once.
// Secrets used (already set for the other functions): RESEND_API_KEY,
// PASSWORD_RESET_FROM_EMAIL / INVOICE_FROM_EMAIL, EMAIL_ADMIN_TOKEN (to drive
// send-appreciation-email), optional SUPPORT_REPLY_TO, APP_ALLOWED_ORIGINS.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });

const PRODUCTION_ORIGIN = 'https://invoice.kapsca.in';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL');
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SERVICE_ROLE_KEY');
const SERVICE_HEADERS = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  'Content-Type': 'application/json',
};

class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Tables the panel may browse and edit.
//   scope  — column holding the company id (rows listed per company)
//   parent — column holding the parent row id (line items etc.)
//   pk     — primary key (default id)
//   hidden — never sent to the browser
// ---------------------------------------------------------------------------

const TABLES = {
  companies:              { scope: 'id', order: 'created_at.desc', search: ['company_name', 'gstin', 'email', 'phone'] },
  company_settings:       { scope: 'company_id', pk: 'company_id', order: 'company_id.asc' },
  app_users:              { scope: 'company_id', order: 'created_at.asc', hidden: ['password_hash'] },
  auditors:               { scope: 'company_id', order: 'created_at.asc', hidden: ['password_hash'], search: ['full_name', 'email'] },
  auditor_permissions:    { parent: 'auditor_id', order: 'permission_name.asc' },
  customers:              { scope: 'company_id', order: 'created_at.desc', search: ['name', 'gstin', 'email', 'phone', 'contact_name'] },
  items:                  { scope: 'company_id', order: 'created_at.desc', search: ['name', 'hsn'] },
  invoices:               { scope: 'company_id', order: 'invoice_date.desc,created_at.desc', search: ['invoice_number', 'customer_name'] },
  invoice_items:          { parent: 'invoice_id', order: 'sort_order.asc,created_at.asc' },
  quotations:             { scope: 'company_id', order: 'quotation_date.desc,created_at.desc', search: ['quotation_number', 'customer_name'] },
  delivery_challans:      { scope: 'company_id', order: 'challan_date.desc,created_at.desc', search: ['challan_number', 'consignee_name'] },
  delivery_challan_items: { parent: 'delivery_challan_id', order: 'sort_order.asc' },
  credit_notes:           { scope: 'company_id', order: 'note_date.desc,created_at.desc', search: ['note_number'] },
  credit_note_items:      { parent: 'credit_note_id', order: 'id.asc' },
  debit_notes:            { scope: 'company_id', order: 'note_date.desc,created_at.desc', search: ['note_number'] },
  debit_note_items:       { parent: 'debit_note_id', order: 'id.asc' },
  receipts:               { scope: 'company_id', order: 'receipt_date.desc,created_at.desc', search: ['receipt_number', 'reference_number'] },
  receipt_allocations:    { parent: 'receipt_id', order: 'id.asc' },
  payment_vouchers:       { scope: 'company_id', order: 'voucher_date.desc,created_at.desc', search: ['voucher_number', 'payee'] },
};

/** Columns the panel can never change (identity, ownership, secrets). */
const LOCKED_COLUMNS = new Set([
  'id', 'company_id', 'created_at', 'updated_at', 'owner_auth_user_id', 'auth_user_id', 'password_hash',
]);

function tableConfig(table) {
  const config = TABLES[table];
  if (!config) throw new HttpError(`Table "${table}" is not available in the admin panel`);
  return config;
}

function stripHidden(config, row) {
  if (!row || !config.hidden) return row;
  const copy = { ...row };
  for (const column of config.hidden) delete copy[column];
  return copy;
}

/** Keeps base64 images out of the audit log. */
function slimForLog(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = typeof value === 'string' && value.length > 600 ? `[${value.length} chars]` : value;
  }
  return out;
}

// ---------------------------------------------------------------------------
// REST helpers (service role)
// ---------------------------------------------------------------------------

async function rest(path, init = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...SERVICE_HEADERS, ...(init.headers || {}) },
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    const message = body?.message || body?.error || text || `HTTP ${response.status}`;
    throw new HttpError(`Database: ${message}`, response.status >= 500 ? 502 : 400);
  }
  return { body, response };
}

async function rpc(name, args = {}) {
  return (await rest(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) })).body;
}

async function authAdmin(path, init = {}) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/${path}`, {
    ...init,
    headers: { ...SERVICE_HEADERS, ...(init.headers || {}) },
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    const message = body?.msg || body?.message || body?.error_description || body?.error || `HTTP ${response.status}`;
    throw new HttpError(`Auth: ${message}`, response.status === 404 ? 404 : 400);
  }
  return body;
}

async function listAllAuthUsers() {
  const users = [];
  for (let page = 1; page <= 50; page++) {
    const body = await authAdmin(`users?page=${page}&per_page=1000`);
    const batch = body?.users || [];
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}

async function getOwner(companyId) {
  if (!UUID_RE.test(String(companyId || ''))) throw new HttpError('Invalid company id');
  const { body } = await rest(
    `app_users?company_id=eq.${companyId}&role=eq.owner&select=id,email,full_name,auth_user_id,is_active,last_login,created_at&limit=1`,
  );
  const owner = body?.[0];
  if (!owner) throw new HttpError('This company has no owner login');
  return owner;
}

async function logAction(adminEmail, entry) {
  try {
    await rest('admin_audit_log', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        admin_email: adminEmail,
        action: entry.action,
        target_table: entry.table || null,
        target_id: entry.id != null ? String(entry.id) : null,
        company_id: entry.companyId || null,
        before_data: entry.before ? slimForLog(entry.before) : null,
        after_data: entry.after ? slimForLog(entry.after) : null,
        note: entry.note || null,
      }),
    });
  } catch (error) {
    console.error('admin_audit_log insert failed:', error);
  }
}

// ---------------------------------------------------------------------------
// Email (Resend; the AWS account is suspended so SES is not offered here)
// ---------------------------------------------------------------------------

function senderAddress() {
  const email = Deno.env.get('PASSWORD_RESET_FROM_EMAIL') || Deno.env.get('INVOICE_FROM_EMAIL');
  const name = Deno.env.get('PASSWORD_RESET_FROM_NAME') || 'GSTInvoice Pro';
  return email ? `${name} <${email}>` : null;
}

async function sendEmail({ to, subject, html, text, replyTo }) {
  const key = Deno.env.get('RESEND_API_KEY');
  const from = senderAddress();
  if (!key || !from) return { ok: false, error: 'Email is not configured (RESEND_API_KEY / sender)' };
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      ...(text ? { text } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
    }),
  });
  let result = null;
  try { result = await response.json(); } catch { result = null; }
  if (response.ok) return { ok: true, id: result?.id };
  return { ok: false, error: `${result?.name || 'ResendError'}: ${result?.message || `HTTP ${response.status}`}` };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Arial,sans-serif";

function emailShell({ heading, bodyHtml, preheader, button }) {
  const pre = preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#f4f3fb;opacity:0;">${escapeHtml(preheader)}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>`
    : '';
  const cta = button
    ? `<tr><td style="padding:24px 32px 0 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="background:#7c3aed;border-radius:999px;"><a href="${escapeHtml(button.href)}" style="display:inline-block;padding:13px 30px;font-size:14.5px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">${escapeHtml(button.label)}</a></td>
      </tr></table></td></tr>`
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f3fb;">${pre}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f3fb;padding:32px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-radius:14px;border:1px solid #e6e3f5;font-family:${FONT};">
  <tr><td style="padding:28px 32px 0 32px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
    <td style="width:34px;height:34px;background:#7c3aed;border-radius:9px;text-align:center;vertical-align:middle;font-size:17px;line-height:34px;color:#ffffff;">&#8377;</td>
    <td style="padding-left:11px;font-size:17px;font-weight:600;color:#0f172a;">GSTInvoice&nbsp;Pro</td>
  </tr></table></td></tr>
  <tr><td style="padding:26px 32px 0 32px;">
    <h1 style="margin:0;font-size:21px;line-height:1.35;font-weight:600;color:#0f172a;">${escapeHtml(heading)}</h1>
    <div style="margin:14px 0 0;font-size:14.5px;line-height:1.65;color:#475569;">${bodyHtml}</div>
  </td></tr>
  ${cta}
  <tr><td style="padding:28px 32px 28px 32px;"><div style="height:1px;background:#eceafa;"></div></td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-size:11.5px;line-height:1.6;color:#a3a3b5;font-family:${FONT};">GSTInvoice Pro &middot; invoice.kapsca.in</p>
</td></tr></table></body></html>`;
}

/** Plain text with blank-line paragraphs → safe HTML paragraphs. */
function paragraphsHtml(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function personalise(text, owner) {
  const first = String(owner?.full_name || '').trim().split(/\s+/)[0] || 'there';
  return String(text || '')
    .replace(/\{\{\s*first_name\s*\}\}/gi, first)
    .replace(/\{\{\s*name\s*\}\}/gi, owner?.full_name || first)
    .replace(/\{\{\s*company\s*\}\}/gi, owner?.company_name || 'your business');
}

function resolveOrigin(requested) {
  const extra = (Deno.env.get('APP_ALLOWED_ORIGINS') || '')
    .split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
  const allowed = new Set([PRODUCTION_ORIGIN, 'https://www.invoice.kapsca.in', ...extra]);
  try {
    const url = new URL(String(requested || ''));
    const isLocal = (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if (allowed.has(url.origin) || isLocal) return url.origin;
  } catch { /* fall through */ }
  return PRODUCTION_ORIGIN;
}

// ---------------------------------------------------------------------------
// Caller verification
// ---------------------------------------------------------------------------

async function requireAdmin(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token === SERVICE_KEY) throw new HttpError('Sign in to the admin panel first', 401);

  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new HttpError('Your admin session has expired. Sign in again.', 401);
  const user = await response.json();
  const email = String(user?.email || '').toLowerCase();
  if (!email || !user?.email_confirmed_at) throw new HttpError('Not an admin', 403);

  const { body } = await rest(`platform_admins?email=eq.${encodeURIComponent(email)}&select=email`);
  if (!body?.length) throw new HttpError('Not an admin', 403);
  return { email, id: user.id };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * "Set / reset admin password". Unauthenticated by nature. Only ever mails an
 * address listed in platform_admins; for anything else it answers success and
 * does nothing, so the screen can't be used to probe. If the admin has no
 * login yet one is created (and the empty company the signup trigger makes
 * for every new login is removed again).
 */
async function requestAdminPasswordLink(payload) {
  const email = String(payload.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError('Enter a valid email address');

  const { body: admins } = await rest(`platform_admins?email=eq.${encodeURIComponent(email)}&select=email`);
  if (!admins?.length) return { success: true };

  const gate = await rpc('password_reset_gate', { p_email: email }).catch(() => null);
  let row = Array.isArray(gate) ? gate[0] : gate;

  if (row?.wait_seconds > 0) {
    return { success: false, error: `A link was just sent. Wait ${row.wait_seconds} seconds before asking again.` };
  }

  if (!row?.user_id) {
    const created = await authAdmin('users', {
      method: 'POST',
      body: JSON.stringify({ email, email_confirm: true, user_metadata: { full_name: 'Platform Admin' } }),
    });
    const newId = created?.id || created?.user?.id;
    if (newId) {
      // The signup trigger gives every new login a company; the admin login is not a business.
      await rest(`companies?owner_auth_user_id=eq.${newId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
        .catch((error) => console.warn('could not remove auto-created company:', error));
    }
  }

  const origin = resolveOrigin(payload.origin);
  const link = await authAdmin('generate_link', {
    method: 'POST',
    body: JSON.stringify({ type: 'recovery', email, redirect_to: `${origin}/admin/reset-password` }),
  });
  const tokenHash = link?.hashed_token || link?.properties?.hashed_token;
  if (!tokenHash) throw new HttpError('Could not create a link. Try again shortly.', 502);

  const href = `${origin}/admin/reset-password?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`;
  const sent = await sendEmail({
    to: email,
    subject: 'Set your GSTInvoice Pro admin password',
    html: emailShell({
      heading: 'Admin panel password',
      preheader: 'Choose your admin panel password — the link works once.',
      bodyHtml: paragraphsHtml('Use the button below to choose the password for the GSTInvoice Pro admin panel.\n\nThe link can be used once and expires soon. If you did not ask for it, ignore this email.'),
      button: { href, label: 'Choose admin password' },
    }),
    text: `Choose your GSTInvoice Pro admin password:\n\n${href}\n\nThe link can be used once and expires soon.`,
  });
  if (!sent.ok) {
    console.error('admin link email failed:', sent.error);
    throw new HttpError('Could not send the email. Try again in a few minutes.', 502);
  }
  return { success: true };
}

async function overview() {
  return { success: true, overview: await rpc('admin_overview') };
}

async function listUsers() {
  const [companiesRes, ownersRes, stats, authUsers, mpinsRes, adminsRes] = await Promise.all([
    rest('companies?select=id,company_name,gstin,phone,email,city,state,is_active,created_at,owner_auth_user_id&order=created_at.desc&limit=10000'),
    rest('app_users?role=eq.owner&select=company_id,email,full_name,auth_user_id,is_active,last_login&limit=10000'),
    rpc('admin_company_stats'),
    listAllAuthUsers(),
    rest('user_mpins?select=auth_user_id,locked_until&limit=10000').catch(() => ({ body: [] })),
    rest('platform_admins?select=email'),
  ]);

  const ownersByCompany = new Map((ownersRes.body || []).map((o) => [o.company_id, o]));
  const statsByCompany = new Map((stats || []).map((s) => [s.company_id, s]));
  const authById = new Map(authUsers.map((u) => [u.id, u]));
  const mpinByUser = new Map((mpinsRes.body || []).map((m) => [m.auth_user_id, m]));
  const adminEmails = new Set((adminsRes.body || []).map((a) => String(a.email).toLowerCase()));

  const users = (companiesRes.body || []).map((company) => {
    const owner = ownersByCompany.get(company.id) || null;
    const authUser = authById.get(owner?.auth_user_id || company.owner_auth_user_id) || null;
    const stat = statsByCompany.get(company.id) || {};
    const loginEmail = authUser?.email || owner?.email || company.email;
    return {
      company_id: company.id,
      company_name: company.company_name,
      gstin: company.gstin,
      phone: company.phone || authUser?.phone || null,
      city: company.city,
      state: company.state,
      owner_name: owner?.full_name || null,
      email: loginEmail,
      company_active: company.is_active,
      owner_active: owner?.is_active ?? null,
      banned: Boolean(authUser?.banned_until && Date.parse(authUser.banned_until) > Date.now()),
      email_confirmed: Boolean(authUser?.email_confirmed_at),
      last_sign_in_at: authUser?.last_sign_in_at || owner?.last_login || null,
      created_at: company.created_at,
      mpin_set: mpinByUser.has(authUser?.id),
      is_platform_admin: adminEmails.has(String(loginEmail || '').toLowerCase()),
      invoices: Number(stat.invoices || 0),
      issued_invoices: Number(stat.issued_invoices || 0),
      billed_total: Number(stat.billed_total || 0),
      last_invoice_at: stat.last_invoice_at || null,
      customers: Number(stat.customers || 0),
      items: Number(stat.items || 0),
      quotations: Number(stat.quotations || 0),
      auditors: Number(stat.auditors || 0),
    };
  });

  return { success: true, users };
}

async function userDetail({ company_id }) {
  if (!UUID_RE.test(String(company_id || ''))) throw new HttpError('Invalid company id');
  const [companyRes, settingsRes, ownersRes, auditorsRes, stats, overridesRes, flags, logRes] = await Promise.all([
    rest(`companies?id=eq.${company_id}&select=*`),
    rest(`company_settings?company_id=eq.${company_id}&select=*`),
    rest(`app_users?company_id=eq.${company_id}&select=*&order=created_at.asc`),
    rest(`auditors?company_id=eq.${company_id}&select=*&order=created_at.asc`),
    rpc('admin_company_stats'),
    rest(`company_feature_overrides?company_id=eq.${company_id}&select=feature_key,enabled`),
    rpc('get_feature_flags', { p_company_id: company_id }),
    rest(`admin_audit_log?company_id=eq.${company_id}&select=*&order=created_at.desc&limit=50`),
  ]);

  const company = companyRes.body?.[0];
  if (!company) throw new HttpError('Company not found', 404);
  const owner = (ownersRes.body || []).find((u) => u.role === 'owner') || null;

  let authUser = null;
  const authId = owner?.auth_user_id || company.owner_auth_user_id;
  if (authId) {
    authUser = await authAdmin(`users/${authId}`).catch(() => null);
  }
  let mpin = null;
  if (authId) {
    const { body } = await rest(`user_mpins?auth_user_id=eq.${authId}&select=failed_attempts,locked_until,last_used_at,updated_at`)
      .catch(() => ({ body: [] }));
    mpin = body?.[0] || null;
  }

  return {
    success: true,
    company,
    settings: settingsRes.body?.[0] || null,
    owner: owner ? stripHidden(TABLES.app_users, owner) : null,
    auth: authUser && {
      id: authUser.id,
      email: authUser.email,
      phone: authUser.phone || null,
      created_at: authUser.created_at,
      last_sign_in_at: authUser.last_sign_in_at,
      email_confirmed_at: authUser.email_confirmed_at,
      banned_until: authUser.banned_until || null,
      providers: authUser.app_metadata?.providers || [],
    },
    mpin,
    auditors: (auditorsRes.body || []).map((a) => stripHidden(TABLES.auditors, a)),
    stats: (stats || []).find((s) => s.company_id === company_id) || null,
    feature_overrides: overridesRes.body || [],
    features: flags || {},
    activity: logRes.body || [],
  };
}

async function listRecords({ table, company_id, parent_id, limit = 50, offset = 0, search = '' }) {
  const config = tableConfig(table);
  const params = new URLSearchParams();
  params.set('select', '*');
  if (config.scope) {
    if (!UUID_RE.test(String(company_id || ''))) throw new HttpError('company_id is required');
    params.set(config.scope, `eq.${company_id}`);
  } else if (config.parent) {
    if (!UUID_RE.test(String(parent_id || ''))) throw new HttpError('parent_id is required');
    params.set(config.parent, `eq.${parent_id}`);
  }
  const q = String(search || '').trim().replace(/[(),*]/g, ' ').trim();
  if (q && config.search?.length) {
    params.set('or', `(${config.search.map((c) => `${c}.ilike.*${q}*`).join(',')})`);
  }
  params.set('order', config.order || 'id.asc');
  params.set('limit', String(Math.max(1, Math.min(500, Number(limit) || 50))));
  params.set('offset', String(Math.max(0, Number(offset) || 0)));

  const { body, response } = await rest(`${table}?${params.toString()}`, { headers: { Prefer: 'count=exact' } });
  const total = Number((response.headers.get('content-range') || '').split('/')[1]) || (body || []).length;
  return { success: true, rows: (body || []).map((row) => stripHidden(config, row)), total };
}

async function fetchRow(table, id) {
  const config = tableConfig(table);
  const pk = config.pk || 'id';
  if (!UUID_RE.test(String(id || ''))) throw new HttpError('Invalid record id');
  const { body } = await rest(`${table}?${pk}=eq.${id}&select=*`);
  const row = body?.[0];
  if (!row) throw new HttpError('Record not found', 404);
  return { config, pk, row };
}

async function companyOfRow(table, row) {
  const config = TABLES[table];
  if (config.scope) return row[config.scope] || null;
  const parents = {
    invoice_items: ['invoices', 'invoice_id'],
    delivery_challan_items: ['delivery_challans', 'delivery_challan_id'],
    credit_note_items: ['credit_notes', 'credit_note_id'],
    debit_note_items: ['debit_notes', 'debit_note_id'],
    receipt_allocations: ['receipts', 'receipt_id'],
    auditor_permissions: ['auditors', 'auditor_id'],
  };
  const link = parents[table];
  if (!link || !row[link[1]]) return null;
  const { body } = await rest(`${link[0]}?id=eq.${row[link[1]]}&select=company_id`).catch(() => ({ body: [] }));
  return body?.[0]?.company_id || null;
}

async function updateRecord(admin, { table, id, patch, note }) {
  const { config, pk, row: before } = await fetchRow(table, id);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new HttpError('Nothing to save');

  const clean = {};
  for (const [key, value] of Object.entries(patch)) {
    if (LOCKED_COLUMNS.has(key) || key === pk || key === config.parent || config.hidden?.includes(key)) continue;
    if (!(key in before)) continue;
    clean[key] = value;
  }
  if (!Object.keys(clean).length) throw new HttpError('Nothing editable changed');
  if ('updated_at' in before) clean.updated_at = new Date().toISOString();

  const { body } = await rest(`${table}?${pk}=eq.${id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(clean),
  });
  const after = body?.[0] || null;

  const changedBefore = {};
  for (const key of Object.keys(clean)) changedBefore[key] = before[key];
  await logAction(admin.email, {
    action: 'update_record', table, id, companyId: await companyOfRow(table, before),
    before: changedBefore, after: clean, note,
  });
  return { success: true, row: stripHidden(config, after) };
}

async function deleteRecord(admin, { table, id, note }) {
  if (table === 'companies') throw new HttpError('Use "Delete account" to remove a whole company');
  const { pk, row } = await fetchRow(table, id);
  const companyId = await companyOfRow(table, row);
  await rest(`${table}?${pk}=eq.${id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  await logAction(admin.email, { action: 'delete_record', table, id, companyId, before: row, note });
  return { success: true };
}

async function setSuspended(admin, { company_id, suspended, note }) {
  const owner = await getOwner(company_id);
  const flag = !suspended;
  await rest(`companies?id=eq.${company_id}`, { method: 'PATCH', body: JSON.stringify({ is_active: flag }) });
  await rest(`app_users?company_id=eq.${company_id}`, { method: 'PATCH', body: JSON.stringify({ is_active: flag }) });

  // Auditor sign-in only checks auditors.is_active. Suspending switches off the
  // auditors that were on, and reactivating restores exactly those — so an
  // auditor the owner had disabled themselves stays disabled.
  let auditorIds = [];
  if (suspended) {
    const { body } = await rest(`auditors?company_id=eq.${company_id}&is_active=eq.true&select=id`);
    auditorIds = (body || []).map((a) => a.id);
  } else {
    const { body } = await rest(
      `admin_audit_log?company_id=eq.${company_id}&action=eq.suspend_account&select=after_data&order=created_at.desc&limit=1`,
    );
    auditorIds = (body?.[0]?.after_data?.auditors_deactivated || []).filter((id) => UUID_RE.test(String(id)));
  }
  if (auditorIds.length) {
    await rest(`auditors?id=in.(${auditorIds.join(',')})`, { method: 'PATCH', body: JSON.stringify({ is_active: flag }) });
  }

  if (owner.auth_user_id) {
    await authAdmin(`users/${owner.auth_user_id}`, {
      method: 'PUT',
      body: JSON.stringify({ ban_duration: suspended ? '876000h' : 'none' }),
    });
  }
  await logAction(admin.email, {
    action: suspended ? 'suspend_account' : 'reactivate_account',
    table: 'companies', id: company_id, companyId: company_id, note,
    after: suspended ? { auditors_deactivated: auditorIds } : { auditors_reactivated: auditorIds },
  });
  return { success: true };
}

async function sendUserReset(admin, { company_id }) {
  const owner = await getOwner(company_id);
  const response = await fetch(`${SUPABASE_URL}/functions/v1/send-password-reset`, {
    method: 'POST',
    headers: SERVICE_HEADERS,
    body: JSON.stringify({ email: owner.email, redirectTo: `${PRODUCTION_ORIGIN}/reset-password` }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success) {
    throw new HttpError(result?.error || `Reset email failed (HTTP ${response.status})`, 502);
  }
  await logAction(admin.email, { action: 'send_password_reset', table: 'app_users', id: owner.id, companyId: company_id });
  return { success: true, email: owner.email };
}

async function setUserPassword(admin, { company_id, password }) {
  const owner = await getOwner(company_id);
  if (String(password || '').length < 8) throw new HttpError('Use at least 8 characters');
  await authAdmin(`users/${owner.auth_user_id}`, { method: 'PUT', body: JSON.stringify({ password: String(password) }) });
  await logAction(admin.email, { action: 'set_password', table: 'app_users', id: owner.id, companyId: company_id });
  return { success: true };
}

async function setLoginEmail(admin, { company_id, email }) {
  const owner = await getOwner(company_id);
  const next = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(next)) throw new HttpError('Enter a valid email address');
  await authAdmin(`users/${owner.auth_user_id}`, { method: 'PUT', body: JSON.stringify({ email: next, email_confirm: true }) });
  await rest(`app_users?id=eq.${owner.id}`, { method: 'PATCH', body: JSON.stringify({ email: next }) });
  await rest(`user_mpins?auth_user_id=eq.${owner.auth_user_id}`, { method: 'PATCH', body: JSON.stringify({ email: next }) }).catch(() => null);
  await logAction(admin.email, {
    action: 'change_login_email', table: 'app_users', id: owner.id, companyId: company_id,
    before: { email: owner.email }, after: { email: next },
  });
  return { success: true };
}

async function confirmEmail(admin, { company_id }) {
  const owner = await getOwner(company_id);
  await authAdmin(`users/${owner.auth_user_id}`, { method: 'PUT', body: JSON.stringify({ email_confirm: true }) });
  await logAction(admin.email, { action: 'confirm_email', table: 'app_users', id: owner.id, companyId: company_id });
  return { success: true };
}

async function mpinAction(admin, { company_id, mode }) {
  const owner = await getOwner(company_id);
  if (mode === 'clear') {
    await rest(`user_mpins?auth_user_id=eq.${owner.auth_user_id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  } else if (mode === 'unlock') {
    await rest(`user_mpins?auth_user_id=eq.${owner.auth_user_id}`, {
      method: 'PATCH', body: JSON.stringify({ failed_attempts: 0, locked_until: null }),
    });
  } else {
    throw new HttpError('mode must be "clear" or "unlock"');
  }
  await logAction(admin.email, { action: `mpin_${mode}`, table: 'user_mpins', id: owner.auth_user_id, companyId: company_id });
  return { success: true };
}

async function deleteAccount(admin, { company_id, confirm_name, note }) {
  const { body } = await rest(`companies?id=eq.${company_id}&select=id,company_name,owner_auth_user_id,gstin,email`);
  const company = body?.[0];
  if (!company) throw new HttpError('Company not found', 404);
  if (String(confirm_name || '').trim() !== String(company.company_name || '').trim()) {
    throw new HttpError('Type the company name exactly to confirm');
  }
  const owner = await getOwner(company_id).catch(() => null);
  const authId = owner?.auth_user_id || company.owner_auth_user_id;

  await logAction(admin.email, { action: 'delete_account', table: 'companies', id: company_id, companyId: null, before: company, note });
  await rest(`companies?id=eq.${company_id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  if (authId) {
    await authAdmin(`users/${authId}`, { method: 'DELETE' }).catch((error) => {
      if (error.status !== 404) throw error;
    });
  }
  return { success: true };
}

// ---- Feature switches --------------------------------------------------------

async function listFeatures() {
  const [flagsRes, overridesRes] = await Promise.all([
    rest('feature_flags?select=*&order=feature_key.asc'),
    rest('company_feature_overrides?select=company_id,feature_key,enabled,companies(company_name)'),
  ]);
  return { success: true, flags: flagsRes.body || [], overrides: overridesRes.body || [] };
}

async function setFeature(admin, { feature_key, enabled, company_id }) {
  const key = String(feature_key || '').trim();
  if (!/^[a-z0-9-]{2,60}$/.test(key)) throw new HttpError('Invalid feature key');

  if (company_id) {
    if (!UUID_RE.test(company_id)) throw new HttpError('Invalid company id');
    if (enabled === null || enabled === undefined) {
      await rest(`company_feature_overrides?company_id=eq.${company_id}&feature_key=eq.${key}`, {
        method: 'DELETE', headers: { Prefer: 'return=minimal' },
      });
    } else {
      await rest('company_feature_overrides?on_conflict=company_id,feature_key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ company_id, feature_key: key, enabled: Boolean(enabled), updated_at: new Date().toISOString() }),
      });
    }
  } else {
    await rest('feature_flags?on_conflict=feature_key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ feature_key: key, enabled: Boolean(enabled), updated_at: new Date().toISOString() }),
    });
  }
  await logAction(admin.email, {
    action: company_id ? 'set_company_feature' : 'set_global_feature',
    table: company_id ? 'company_feature_overrides' : 'feature_flags',
    id: key, companyId: company_id || null, after: { enabled: enabled ?? 'default' },
  });
  return { success: true };
}

// ---- Announcements -------------------------------------------------------------

async function listAnnouncements() {
  const { body } = await rest('announcements?select=*,companies(company_name)&order=created_at.desc&limit=200');
  return { success: true, announcements: body || [] };
}

async function saveAnnouncement(admin, { announcement }) {
  const a = announcement || {};
  const message = String(a.message || '').trim();
  if (!message) throw new HttpError('Write the announcement text');
  const row = {
    message: message.slice(0, 500),
    level: ['info', 'success', 'warning', 'critical'].includes(a.level) ? a.level : 'info',
    link_url: a.link_url ? String(a.link_url).slice(0, 500) : null,
    link_label: a.link_label ? String(a.link_label).slice(0, 60) : null,
    company_id: a.company_id && UUID_RE.test(a.company_id) ? a.company_id : null,
    is_active: a.is_active !== false,
    starts_at: a.starts_at || new Date().toISOString(),
    ends_at: a.ends_at || null,
    updated_at: new Date().toISOString(),
  };
  let saved;
  if (a.id) {
    if (!UUID_RE.test(a.id)) throw new HttpError('Invalid id');
    saved = (await rest(`announcements?id=eq.${a.id}`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row),
    })).body?.[0];
  } else {
    saved = (await rest('announcements', {
      method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row),
    })).body?.[0];
  }
  await logAction(admin.email, {
    action: a.id ? 'update_announcement' : 'create_announcement',
    table: 'announcements', id: saved?.id, companyId: row.company_id, after: row,
  });
  return { success: true, announcement: saved };
}

async function deleteAnnouncement(admin, { id }) {
  if (!UUID_RE.test(String(id || ''))) throw new HttpError('Invalid id');
  await rest(`announcements?id=eq.${id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  await logAction(admin.email, { action: 'delete_announcement', table: 'announcements', id });
  return { success: true };
}

// ---- Email -------------------------------------------------------------------------

async function appreciation(admin, payload) {
  const token = Deno.env.get('EMAIL_ADMIN_TOKEN');
  if (!token) throw new HttpError('EMAIL_ADMIN_TOKEN secret is not set');
  const mode = payload.mode;
  if (!['preview', 'test', 'send'].includes(mode)) throw new HttpError('mode must be preview, test or send');
  const body = { mode };
  if (mode === 'test') body.to = payload.to || admin.email;
  if (mode === 'send') body.limit = Math.max(1, Math.min(50, Number(payload.limit) || 25));

  const response = await fetch(`${SUPABASE_URL}/functions/v1/send-appreciation-email`, {
    method: 'POST',
    headers: { ...SERVICE_HEADERS, 'x-admin-token': token },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({ success: false, error: `HTTP ${response.status}` }));
  if (mode !== 'preview') {
    await logAction(admin.email, { action: `appreciation_${mode}`, after: { sent: result?.sent, remaining: result?.remaining, to: body.to } });
  }
  return { success: Boolean(result?.success), result, error: result?.error };
}

async function broadcastRecipients(audience, companyId) {
  let path = 'app_users?role=eq.owner&is_active=eq.true&select=email,full_name,company_id,companies(company_name,is_active)&order=created_at.asc&limit=10000';
  if (audience === 'company') {
    if (!UUID_RE.test(String(companyId || ''))) throw new HttpError('Pick a company');
    path += `&company_id=eq.${companyId}`;
  }
  const { body } = await rest(path);
  return (body || [])
    .map((row) => {
      const company = Array.isArray(row.companies) ? row.companies[0] : row.companies;
      return { email: row.email, full_name: row.full_name, company_id: row.company_id, company_name: company?.company_name, active: company?.is_active !== false };
    })
    .filter((r) => r.active && EMAIL_RE.test(String(r.email || '')) && !String(r.email).endsWith('@no-email.local'));
}

async function broadcastEmail(admin, payload) {
  const subject = String(payload.subject || '').trim();
  const message = String(payload.message || '').trim();
  if (!subject || !message) throw new HttpError('Subject and message are both required');
  const audience = payload.audience === 'company' ? 'company' : 'all';
  const recipients = await broadcastRecipients(audience, payload.company_id);
  const replyTo = (Deno.env.get('SUPPORT_REPLY_TO') || '').trim() || undefined;

  const render = (owner) => ({
    subject: personalise(subject, owner),
    html: emailShell({
      heading: personalise(subject, owner),
      preheader: personalise(message, owner).slice(0, 120),
      bodyHtml: paragraphsHtml(personalise(message, owner)),
      button: payload.button_url ? { href: String(payload.button_url), label: String(payload.button_label || 'Open GSTInvoice Pro') } : { href: PRODUCTION_ORIGIN, label: 'Open GSTInvoice Pro' },
    }),
    text: personalise(message, owner),
  });

  if (payload.mode === 'preview') {
    return { success: true, total: recipients.length, sample: recipients.slice(0, 10).map((r) => ({ email: r.email, company: r.company_name })) };
  }

  if (payload.mode === 'test') {
    const sample = recipients[0] || { full_name: 'Test User', company_name: 'Test Company' };
    const content = render(sample);
    const result = await sendEmail({ to: payload.to || admin.email, replyTo, ...content });
    return { success: result.ok, error: result.error, renderedFor: sample.email || null };
  }

  if (payload.mode !== 'send') throw new HttpError('mode must be preview, test or send');
  const offset = Math.max(0, Number(payload.offset) || 0);
  const batch = recipients.slice(offset, offset + 20);
  let sent = 0;
  const failed = [];
  for (const owner of batch) {
    const result = await sendEmail({ to: owner.email, replyTo, ...render(owner) });
    if (result.ok) sent += 1;
    else failed.push({ email: owner.email, error: result.error });
    await new Promise((r) => setTimeout(r, 550)); // Resend: 2 requests / second
  }
  const nextOffset = offset + batch.length;
  await logAction(admin.email, {
    action: 'broadcast_email', companyId: audience === 'company' ? payload.company_id : null,
    after: { subject, audience, offset, sent, failed: failed.length },
  });
  return { success: true, sent, failed, total: recipients.length, next_offset: nextOffset, done: nextOffset >= recipients.length };
}

async function auditLog({ company_id, limit = 100, offset = 0, search = '', action = '' }) {
  const params = new URLSearchParams();
  params.set('select', '*');
  params.set('order', 'created_at.desc');
  params.set('limit', String(Math.max(1, Math.min(500, Number(limit) || 100))));
  params.set('offset', String(Math.max(0, Number(offset) || 0)));
  if (company_id && UUID_RE.test(company_id)) params.set('company_id', `eq.${company_id}`);
  if (/^[a-z_]{1,40}$/.test(String(action || ''))) params.set('action', `eq.${action}`);
  const q = String(search || '').trim().replace(/[(),*]/g, ' ').trim();
  if (q) params.set('or', `(action.ilike.*${q}*,target_table.ilike.*${q}*,note.ilike.*${q}*)`);
  const { body, response } = await rest(`admin_audit_log?${params.toString()}`, { headers: { Prefer: 'count=exact' } });
  const total = Number((response.headers.get('content-range') || '').split('/')[1]) || (body || []).length;

  // No foreign key on purpose (entries outlive deleted companies), so names are looked up separately.
  const ids = [...new Set((body || []).map((e) => e.company_id).filter(Boolean))];
  const names = new Map();
  if (ids.length) {
    const { body: companies } = await rest(`companies?id=in.(${ids.join(',')})&select=id,company_name`).catch(() => ({ body: [] }));
    for (const c of companies || []) names.set(c.id, c.company_name);
  }
  const entries = (body || []).map((e) => ({
    ...e,
    companies: e.company_id ? { company_name: names.get(e.company_id) || '(deleted company)' } : null,
  }));
  return { success: true, entries, total };
}

// ---- Live errors ---------------------------------------------------------------------

async function errorsSummary() {
  return { success: true, summary: await rpc('admin_error_summary') };
}

const PERIODS = { '1h': 1, '24h': 24, '7d': 24 * 7, '30d': 24 * 30, '60d': 24 * 60 };

async function errorGroups({ period = '7d', status = 'open', kind = null, company_id = null, search = '' }) {
  const hours = PERIODS[period] || PERIODS['7d'];
  const groups = await rpc('admin_error_groups', {
    p_since: new Date(Date.now() - hours * 3600_000).toISOString(),
    p_status: ['open', 'resolved', 'ignored', 'all'].includes(status) ? status : 'open',
    p_kind: ['crash', 'api', 'shown', 'network'].includes(kind) ? kind : null,
    p_company: company_id && UUID_RE.test(company_id) ? company_id : null,
    p_search: String(search || '').trim() || null,
    p_limit: 300,
  });
  return { success: true, groups: groups || [] };
}

async function errorEvents({ fingerprint, company_id, limit = 50, offset = 0 }) {
  const params = new URLSearchParams();
  params.set('select', '*');
  params.set('order', 'created_at.desc');
  params.set('limit', String(Math.max(1, Math.min(200, Number(limit) || 50))));
  params.set('offset', String(Math.max(0, Number(offset) || 0)));
  if (fingerprint) {
    if (!/^[0-9a-f]{32}$/.test(String(fingerprint))) throw new HttpError('Invalid issue id');
    params.set('fingerprint', `eq.${fingerprint}`);
  }
  if (company_id) {
    if (!UUID_RE.test(String(company_id))) throw new HttpError('Invalid company id');
    params.set('company_id', `eq.${company_id}`);
  }
  if (!fingerprint && !company_id) throw new HttpError('fingerprint or company_id is required');

  const { body, response } = await rest(`client_errors?${params.toString()}`, { headers: { Prefer: 'count=exact' } });
  const total = Number((response.headers.get('content-range') || '').split('/')[1]) || (body || []).length;

  const ids = [...new Set((body || []).map((e) => e.company_id).filter(Boolean))];
  const names = new Map();
  if (ids.length) {
    const { body: companies } = await rest(`companies?id=in.(${ids.join(',')})&select=id,company_name`).catch(() => ({ body: [] }));
    for (const c of companies || []) names.set(c.id, c.company_name);
  }

  let issue = null;
  if (fingerprint) {
    const { body: statusRows } = await rest(`error_issue_status?fingerprint=eq.${fingerprint}&select=*`);
    issue = statusRows?.[0] || { fingerprint, status: 'open', note: null };
  }

  return {
    success: true,
    total,
    issue,
    events: (body || []).map((e) => ({ ...e, company_name: e.company_id ? names.get(e.company_id) || null : null })),
  };
}

async function setErrorStatus(admin, { fingerprint, status, note }) {
  if (!/^[0-9a-f]{32}$/.test(String(fingerprint || ''))) throw new HttpError('Invalid issue id');
  if (!['open', 'resolved', 'ignored'].includes(status)) throw new HttpError('status must be open, resolved or ignored');
  await rest('error_issue_status?on_conflict=fingerprint', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      fingerprint, status, note: note ? String(note).slice(0, 500) : null,
      updated_by: admin.email, updated_at: new Date().toISOString(),
    }),
  });
  await logAction(admin.email, { action: `error_${status}`, table: 'error_issue_status', id: fingerprint, after: { status, note } });
  return { success: true };
}

async function purgeErrors(admin, { older_than_days = 30 }) {
  const days = Math.max(1, Math.min(365, Number(older_than_days) || 30));
  const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
  await rest(`client_errors?created_at=lt.${cutoff}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  await logAction(admin.email, { action: 'purge_errors', after: { older_than_days: days } });
  return { success: true };
}

// ---- Help one user: in-app message and/or email ---------------------------------

async function assistUser(admin, { company_id, message, subject, banner = true, email = true, days = 7 }) {
  const text = String(message || '').trim();
  if (!text) throw new HttpError('Write the message for the user');
  if (!banner && !email) throw new HttpError('Choose in-app message, email, or both');
  const owner = await getOwner(company_id);
  const { body: companies } = await rest(`companies?id=eq.${company_id}&select=company_name`);
  const companyName = companies?.[0]?.company_name;
  const view = { full_name: owner.full_name, company_name: companyName };
  const result = { success: true, banner: false, email: false };

  if (banner) {
    await rest('announcements', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        message: personalise(text, view).slice(0, 500),
        level: 'info',
        company_id,
        is_active: true,
        ends_at: new Date(Date.now() + Math.max(1, Math.min(60, Number(days) || 7)) * 86400_000).toISOString(),
      }),
    });
    result.banner = true;
  }

  if (email) {
    const heading = personalise(String(subject || '').trim() || 'A note from GSTInvoice Pro support', view);
    const sent = await sendEmail({
      to: owner.email,
      replyTo: (Deno.env.get('SUPPORT_REPLY_TO') || '').trim() || undefined,
      subject: heading,
      html: emailShell({ heading, preheader: personalise(text, view).slice(0, 120), bodyHtml: paragraphsHtml(personalise(text, view)), button: { href: PRODUCTION_ORIGIN, label: 'Open GSTInvoice Pro' } }),
      text: personalise(text, view),
    });
    if (!sent.ok) {
      if (!result.banner) throw new HttpError(`Email failed: ${sent.error}`, 502);
      result.emailError = sent.error;
    } else {
      result.email = true;
    }
  }

  await logAction(admin.email, {
    action: 'assist_user', table: 'announcements', companyId: company_id,
    after: { message: text.slice(0, 300), banner: result.banner, email: result.email },
  });
  return result;
}

// ---- Bulk changes (one setting for many or all companies) --------------------------

const BULK_TABLE = 'company_settings';
const BULK_LOCKED = new Set(['company_id', 'created_at', 'updated_at']);

async function tableColumns() {
  const columns = await rpc('admin_table_columns', { p_table: BULK_TABLE });
  return { success: true, table: BULK_TABLE, columns: (columns || []).filter((c) => !BULK_LOCKED.has(c.column_name)) };
}

async function bulkTargets({ column, company_ids }) {
  if (!/^[a-z0-9_]{1,63}$/.test(String(column || '')) || BULK_LOCKED.has(column)) throw new HttpError('Pick a setting to change');
  const cols = await rpc('admin_table_columns', { p_table: BULK_TABLE });
  if (!(cols || []).some((c) => c.column_name === column)) throw new HttpError(`Unknown setting "${column}"`);

  let path = `${BULK_TABLE}?select=company_id,${column}&limit=100000`;
  if (Array.isArray(company_ids) && company_ids.length) {
    const ids = company_ids.filter((id) => UUID_RE.test(String(id)));
    if (!ids.length) throw new HttpError('No valid companies selected');
    path += `&company_id=in.(${ids.join(',')})`;
  }
  const { body } = await rest(path);
  return body || [];
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

async function bulkPreview({ column, value, company_ids }) {
  const rows = await bulkTargets({ column, company_ids });
  const already = rows.filter((r) => same(r[column], value)).length;
  const values = {};
  for (const r of rows) {
    const key = JSON.stringify(r[column] ?? null);
    values[key] = (values[key] || 0) + 1;
  }
  return { success: true, total: rows.length, already, will_change: rows.length - already, current_values: values };
}

async function bulkApply(admin, { column, value, company_ids, note }) {
  const rows = (await bulkTargets({ column, company_ids })).filter((r) => !same(r[column], value));
  if (!rows.length) return { success: true, changed: 0 };

  const ids = rows.map((r) => r.company_id);
  for (let i = 0; i < ids.length; i += 200) {
    await rest(`${BULK_TABLE}?company_id=in.(${ids.slice(i, i + 200).join(',')})`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ [column]: value, updated_at: new Date().toISOString() }),
    });
  }

  const before = Object.fromEntries(rows.map((r) => [r.company_id, r[column]]));
  await rest('admin_audit_log', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      admin_email: admin.email, action: 'bulk_update', target_table: BULK_TABLE, target_id: column,
      before_data: before, after_data: { column, value, changed: rows.length, scope: company_ids?.length ? 'selected' : 'all' },
      note: note || null,
    }),
  });
  return { success: true, changed: rows.length };
}

async function bulkUndo(admin, { log_id }) {
  if (!UUID_RE.test(String(log_id || ''))) throw new HttpError('Invalid entry');
  const { body } = await rest(`admin_audit_log?id=eq.${log_id}&action=eq.bulk_update&select=*`);
  const entry = body?.[0];
  if (!entry) throw new HttpError('Bulk change not found', 404);
  const column = entry.after_data?.column;
  const applied = entry.after_data?.value;
  const before = entry.before_data || {};
  const companyIds = Object.keys(before).filter((id) => UUID_RE.test(id));
  if (!column || !companyIds.length) throw new HttpError('Nothing to undo');

  // Only put back companies still holding the bulk value (later edits win).
  const current = await bulkTargets({ column, company_ids: companyIds });
  const toRestore = current.filter((r) => same(r[column], applied));
  const byValue = new Map();
  for (const r of toRestore) {
    const key = JSON.stringify(before[r.company_id] ?? null);
    if (!byValue.has(key)) byValue.set(key, []);
    byValue.get(key).push(r.company_id);
  }
  for (const [key, ids] of byValue) {
    for (let i = 0; i < ids.length; i += 200) {
      await rest(`${BULK_TABLE}?company_id=in.(${ids.slice(i, i + 200).join(',')})`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ [column]: JSON.parse(key), updated_at: new Date().toISOString() }),
      });
    }
  }
  await logAction(admin.email, {
    action: 'bulk_undo', table: BULK_TABLE, id: column,
    after: { undone_entry: log_id, restored: toRestore.length, skipped_changed_since: current.length - toRestore.length },
  });
  return { success: true, restored: toRestore.length, skipped: current.length - toRestore.length };
}

// ---- One invoice, everything needed to draw it as printed --------------------------

async function invoiceDocument({ id }) {
  if (!UUID_RE.test(String(id || ''))) throw new HttpError('Invalid invoice id');
  const { body } = await rest(`invoices?id=eq.${id}&select=*,customers(*),invoice_items(*,items(type))`);
  const invoice = body?.[0];
  if (!invoice) throw new HttpError('Invoice not found', 404);
  const [companyRes, settingsRes] = await Promise.all([
    rest(`companies?id=eq.${invoice.company_id}&select=company_name,gstin,pan,phone,email,address,city,state,pin_code,bank_name,bank_account_number,bank_ifsc,bank_branch,bank_account_type,upi_id,payment_qr_image,company_logo,esign_image,stamp_image`),
    rest(`company_settings?company_id=eq.${invoice.company_id}&select=taxpayer_type`),
  ]);
  return {
    success: true,
    invoice,
    company: companyRes.body?.[0] || null,
    taxpayer_type: settingsRes.body?.[0]?.taxpayer_type || 'regular',
  };
}

// ---- System health -----------------------------------------------------------------
//
// Each check returns { key, label, category, status: ok|degraded|down, latency_ms,
// message, details }. They run every 5 minutes from pg_cron (health_cron) and on
// demand from the panel (health_run). A check that fails on two runs in a row
// opens an incident and emails the admins; recovery closes it and emails again.

const CHECK_TIMEOUT_MS = 10_000;
const MONITORED_FUNCTIONS = [
  { name: 'mpin-signin', label: 'MPIN sign-in' },
  { name: 'send-password-reset', label: 'Password reset email' },
  { name: 'send-invoice-email', label: 'Invoice email' },
  { name: 'send-welcome-email', label: 'Welcome email' },
  { name: 'delete-account', label: 'Account deletion' },
  { name: 'send-appreciation-email', label: 'Appreciation email' },
];

async function timedFetch(url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  const started = Date.now();
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return { response, ms: Date.now() - started };
  } catch (error) {
    return { error: controller.signal.aborted ? `No answer within ${CHECK_TIMEOUT_MS / 1000} s` : String(error?.message || error), ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

const result = (key, label, category, status, message, extra = {}) => ({ key, label, category, status, message, latency_ms: null, details: null, ...extra });

async function checkDatabase() {
  const started = Date.now();
  let health;
  try {
    health = await rpc('admin_db_health');
  } catch (error) {
    const msg = String(error?.message || error);
    return [result('database', 'Database', 'Core', 'down', `Database not answering: ${msg}`, { latency_ms: Date.now() - started })];
  }
  const ms = Date.now() - started;
  const out = [];

  const usage = health.max_connections ? health.connections / health.max_connections : 0;
  let status = 'ok';
  const notes = [];
  if (ms > 3000) { status = 'degraded'; notes.push(`slow (${ms} ms)`); }
  if (usage > 0.85) { status = 'degraded'; notes.push(`connections ${health.connections}/${health.max_connections}`); }
  if (health.long_queries > 0) { status = 'degraded'; notes.push(`${health.long_queries} query running 5+ min`); }
  if (health.waiting_locks > 20) { status = 'degraded'; notes.push(`${health.waiting_locks} queries waiting on locks`); }
  const sizeMb = Math.round(Number(health.db_size_bytes || 0) / 1048576);
  out.push(result('database', 'Database', 'Core', status,
    notes.length ? notes.join(' · ') : `Healthy · ${sizeMb} MB · ${health.connections} connections`,
    { latency_ms: ms, details: { size_mb: sizeMb, connections: health.connections, max_connections: health.max_connections, cache_hit_ratio: health.cache_hit_ratio, long_queries: health.long_queries, waiting_locks: health.waiting_locks } }));

  const missingFns = health.missing_functions || [];
  const missingTriggers = health.missing_triggers || [];
  out.push(result('schema', 'Database functions', 'Core',
    missingFns.length || missingTriggers.length ? 'down' : 'ok',
    missingFns.length || missingTriggers.length
      ? `Missing: ${[...missingTriggers.map((t) => `trigger ${t}`), ...missingFns].join(', ')}. Re-run the SQL file that defines them.`
      : 'Every function and trigger the app needs is in place',
    { details: { missing_functions: missingFns, missing_triggers: missingTriggers } }));

  const orphans = Number(health.orphan_signups_24h || 0);
  const signups = Number(health.signups_24h || 0);
  out.push(result('signups', 'New signups', 'Core',
    orphans === 0 ? 'ok' : orphans >= 2 && orphans === signups ? 'down' : 'degraded',
    orphans === 0
      ? `${signups} signup${signups === 1 ? '' : 's'} in 24 h, all complete`
      : `${orphans} of ${signups} new login${signups === 1 ? '' : 's'} in 24 h have no company (signup half-failed). Run supabase_owner_profile_repair.sql.`,
    { details: { orphan_signups_24h: orphans, signups_24h: signups } }));

  out.push(result('monitor', 'Automatic checks', 'Monitoring',
    health.cron_job?.active ? 'ok' : 'degraded',
    health.cron_job?.active ? `Running on schedule (${health.cron_job.schedule})` : 'The 5-minute schedule is missing or paused. Run supabase_system_health.sql.'));
  return out;
}

async function checkAuth() {
  const { response, error, ms } = await timedFetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SERVICE_KEY } });
  if (error || !response.ok) {
    return result('auth', 'Sign-in service', 'Core', 'down', error || `Answered HTTP ${response.status}`, { latency_ms: ms });
  }
  return result('auth', 'Sign-in service', 'Core', ms > 3000 ? 'degraded' : 'ok', ms > 3000 ? `Slow (${ms} ms)` : 'Answering normally', { latency_ms: ms });
}

async function checkFunction({ name, label }) {
  const { response, error, ms } = await timedFetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: 'OPTIONS',
    headers: { apikey: SERVICE_KEY, Origin: PRODUCTION_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  const key = `fn:${name}`;
  if (error) return result(key, label, 'Server functions', 'down', error, { latency_ms: ms });
  if (response.status === 404) return result(key, label, 'Server functions', 'down', `Not deployed. Run: npx supabase functions deploy ${name} --no-verify-jwt`, { latency_ms: ms });
  if (response.status >= 500) {
    const body = (await response.text().catch(() => '')).slice(0, 200);
    return result(key, label, 'Server functions', 'down', `Failing to start (HTTP ${response.status}) ${body}`.trim(), { latency_ms: ms });
  }
  return result(key, label, 'Server functions', ms > 6000 ? 'degraded' : 'ok', ms > 6000 ? `Slow to start (${ms} ms)` : 'Deployed and answering', { latency_ms: ms });
}

async function checkEmail() {
  const key = Deno.env.get('RESEND_API_KEY');
  const sender = Deno.env.get('PASSWORD_RESET_FROM_EMAIL') || Deno.env.get('INVOICE_FROM_EMAIL');
  if (!key || !sender) {
    return result('email', 'Email sending (Resend)', 'Integrations', 'down', `Not configured: ${[!key && 'RESEND_API_KEY', !sender && 'sender address'].filter(Boolean).join(', ')}`);
  }
  const { response, error, ms } = await timedFetch('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${key}` } });
  if (error) return result('email', 'Email sending (Resend)', 'Integrations', 'down', `Resend not reachable: ${error}`, { latency_ms: ms });
  if (response.status === 401 || response.status === 403) {
    return result('email', 'Email sending (Resend)', 'Integrations', 'down', 'Resend rejected the API key. Create a new key and update RESEND_API_KEY.', { latency_ms: ms });
  }
  if (response.status === 429) return result('email', 'Email sending (Resend)', 'Integrations', 'ok', 'Reachable (rate-limited on this check)', { latency_ms: ms });
  if (!response.ok) return result('email', 'Email sending (Resend)', 'Integrations', 'degraded', `Resend answered HTTP ${response.status}`, { latency_ms: ms });

  const body = await response.json().catch(() => null);
  const senderDomain = String(sender).split('@')[1]?.toLowerCase();
  const domains = body?.data || [];
  const domain = domains.find((d) => senderDomain === d.name || senderDomain?.endsWith(`.${d.name}`));
  if (!domain) {
    return result('email', 'Email sending (Resend)', 'Integrations', 'down', `Sender domain ${senderDomain} is not added in Resend`, { latency_ms: ms });
  }
  if (domain.status !== 'verified') {
    return result('email', 'Email sending (Resend)', 'Integrations', 'down', `Domain ${domain.name} is "${domain.status}" in Resend: emails will not be delivered`, { latency_ms: ms });
  }
  return result('email', 'Email sending (Resend)', 'Integrations', 'ok', `Domain ${domain.name} verified`, { latency_ms: ms });
}

async function checkWebsite() {
  const { response, error, ms } = await timedFetch(`${PRODUCTION_ORIGIN}/`, { headers: { 'Cache-Control': 'no-cache' } });
  if (error || !response.ok) return result('website', 'Website (Vercel)', 'Delivery', 'down', error || `Answered HTTP ${response.status}`, { latency_ms: ms });
  return result('website', 'Website (Vercel)', 'Delivery', ms > 5000 ? 'degraded' : 'ok', ms > 5000 ? `Slow (${ms} ms)` : 'Online', { latency_ms: ms });
}

/** Most users reach Supabase through our own /api/sb proxy (ISPs block supabase.co). */
async function checkProxy() {
  const anon = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const { response, error, ms } = await timedFetch(`${PRODUCTION_ORIGIN}/api/sb/auth/v1/health`, { headers: { apikey: anon } });
  if (error || !response.ok) {
    return result('proxy', 'App connection route (/api/sb)', 'Delivery', 'down', `${error || `Answered HTTP ${response.status}`}. Users on blocked networks cannot sign in or save.`, { latency_ms: ms });
  }
  return result('proxy', 'App connection route (/api/sb)', 'Delivery', ms > 5000 ? 'degraded' : 'ok', ms > 5000 ? `Slow (${ms} ms)` : 'Working', { latency_ms: ms });
}

/** A burst of failed requests or crashes across many users means something is wrong for everyone. */
async function checkUserErrors() {
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  let rows = [];
  try {
    rows = (await rest(`client_errors?created_at=gte.${since}&select=kind,http_status,company_id&limit=5000`)).body || [];
  } catch {
    return result('user_errors', 'Errors users are hitting', 'Monitoring', 'ok', 'Error monitoring not set up yet');
  }
  const failing = rows.filter((r) => (r.kind === 'api' && Number(r.http_status) >= 500) || r.kind === 'network');
  const crashes = rows.filter((r) => r.kind === 'crash');
  const users = (list) => new Set(list.map((r) => r.company_id || 'anon')).size;
  const fu = users(failing);
  const cu = users(crashes);
  let status = 'ok';
  if ((failing.length >= 10 && fu >= 3) || (crashes.length >= 10 && cu >= 3)) status = 'degraded';
  if ((failing.length >= 40 && fu >= 10) || (crashes.length >= 40 && cu >= 10)) status = 'down';
  return result('user_errors', 'Errors users are hitting', 'Monitoring', status,
    status === 'ok'
      ? `${rows.length} error${rows.length === 1 ? '' : 's'} in the last 15 min (normal)`
      : `Spike: ${failing.length} failed requests (${fu} users) and ${crashes.length} crashes (${cu} users) in 15 min. See Live errors.`,
    { details: { last_15_min: rows.length, failed_requests: failing.length, failed_users: fu, crashes: crashes.length, crash_users: cu } });
}

async function settle(promise, key, label, category) {
  try {
    return await promise;
  } catch (error) {
    return result(key, label, category, 'down', `Check itself failed: ${String(error?.message || error)}`);
  }
}

async function alertAdmins(subject, lines) {
  try {
    const { body } = await rest('platform_admins?select=email');
    const to = (body || []).map((a) => a.email).filter(Boolean);
    if (!to.length) return;
    await sendEmail({
      to,
      subject,
      html: emailShell({
        heading: subject,
        preheader: lines[0],
        bodyHtml: paragraphsHtml(lines.join('\n\n')),
        button: { href: `${PRODUCTION_ORIGIN}/admin/health`, label: 'Open System health' },
      }),
      text: `${lines.join('\n\n')}\n\n${PRODUCTION_ORIGIN}/admin/health`,
    });
  } catch (error) {
    console.error('health alert email failed:', error);
  }
}

function minutesBetween(a, b) {
  return Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
}

async function runHealthChecks(source) {
  const runId = crypto.randomUUID();
  const nested = await Promise.all([
    settle(checkDatabase(), 'database', 'Database', 'Core'),
    settle(checkAuth(), 'auth', 'Sign-in service', 'Core'),
    ...MONITORED_FUNCTIONS.map((f) => settle(checkFunction(f), `fn:${f.name}`, f.label, 'Server functions')),
    settle(checkEmail(), 'email', 'Email sending (Resend)', 'Integrations'),
    settle(checkWebsite(), 'website', 'Website (Vercel)', 'Delivery'),
    settle(checkProxy(), 'proxy', 'App connection route (/api/sb)', 'Delivery'),
    settle(checkUserErrors(), 'user_errors', 'Errors users are hitting', 'Monitoring'),
  ]);
  const checks = nested.flat();
  const now = new Date().toISOString();

  // Previous result per check (within the last 15 min) decides whether a failure persisted.
  const previous = new Map();
  try {
    const { body } = await rest(
      `system_health_checks?created_at=gte.${new Date(Date.now() - 15 * 60_000).toISOString()}&select=check_key,status,created_at&order=created_at.desc&limit=500`,
    );
    for (const row of body || []) if (!previous.has(row.check_key)) previous.set(row.check_key, row.status);
  } catch { /* first run */ }

  await rest('system_health_checks', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify(checks.map((c) => ({
      run_id: runId, check_key: c.key, label: c.label, category: c.category, status: c.status,
      latency_ms: c.latency_ms, message: String(c.message || '').slice(0, 1000), details: c.details, source,
    }))),
  });

  const { body: openRows } = await rest('system_incidents?status=eq.open&select=*');
  const open = new Map((openRows || []).map((i) => [i.check_key, i]));

  for (const c of checks) {
    const incident = open.get(c.key);
    if (c.status === 'ok') {
      if (incident) {
        await rest(`system_incidents?id=eq.${incident.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'resolved', resolved_at: now, updated_at: now, last_message: c.message }),
        });
        await alertAdmins(`Recovered: ${c.label}`, [
          `${c.label} is working again after about ${minutesBetween(incident.started_at, now)} minutes.`,
          `Last problem: ${incident.last_message || incident.title}`,
        ]);
      }
      continue;
    }
    if (incident) {
      await rest(`system_incidents?id=eq.${incident.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          last_message: c.message, updated_at: now,
          severity: incident.severity === 'down' || c.status === 'down' ? 'down' : 'degraded',
        }),
      });
      continue;
    }
    // Open only when it failed last time too (filters one-off blips), except a
    // missing database function, which never fixes itself.
    const persisted = previous.has(c.key) ? previous.get(c.key) !== 'ok' : false;
    if (!persisted && c.key !== 'schema') continue;
    try {
      await rest('system_incidents', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ check_key: c.key, title: `${c.label}: ${c.status === 'down' ? 'not working' : 'degraded'}`, severity: c.status, last_message: c.message }),
      });
      await alertAdmins(`${c.status === 'down' ? 'Down' : 'Degraded'}: ${c.label}`, [
        `${c.label} is ${c.status === 'down' ? 'NOT WORKING' : 'degraded'} since about ${new Date(now).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`,
        String(c.message || ''),
        'You will get another email when it recovers.',
      ]);
    } catch (error) {
      // The unique index stops a second open incident if two runs overlap.
      console.warn('incident insert skipped:', error?.message || error);
    }
  }

  // Housekeeping: keep a week of check history.
  if (source === 'cron') {
    await rest(`system_health_checks?created_at=lt.${new Date(Date.now() - 7 * 86400_000).toISOString()}`, {
      method: 'DELETE', headers: { Prefer: 'return=minimal' },
    }).catch(() => null);
  }

  return checks;
}

async function healthCron(payload) {
  const token = String(payload.token || '');
  const { body } = await rest('system_monitor_config?id=eq.1&select=cron_token');
  const expected = body?.[0]?.cron_token || '';
  if (expected.length < 24 || token.length !== expected.length) throw new HttpError('Forbidden', 403);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  if (diff !== 0) throw new HttpError('Forbidden', 403);
  const checks = await runHealthChecks('cron');
  return { success: true, checks: checks.length, problems: checks.filter((c) => c.status !== 'ok').length };
}

async function healthRun(admin) {
  const checks = await runHealthChecks('manual');
  return { success: true, checks };
}

async function healthStatus() {
  return { success: true, health: await rpc('admin_health_overview') };
}

/** Cheap: for the sidebar badge and the Overview card header. */
async function healthBrief() {
  const [{ body: incidents }, { body: last }] = await Promise.all([
    rest('system_incidents?status=eq.open&select=severity,title,started_at&order=started_at.desc'),
    rest('system_health_checks?select=created_at&order=created_at.desc&limit=1'),
  ]);
  return {
    success: true,
    open_incidents: incidents || [],
    worst: (incidents || []).some((i) => i.severity === 'down') ? 'down' : (incidents || []).length ? 'degraded' : 'ok',
    last_run_at: last?.[0]?.created_at || null,
  };
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ success: false, error: 'Server is not configured' }, 500);

  let payload = {};
  try { payload = await req.json(); } catch { return json({ success: false, error: 'Invalid JSON body' }, 400); }
  const action = String(payload.action || '');

  try {
    if (action === 'request_admin_password_link') {
      return json(await requestAdminPasswordLink(payload));
    }
    if (action === 'health_cron') {
      // Called by pg_cron every 5 minutes with the token from system_monitor_config.
      return json(await healthCron(payload));
    }

    const admin = await requireAdmin(req);

    switch (action) {
      case 'whoami':              return json({ success: true, email: admin.email });
      case 'overview':            return json(await overview());
      case 'list_users':          return json(await listUsers());
      case 'user_detail':         return json(await userDetail(payload));
      case 'list_records':        return json(await listRecords(payload));
      case 'update_record':       return json(await updateRecord(admin, payload));
      case 'delete_record':       return json(await deleteRecord(admin, payload));
      case 'set_suspended':       return json(await setSuspended(admin, payload));
      case 'send_user_reset':     return json(await sendUserReset(admin, payload));
      case 'set_user_password':   return json(await setUserPassword(admin, payload));
      case 'set_login_email':     return json(await setLoginEmail(admin, payload));
      case 'confirm_email':       return json(await confirmEmail(admin, payload));
      case 'mpin':                return json(await mpinAction(admin, payload));
      case 'delete_account':      return json(await deleteAccount(admin, payload));
      case 'list_features':       return json(await listFeatures());
      case 'set_feature':         return json(await setFeature(admin, payload));
      case 'list_announcements':  return json(await listAnnouncements());
      case 'save_announcement':   return json(await saveAnnouncement(admin, payload));
      case 'delete_announcement': return json(await deleteAnnouncement(admin, payload));
      case 'appreciation':        return json(await appreciation(admin, payload));
      case 'broadcast_email':     return json(await broadcastEmail(admin, payload));
      case 'audit_log':           return json(await auditLog(payload));
      case 'errors_summary':      return json(await errorsSummary());
      case 'error_groups':        return json(await errorGroups(payload));
      case 'error_events':        return json(await errorEvents(payload));
      case 'set_error_status':    return json(await setErrorStatus(admin, payload));
      case 'purge_errors':        return json(await purgeErrors(admin, payload));
      case 'assist_user':         return json(await assistUser(admin, payload));
      case 'table_columns':       return json(await tableColumns());
      case 'bulk_preview':        return json(await bulkPreview(payload));
      case 'bulk_apply':          return json(await bulkApply(admin, payload));
      case 'bulk_undo':           return json(await bulkUndo(admin, payload));
      case 'health_run':          return json(await healthRun(admin));
      case 'health_status':       return json(await healthStatus());
      case 'health_brief':        return json(await healthBrief());
      case 'invoice_document':    return json(await invoiceDocument(payload));
      default:                    return json({ success: false, error: `Unknown action "${action}"` }, 400);
    }
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) console.error(`admin-api ${action}:`, error);
    // 200 so supabase-js hands the body to the panel instead of a generic error.
    return json({ success: false, status, error: String(error?.message || error) });
  }
});
