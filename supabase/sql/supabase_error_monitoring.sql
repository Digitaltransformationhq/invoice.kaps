-- =============================================================================
-- Live error monitoring + bulk changes for the admin panel
-- =============================================================================
-- Run once in the Supabase SQL Editor, AFTER supabase_admin_panel.sql.
-- Safe to re-run.
--
-- What this adds:
--   public.client_errors           one row per error a user hit in the app
--   public.error_issue_status      open / resolved / ignored per kind of error
--   public.log_client_error(jsonb) what the app calls to report an error (anon + authenticated)
--   public.admin_error_summary()   numbers + latest errors for the Overview card (service_role)
--   public.admin_error_groups(...) errors grouped into issues for the Errors page (service_role)
--   public.admin_table_columns(t)  column list for Bulk changes                    (service_role)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Storage
-- ---------------------------------------------------------------------------

create table if not exists public.client_errors (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  fingerprint  text not null,
  kind         text not null check (kind in ('crash', 'api', 'shown', 'network')),
  message      text not null,
  detail       text,
  page         text,
  request      text,
  http_status  integer,
  company_id   uuid references public.companies(id) on delete cascade,
  auth_user_id uuid,
  auditor_id   uuid,
  user_email   text,
  user_role    text,
  platform     text,
  user_agent   text,
  app_build    text,
  breadcrumbs  jsonb
);

create index if not exists idx_client_errors_created     on public.client_errors(created_at desc);
create index if not exists idx_client_errors_fingerprint on public.client_errors(fingerprint, created_at desc);
create index if not exists idx_client_errors_company     on public.client_errors(company_id, created_at desc);

alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon, authenticated;

create table if not exists public.error_issue_status (
  fingerprint  text primary key,
  status       text not null default 'open' check (status in ('open', 'resolved', 'ignored')),
  note         text,
  ignored_hits integer not null default 0,
  updated_by   text,
  updated_at   timestamptz not null default now()
);

alter table public.error_issue_status enable row level security;
revoke all on public.error_issue_status from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Reporting from the app
-- ---------------------------------------------------------------------------
-- Who the user is comes from the session (owners) — never from the payload —
-- except auditors, who have no Supabase session; their claimed auditor/company
-- pair is only kept if it really exists.

create or replace function public.log_client_error(p_event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_company     uuid;
  v_email       text;
  v_role        text;
  v_auditor     uuid;
  v_kind        text := coalesce(p_event->>'kind', 'shown');
  v_message     text := left(coalesce(nullif(trim(p_event->>'message'), ''), 'Unknown error'), 1000);
  v_request     text := left(p_event->>'request', 300);
  v_fingerprint text;
  v_status      text;
  v_recent      integer;
begin
  if v_kind not in ('crash', 'api', 'shown', 'network') then
    v_kind := 'shown';
  end if;

  if v_uid is not null then
    select u.company_id, u.email, 'owner'
      into v_company, v_email, v_role
      from public.app_users u
     where u.auth_user_id = v_uid
     limit 1;
  elsif (p_event->>'auditor_id') ~* '^[0-9a-f-]{36}$' then
    select a.company_id, a.email, 'auditor', a.id
      into v_company, v_email, v_role, v_auditor
      from public.auditors a
     where a.id = (p_event->>'auditor_id')::uuid
     limit 1;
  end if;

  -- Same error = same message shape (ids and numbers stripped) + same endpoint.
  v_fingerprint := md5(
    v_kind || '|' ||
    regexp_replace(regexp_replace(lower(v_message),
      '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'g'),
      '[0-9]+', '#', 'g') || '|' ||
    coalesce(regexp_replace(regexp_replace(lower(split_part(v_request, '?', 1)),
      '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'g'),
      '[0-9]+', '#', 'g'), '')
  );

  -- Flood control: one user (or one anonymous visitor) cannot write more than
  -- 5 copies of the same error or 40 errors in total per minute.
  select count(*) into v_recent
    from public.client_errors e
   where e.created_at > now() - interval '1 minute'
     and e.fingerprint = v_fingerprint
     and e.company_id is not distinct from v_company;
  if v_recent >= 5 then
    return jsonb_build_object('success', true, 'skipped', 'repeat');
  end if;

  select count(*) into v_recent
    from public.client_errors e
   where e.created_at > now() - interval '1 minute'
     and e.company_id is not distinct from v_company;
  if v_recent >= (case when v_company is null then 200 else 40 end) then
    return jsonb_build_object('success', true, 'skipped', 'rate');
  end if;

  select s.status into v_status from public.error_issue_status s where s.fingerprint = v_fingerprint;
  if v_status = 'ignored' then
    update public.error_issue_status set ignored_hits = ignored_hits + 1 where fingerprint = v_fingerprint;
    return jsonb_build_object('success', true, 'skipped', 'ignored');
  end if;
  if v_status = 'resolved' then
    -- It came back after being marked fixed: reopen it.
    update public.error_issue_status
       set status = 'open', note = coalesce(note || ' · ', '') || 'reopened: happened again', updated_at = now(), updated_by = 'system'
     where fingerprint = v_fingerprint;
  end if;

  insert into public.client_errors (
    fingerprint, kind, message, detail, page, request, http_status,
    company_id, auth_user_id, auditor_id, user_email, user_role,
    platform, user_agent, app_build, breadcrumbs
  ) values (
    v_fingerprint, v_kind, v_message,
    left(p_event->>'detail', 8000),
    left(p_event->>'page', 300),
    v_request,
    case when (p_event->>'http_status') ~ '^[0-9]{1,3}$' then (p_event->>'http_status')::integer end,
    v_company, v_uid, v_auditor, v_email, v_role,
    left(p_event->>'platform', 40),
    left(p_event->>'user_agent', 400),
    left(p_event->>'app_build', 40),
    case when length(coalesce(p_event->'breadcrumbs', 'null'::jsonb)::text) <= 4000 then p_event->'breadcrumbs' end
  );

  -- Light housekeeping: keep 60 days.
  if random() < 0.01 then
    delete from public.client_errors where created_at < now() - interval '60 days';
  end if;

  return jsonb_build_object('success', true);
end;
$$;

revoke all on function public.log_client_error(jsonb) from public;
grant execute on function public.log_client_error(jsonb) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Admin reads (service_role only)
-- ---------------------------------------------------------------------------

create or replace function public.admin_error_summary()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with visible as (
    select e.*
      from public.client_errors e
      left join public.error_issue_status s on s.fingerprint = e.fingerprint
     where coalesce(s.status, 'open') = 'open'
  )
  select jsonb_build_object(
    'last_hour',      (select count(*) from visible where created_at > now() - interval '1 hour'),
    'last_24h',       (select count(*) from visible where created_at > now() - interval '24 hours'),
    'crashes_24h',    (select count(*) from visible where kind = 'crash' and created_at > now() - interval '24 hours'),
    'open_issues',    (select count(distinct fingerprint) from visible where created_at > now() - interval '7 days'),
    'users_affected_24h', (select count(distinct coalesce(company_id::text, auth_user_id::text, 'anon')) from visible
                             where created_at > now() - interval '24 hours'),
    'hourly', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'hour', h.hour,
               'count', (select count(*) from visible v where v.created_at >= h.hour and v.created_at < h.hour + interval '1 hour')
             ) order by h.hour), '[]'::jsonb)
        from generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') as h(hour)
    ),
    'latest', (
      select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb)
        from (
          select v.id, v.created_at, v.kind, v.message, v.fingerprint, v.page, v.request, v.http_status,
                 v.company_id, c.company_name, v.user_email, v.user_role, v.platform
            from visible v
            left join public.companies c on c.id = v.company_id
           order by v.created_at desc
           limit 8
        ) x
    )
  );
