-- =============================================================================
-- Platform admin panel (/admin)
-- =============================================================================
-- Run once in the Supabase SQL Editor. Safe to re-run.
--
-- What this adds:
--   public.platform_admins          who may open /admin (only the owner of the platform)
--   public.admin_audit_log          every change made from the admin panel, with old/new values
--   public.feature_flags            platform-wide on/off switch per module
--   public.company_feature_overrides per-company override of a switch
--   public.announcements            banners shown inside the app
--   public.admin_overview()         platform numbers for the Overview page   (service_role only)
--   public.admin_company_stats()    per-company counts for the Users page     (service_role only)
--   public.get_feature_flags(uuid)  what the app reads to show/hide modules   (anon + authenticated)
--   public.get_active_announcements(uuid)  banners for one company            (anon + authenticated)
--
-- All admin reads and writes go through the admin-api Edge Function, which
-- checks the caller is in platform_admins and then uses the service role. The
-- tables below have RLS on and NO policies, so the browser can never touch
-- them directly.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Admins
-- ---------------------------------------------------------------------------

create table if not exists public.platform_admins (
  email      text primary key,
  created_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;

insert into public.platform_admins (email)
values ('digitaltransformationhq@gmail.com')
on conflict (email) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Audit log of admin actions
-- ---------------------------------------------------------------------------

create table if not exists public.admin_audit_log (
  id           uuid primary key default gen_random_uuid(),
  admin_email  text not null,
  action       text not null,
  target_table text,
  target_id    text,
  company_id   uuid,
  before_data  jsonb,
  after_data   jsonb,
  note         text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_admin_audit_log_created on public.admin_audit_log(created_at desc);
create index if not exists idx_admin_audit_log_company on public.admin_audit_log(company_id, created_at desc);

alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Feature switches
-- ---------------------------------------------------------------------------
-- feature_key matches the permission names the app already uses for modules
-- (quotations, delivery-challans, credit-notes, …). A module with no row is ON.

create table if not exists public.feature_flags (
  feature_key text primary key,
  enabled     boolean not null default true,
  description text,
  updated_at  timestamptz not null default now()
);

create table if not exists public.company_feature_overrides (
  company_id  uuid not null references public.companies(id) on delete cascade,
  feature_key text not null,
  enabled     boolean not null,
  updated_at  timestamptz not null default now(),
  primary key (company_id, feature_key)
);

alter table public.feature_flags enable row level security;
alter table public.company_feature_overrides enable row level security;
revoke all on public.feature_flags from anon, authenticated;
revoke all on public.company_feature_overrides from anon, authenticated;

insert into public.feature_flags (feature_key, enabled, description) values
  ('customers',         true, 'Customers'),
  ('items',             true, 'Items & Services'),
  ('invoices',          true, 'Tax Invoices / Bills of Supply'),
  ('quotations',        true, 'Estimates & Quotations'),
  ('delivery-challans', true, 'Delivery Challans'),
  ('credit-notes',      true, 'Credit / Debit Notes'),
  ('receipts',          true, 'Receipts'),
  ('outstanding',       true, 'Outstanding'),
  ('reports',           true, 'Reports & GSTR-1'),
  ('auditor-management',true, 'Auditor Management')
on conflict (feature_key) do nothing;

-- The app's view: { "quotations": true, "delivery-challans": false, … }
-- Company override wins over the platform-wide value. Callable before sign-in
-- (auditors have no Supabase session), and reveals nothing but on/off flags.
create or replace function public.get_feature_flags(p_company_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(f.feature_key, coalesce(o.enabled, f.enabled)), '{}'::jsonb)
  from public.feature_flags f
  left join public.company_feature_overrides o
    on o.feature_key = f.feature_key
   and o.company_id = p_company_id;
$$;

revoke all on function public.get_feature_flags(uuid) from public;
grant execute on function public.get_feature_flags(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Announcements (in-app banners)
-- ---------------------------------------------------------------------------

create table if not exists public.announcements (
  id         uuid primary key default gen_random_uuid(),
  message    text not null,
  level      text not null default 'info' check (level in ('info', 'success', 'warning', 'critical')),
  link_url   text,
  link_label text,
  company_id uuid references public.companies(id) on delete cascade, -- null = everyone
  is_active  boolean not null default true,
  starts_at  timestamptz not null default now(),
  ends_at    timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.announcements enable row level security;
revoke all on public.announcements from anon, authenticated;

create or replace function public.get_active_announcements(p_company_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'message', a.message, 'level', a.level,
           'link_url', a.link_url, 'link_label', a.link_label
         ) order by a.created_at desc), '[]'::jsonb)
  from public.announcements a
  where a.is_active
    and a.starts_at <= now()
    and (a.ends_at is null or a.ends_at > now())
    and (a.company_id is null or a.company_id = p_company_id);
$$;

revoke all on function public.get_active_announcements(uuid) from public;
grant execute on function public.get_active_announcements(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Numbers for the admin panel (service_role only)
-- ---------------------------------------------------------------------------

create or replace function public.admin_overview()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'companies',         (select count(*) from public.companies),
    'active_companies',  (select count(*) from public.companies where is_active),
    'auditors',          (select count(*) from public.auditors),
    'customers',         (select count(*) from public.customers),
    'items',             (select count(*) from public.items),
    'quotations',        (select count(*) from public.quotations),
    'invoices',          (select count(*) from public.invoices),
    'issued_invoices',   (select count(*) from public.invoices where status not in ('draft', 'cancelled')),
    'billed_total',      (select coalesce(sum(total_amount), 0) from public.invoices where status not in ('draft', 'cancelled')),
    'billed_this_month', (select coalesce(sum(total_amount), 0) from public.invoices
                           where status not in ('draft', 'cancelled')
                             and invoice_date >= date_trunc('month', current_date)),
    'invoices_7d',       (select count(*) from public.invoices where created_at >= now() - interval '7 days'),
    'signups_7d',        (select count(*) from public.companies where created_at >= now() - interval '7 days'),
    'signups_30d',       (select count(*) from public.companies where created_at >= now() - interval '30 days'),
    'active_companies_7d', (select count(distinct company_id) from public.invoices where created_at >= now() - interval '7 days'),
    'active_logins_7d',  (select count(*) from auth.users where last_sign_in_at >= now() - interval '7 days'),
    'daily', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'day', d.day::date,
               'signups', (select count(*) from public.companies c
                            where c.created_at >= d.day and c.created_at < d.day + interval '1 day'),
               'invoices', (select count(*) from public.invoices i
                             where i.created_at >= d.day and i.created_at < d.day + interval '1 day')
             ) order by d.day), '[]'::jsonb)
      from generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') as d(day)
    )
  );
