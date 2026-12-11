-- =============================================================================
-- System health monitoring for the admin panel (/admin → System health)
-- =============================================================================
-- Run once in the Supabase SQL Editor, AFTER supabase_admin_panel.sql and
-- supabase_error_monitoring.sql. Safe to re-run.
--
-- What this adds:
--   public.system_health_checks   result of every check, every run (kept 7 days)
--   public.system_incidents       a fault that lasted, from start to recovery
--   public.system_monitor_config  the private token the scheduler uses
--   public.admin_db_health()      database self-check (service_role only)
--   a pg_cron job that asks the admin-api function to run all checks every
--   5 minutes (through pg_net), so faults are caught even when nobody has the
--   admin panel open, and you are emailed when something breaks or recovers.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- 1. Storage
-- ---------------------------------------------------------------------------

create table if not exists public.system_health_checks (
  id          bigserial primary key,
  run_id      uuid not null,
  created_at  timestamptz not null default now(),
  check_key   text not null,
  label       text not null,
  category    text not null,
  status      text not null check (status in ('ok', 'degraded', 'down')),
  latency_ms  integer,
  message     text,
  details     jsonb,
  source      text not null default 'cron' check (source in ('cron', 'manual'))
);

create index if not exists idx_health_checks_created on public.system_health_checks(created_at desc);
create index if not exists idx_health_checks_key     on public.system_health_checks(check_key, created_at desc);

alter table public.system_health_checks enable row level security;
revoke all on public.system_health_checks from anon, authenticated;

create table if not exists public.system_incidents (
  id           uuid primary key default gen_random_uuid(),
  check_key    text not null,
  title        text not null,
  severity     text not null check (severity in ('degraded', 'down')),
  status       text not null default 'open' check (status in ('open', 'resolved')),
  last_message text,
  started_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  updated_at   timestamptz not null default now()
);

create index if not exists idx_incidents_open on public.system_incidents(status, started_at desc);
create unique index if not exists uniq_open_incident_per_check
  on public.system_incidents(check_key) where status = 'open';

alter table public.system_incidents enable row level security;
revoke all on public.system_incidents from anon, authenticated;

create table if not exists public.system_monitor_config (
  id         integer primary key default 1 check (id = 1),
  cron_token text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  created_at timestamptz not null default now()
);

insert into public.system_monitor_config (id) values (1) on conflict (id) do nothing;

alter table public.system_monitor_config enable row level security;
revoke all on public.system_monitor_config from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Database self-check
-- ---------------------------------------------------------------------------
-- Besides load, this checks that the database still has every function and
-- trigger the app depends on. Re-running an old SQL file has dropped them
-- before; without on_auth_user_created, for example, every signup half-fails.

create or replace function public.admin_db_health()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'db_size_bytes',   pg_database_size(current_database()),
    'connections',     (select count(*) from pg_stat_activity),
    'max_connections', current_setting('max_connections')::integer,
    'long_queries',    (select count(*) from pg_stat_activity
                         where state = 'active'
                           and pid <> pg_backend_pid()
                           and query_start < now() - interval '5 minutes'
                           and backend_type = 'client backend'),
    'waiting_locks',   (select count(*) from pg_locks where not granted),
    'cache_hit_ratio', (select round(sum(blks_hit) * 100.0 / nullif(sum(blks_hit) + sum(blks_read), 0), 2)
                          from pg_stat_database where datname = current_database()),
    'missing_functions', (
      select coalesce(jsonb_agg(f order by f), '[]'::jsonb)
        from unnest(array[
          'get_current_profile', 'get_company_settings', 'save_company_settings',
          'mpin_status', 'set_user_mpin', 'clear_user_mpin', 'password_reset_gate',
          'verify_auditor_login', 'verify_auditor_login_by_id', 'refresh_auditor_session', 'auditor_list_companies',
          'get_auditor_profile', 'create_auditor', 'update_auditor', 'delete_auditor', 'auditor_data_request',
          'get_feature_flags', 'get_active_announcements', 'log_client_error'
        ]) as f
       where not exists (
         select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = f
       )
    ),
    'missing_triggers', (
      select coalesce(jsonb_agg(t order by t), '[]'::jsonb)
        from unnest(array['on_auth_user_created']) as t
       where not exists (
         select 1 from pg_trigger tg
          where tg.tgrelid = 'auth.users'::regclass and tg.tgname = t and not tg.tgisinternal
       )
    ),
    -- Logins created in the last 24 h that never got a company: signup is broken.
    'orphan_signups_24h', (
      select count(*) from auth.users u
       where u.created_at > now() - interval '24 hours'
         and not exists (select 1 from public.app_users a where a.auth_user_id = u.id)
         and lower(coalesce(u.email, '')) not in (select email from public.platform_admins)
    ),
    'signups_24h', (select count(*) from auth.users where created_at > now() - interval '24 hours'),
    'cron_job', (select jsonb_build_object('active', j.active, 'schedule', j.schedule)
                   from cron.job j where j.jobname = 'system-health-check' limit 1)
  );