$$;

revoke all on function public.admin_error_summary() from public, anon, authenticated;
grant execute on function public.admin_error_summary() to service_role;

create or replace function public.admin_error_groups(
  p_since   timestamptz default now() - interval '7 days',
  p_status  text default 'open',
  p_kind    text default null,
  p_company uuid default null,
  p_search  text default null,
  p_limit   integer default 200
)
returns table (
  fingerprint     text,
  kind            text,
  message         text,
  events          bigint,
  users_affected  bigint,
  companies       bigint,
  first_seen      timestamptz,
  last_seen       timestamptz,
  status          text,
  note            text,
  last_page       text,
  last_request    text,
  last_http       integer,
  sample_company  text
)
language sql
stable
security definer
set search_path = public
as $$
  with filtered as (
    select e.*
      from public.client_errors e
     where e.created_at >= p_since
       and (p_kind is null or e.kind = p_kind)
       and (p_company is null or e.company_id = p_company)
       and (p_search is null or e.message ilike '%' || p_search || '%'
            or e.user_email ilike '%' || p_search || '%'
            or e.page ilike '%' || p_search || '%')
  ),
  grouped as (
    select f.fingerprint,
           count(*) as events,
           count(distinct coalesce(f.company_id::text, f.auth_user_id::text, 'anon')) as users_affected,
           count(distinct f.company_id) as companies,
           min(f.created_at) as first_seen,
           max(f.created_at) as last_seen
      from filtered f
     group by f.fingerprint
  )
  select g.fingerprint, l.kind, l.message, g.events, g.users_affected, g.companies, g.first_seen, g.last_seen,
         coalesce(s.status, 'open'), s.note, l.page, l.request, l.http_status, c.company_name
    from grouped g
    join lateral (
      select f.* from filtered f where f.fingerprint = g.fingerprint order by f.created_at desc limit 1
    ) l on true
    left join public.error_issue_status s on s.fingerprint = g.fingerprint
    left join public.companies c on c.id = l.company_id
   where p_status is null or p_status = 'all' or coalesce(s.status, 'open') = p_status
   order by g.last_seen desc
   limit greatest(1, least(p_limit, 500));
$$;

revoke all on function public.admin_error_groups(timestamptz, text, text, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.admin_error_groups(timestamptz, text, text, uuid, text, integer) to service_role;

-- Columns of a table, for the Bulk changes page (only tables it allows).
create or replace function public.admin_table_columns(p_table text)
returns table (column_name text, data_type text, is_nullable boolean, column_default text)
language sql
stable
security definer
set search_path = public
as $$
  select c.column_name::text, c.data_type::text, c.is_nullable = 'YES', c.column_default::text
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name = p_table
     and p_table in ('company_settings')
   order by c.ordinal_position;
$$;

revoke all on function public.admin_table_columns(text) from public, anon, authenticated;
grant execute on function public.admin_table_columns(text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Check
-- ---------------------------------------------------------------------------

select public.log_client_error(jsonb_build_object(
  'kind', 'shown', 'message', 'Error monitoring installed (test event — mark it resolved)', 'page', '/setup'
)) as test_event;