$$;

revoke all on function public.admin_overview() from public, anon, authenticated;
grant execute on function public.admin_overview() to service_role;

create or replace function public.admin_company_stats()
returns table (
  company_id      uuid,
  invoices        bigint,
  issued_invoices bigint,
  billed_total    numeric,
  last_invoice_at timestamptz,
  customers       bigint,
  items           bigint,
  quotations      bigint,
  auditors        bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id,
    (select count(*) from public.invoices i where i.company_id = c.id),
    (select count(*) from public.invoices i where i.company_id = c.id and i.status not in ('draft', 'cancelled')),
    (select coalesce(sum(i.total_amount), 0) from public.invoices i
      where i.company_id = c.id and i.status not in ('draft', 'cancelled')),
    (select max(i.created_at) from public.invoices i where i.company_id = c.id),
    (select count(*) from public.customers cu where cu.company_id = c.id),
    (select count(*) from public.items it where it.company_id = c.id),
    (select count(*) from public.quotations q where q.company_id = c.id),
    (select count(*) from public.auditors a where a.company_id = c.id)
  from public.companies c;
$$;

revoke all on function public.admin_company_stats() from public, anon, authenticated;
grant execute on function public.admin_company_stats() to service_role;

-- ---------------------------------------------------------------------------
-- 6. Check
-- ---------------------------------------------------------------------------

select
  (select count(*) from public.platform_admins)  as admins,
  (select count(*) from public.feature_flags)    as feature_flags,
  public.get_feature_flags(null)                 as flags_now;