$$;

revoke all on function public.admin_db_health() from public, anon, authenticated;
grant execute on function public.admin_db_health() to service_role;

-- What the System health page shows: each check's latest result, its uptime
-- over 24 h and its last 48 results, plus incidents.
create or replace function public.admin_health_overview()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with latest as (
    select distinct on (c.check_key) c.*
      from public.system_health_checks c
     where c.created_at > now() - interval '2 days'
     order by c.check_key, c.created_at desc
  ),
  day as (
    select c.check_key, c.status, c.created_at, c.latency_ms,
           row_number() over (partition by c.check_key order by c.created_at desc) as rn
      from public.system_health_checks c
     where c.created_at > now() - interval '24 hours'
  ),
  stats as (
    select d.check_key,
           round(100.0 * count(*) filter (where d.status = 'ok') / nullif(count(*), 0), 2) as uptime,
           jsonb_agg(jsonb_build_object('s', d.status, 't', d.created_at, 'ms', d.latency_ms) order by d.created_at)
             filter (where d.rn <= 48) as history
      from day d
     group by d.check_key
  )
  select jsonb_build_object(
    'checks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'check_key', l.check_key, 'label', l.label, 'category', l.category, 'status', l.status,
               'latency_ms', l.latency_ms, 'message', l.message, 'details', l.details,
               'checked_at', l.created_at, 'uptime_24h', s.uptime, 'history', coalesce(s.history, '[]'::jsonb)
             ) order by l.category, l.label)
        from latest l left join stats s on s.check_key = l.check_key
    ), '[]'::jsonb),
    'last_run_at',  (select max(created_at) from public.system_health_checks),
    'last_cron_at', (select max(created_at) from public.system_health_checks where source = 'cron'),
    'open_incidents', coalesce((
      select jsonb_agg(to_jsonb(i) order by i.started_at desc) from public.system_incidents i where i.status = 'open'
    ), '[]'::jsonb),
    'recent_incidents', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.started_at desc)
        from (select * from public.system_incidents where status = 'resolved' order by started_at desc limit 20) r
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_health_overview() from public, anon, authenticated;
grant execute on function public.admin_health_overview() to service_role;

-- ---------------------------------------------------------------------------
-- 3. Every 5 minutes: ask admin-api to run all checks
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from cron.job where jobname = 'system-health-check') then
    perform cron.unschedule('system-health-check');
  end if;
end $$;

select cron.schedule(
  'system-health-check',
  '*/5 * * * *',
  $job$
    select net.http_post(
      url := 'https://ynqncdczpumsenjhcmxk.supabase.co/functions/v1/admin-api',
      body := jsonb_build_object(
        'action', 'health_cron',
        'token', (select cron_token from public.system_monitor_config where id = 1)
      ),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 60000
    );
  $job$
);

-- ---------------------------------------------------------------------------
-- 4. Check
-- ---------------------------------------------------------------------------

select
  (select jobname || ' · ' || schedule from cron.job where jobname = 'system-health-check') as scheduled_job,
  public.admin_db_health() -> 'missing_functions' as missing_functions,
  public.admin_db_health() -> 'missing_triggers'  as missing_triggers;
