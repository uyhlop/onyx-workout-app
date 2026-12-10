-- Onyx: workouts imported from Apple Health / logged via assistants, with
-- sync bookkeeping. Idempotent; never drops user data.
--
-- Conventions
-- * Every user-owned table has user_id + RLS restricted to auth.uid().
-- * Missing metrics are NULL. Nothing is estimated, except avg pace, which is
--   derived only when the source gave both distance and active duration
--   (pace_derived = true marks it).
-- * Functions named onyx_* take an explicit user id and are callable only by
--   service_role (the Onyx API, after it has authenticated the caller).
--   Wrappers without the prefix use auth.uid() for signed-in app users.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables
create table if not exists public.workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  external_id text check (external_id is null or char_length(external_id) between 1 and 200),
  source text not null check (source in ('apple_health', 'health_export', 'chatgpt', 'mcp', 'manual', 'onyx_app')),
  source_name text check (source_name is null or char_length(source_name) <= 120),
  workout_type text not null check (workout_type in (
    'running', 'treadmill_running', 'cycling', 'stairmaster', 'walking', 'elliptical', 'strength_training', 'recovery', 'other')),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  timezone text check (timezone is null or char_length(timezone) <= 64),
  active_duration_s integer check (active_duration_s is null or active_duration_s between 0 and 172800),
  distance_mi numeric(9, 3) check (distance_mi is null or distance_mi between 0 and 1000),
  avg_pace_s_per_mi numeric(8, 1) check (avg_pace_s_per_mi is null or avg_pace_s_per_mi between 60 and 7200),
  pace_derived boolean not null default false,
  avg_hr smallint check (avg_hr is null or avg_hr between 25 and 250),
  max_hr smallint check (max_hr is null or max_hr between 25 and 250),
  energy_kcal numeric(7, 1) check (energy_kcal is null or energy_kcal between 0 and 20000),
  elevation_gain_ft numeric(8, 1) check (elevation_gain_ft is null or elevation_gain_ft between 0 and 60000),
  cadence numeric(6, 1) check (cadence is null or cadence between 0 and 400),
  cadence_unit text check (cadence_unit is null or cadence_unit in ('spm', 'rpm')),
  hr_zones jsonb check (hr_zones is null or (jsonb_typeof(hr_zones) = 'array' and jsonb_array_length(hr_zones) <= 10)),
  details jsonb check (details is null or (jsonb_typeof(details) = 'object' and pg_column_size(details) < 65536)),
  notes text check (notes is null or char_length(notes) <= 2000),
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workouts_time_order check (ended_at >= started_at and ended_at - started_at <= interval '48 hours'),
  constraint workouts_hr_order check (max_hr is null or avg_hr is null or max_hr >= avg_hr),
  constraint workouts_duration_fits check (active_duration_s is null or active_duration_s <= extract(epoch from ended_at - started_at) + 60)
);

create unique index if not exists workouts_external_unique on public.workouts (user_id, source, external_id) where external_id is not null;
create index if not exists workouts_user_started on public.workouts (user_id, started_at desc);

create table if not exists public.health_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  metric text not null check (metric in ('vo2max', 'resting_hr')),
  value numeric(7, 2) not null check (value > 0 and value < 1000),
  unit text not null check (unit in ('ml/kg/min', 'bpm')),
  measured_at timestamptz not null,
  source text not null check (source in ('apple_health', 'health_export', 'chatgpt', 'mcp', 'manual')),
  source_name text check (source_name is null or char_length(source_name) <= 120),
  created_at timestamptz not null default now(),
  unique (user_id, metric, source, measured_at)
);
create index if not exists health_metrics_user on public.health_metrics (user_id, metric, measured_at desc);

-- A device or assistant that sends data (iPhone companion, ChatGPT, ...).
create table if not exists public.sync_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('apple_health_ios', 'assistant', 'health_export')),
  label text not null check (char_length(label) between 1 and 120),
  client_id text check (client_id is null or char_length(client_id) <= 300),
  created_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  revoked_at timestamptz,
  unique (user_id, kind, label)
);

-- One row per import request. Errors never contain health values.
create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.sync_connections(id) on delete set null,
  source text not null,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  status text not null check (status in ('success', 'partial', 'failed')),
  received integer not null default 0,
  inserted integer not null default 0,
  updated integer not null default 0,
  duplicates integer not null default 0,
  rejected integer not null default 0,
  errors jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
create index if not exists sync_runs_user on public.sync_runs (user_id, created_at desc);

-- Fixed-window rate limiting for the API (service_role only).
create table if not exists public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);

-- ---------------------------------------------------------------- RLS
alter table public.workouts enable row level security;
alter table public.health_metrics enable row level security;
alter table public.sync_connections enable row level security;
alter table public.sync_runs enable row level security;
alter table public.rate_limits enable row level security; -- no policies: service_role only

do $$
declare t text;
begin
  foreach t in array array['workouts', 'health_metrics', 'sync_connections', 'sync_runs'] loop
    execute format('drop policy if exists "own select" on public.%I', t);
    execute format('drop policy if exists "own insert" on public.%I', t);
    execute format('drop policy if exists "own update" on public.%I', t);
    execute format('drop policy if exists "own delete" on public.%I', t);
    execute format('create policy "own select" on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "own delete" on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- App users may edit only notes and labels directly; all other writes go
-- through validated functions.
create policy "own update" on public.workouts for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant update (notes) on public.workouts to authenticated;
create policy "own update" on public.sync_connections for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant update (revoked_at, label) on public.sync_connections to authenticated;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.onyx_touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists workouts_touch on public.workouts;
create trigger workouts_touch before update on public.workouts for each row execute function public.onyx_touch_updated_at();

-- ---------------------------------------------------------------- validation
-- Returns NULL when the workout is valid, otherwise a short message naming
-- the field (never echoing values).
create or replace function public.onyx_workout_error(w jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  s timestamptz; e timestamptz; num_fields text[] := array['active_duration_s','distance_mi','avg_pace_s_per_mi','avg_hr','max_hr','energy_kcal','elevation_gain_ft','cadence'];
  f text;
begin
  if jsonb_typeof(w) <> 'object' then return 'workout must be an object'; end if;
  if not (w ? 'workout_type') or not (w->>'workout_type' = any (array['running','treadmill_running','cycling','stairmaster','walking','elliptical','strength_training','recovery','other'])) then
    return 'workout_type is missing or unsupported';
  end if;
  begin
    s := (w->>'started_at')::timestamptz; e := (w->>'ended_at')::timestamptz;
  exception when others then return 'started_at/ended_at must be ISO 8601 timestamps with a time zone'; end;
  if s is null or e is null then return 'started_at and ended_at are required'; end if;
  if (w->>'started_at') !~ '(Z|[+-]\d\d:?\d\d)$' or (w->>'ended_at') !~ '(Z|[+-]\d\d:?\d\d)$' then
    return 'timestamps must include a UTC offset (e.g. Z or -05:00)';
  end if;
  if e < s then return 'ended_at is before started_at'; end if;
  if e - s > interval '48 hours' then return 'workout longer than 48 hours'; end if;
  foreach f in array num_fields loop
    if w ? f and jsonb_typeof(w->f) not in ('number', 'null') then return f || ' must be a number or null'; end if;
  end loop;
  if (w->>'active_duration_s')::numeric > extract(epoch from e - s) + 60 then return 'active_duration_s exceeds the workout window'; end if;
  if (w->>'distance_mi')::numeric < 0 or (w->>'distance_mi')::numeric > 1000 then return 'distance_mi out of range'; end if;
  if (w->>'avg_hr')::numeric not between 25 and 250 or (w->>'max_hr')::numeric not between 25 and 250 then return 'heart rate out of range'; end if;
  if (w->>'max_hr')::numeric < (w->>'avg_hr')::numeric then return 'max_hr below avg_hr'; end if;
  if (w->>'energy_kcal')::numeric not between 0 and 20000 then return 'energy_kcal out of range'; end if;
  if (w->>'elevation_gain_ft')::numeric not between 0 and 60000 then return 'elevation_gain_ft out of range'; end if;
  if (w->>'avg_pace_s_per_mi')::numeric not between 60 and 7200 then return 'avg_pace_s_per_mi out of range'; end if;
  if (w->>'cadence')::numeric not between 0 and 400 then return 'cadence out of range'; end if;
  if w ? 'cadence_unit' and w->>'cadence_unit' is not null and w->>'cadence_unit' not in ('spm', 'rpm') then return 'cadence_unit must be spm or rpm'; end if;
  if w ? 'hr_zones' and jsonb_typeof(w->'hr_zones') not in ('array', 'null') then return 'hr_zones must be an array'; end if;
  if w ? 'details' and jsonb_typeof(w->'details') not in ('object', 'null') then return 'details must be an object'; end if;
  if char_length(coalesce(w->>'notes', '')) > 2000 then return 'notes longer than 2000 characters'; end if;
  if char_length(coalesce(w->>'external_id', '')) > 200 then return 'external_id longer than 200 characters'; end if;
  return null;
end $$;

-- ---------------------------------------------------------------- import
create or replace function public.onyx_import_workouts(
  p_user uuid, p_source text, p_idempotency_key text, p_workouts jsonb,
  p_connection uuid default null, p_now timestamptz default now()
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prior public.sync_runs;
  w jsonb; i int := 0; err text;
  ins int := 0; upd int := 0; dup int := 0; rej int := 0;
  errs jsonb := '[]'::jsonb;
  existing public.workouts;
  s timestamptz; e timestamptz; dur int; dist numeric; pace numeric; derived boolean;
  result jsonb; v_status text;
begin
  if p_user is null then raise exception 'user required'; end if;
  if p_source not in ('apple_health', 'health_export', 'chatgpt', 'mcp', 'manual', 'onyx_app') then raise exception 'unsupported source'; end if;
  if jsonb_typeof(p_workouts) <> 'array' then raise exception 'workouts must be an array'; end if;
  if jsonb_array_length(p_workouts) > 500 then raise exception 'at most 500 workouts per request'; end if;

  -- Replay of the same request: return the original outcome, change nothing.
  select * into prior from public.sync_runs where user_id = p_user and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('replayed', true, 'run_id', prior.id, 'status', prior.status, 'received', prior.received,
      'inserted', prior.inserted, 'updated', prior.updated, 'duplicates', prior.duplicates, 'rejected', prior.rejected, 'errors', prior.errors);
  end if;

  for w in select value from jsonb_array_elements(p_workouts) loop
    err := public.onyx_workout_error(w);
    if err is null and (w->>'started_at')::timestamptz > p_now + interval '10 minutes' then err := 'workout starts in the future'; end if;
    if err is not null then
      rej := rej + 1;
      if jsonb_array_length(errs) < 50 then errs := errs || jsonb_build_object('index', i, 'message', err); end if;
      i := i + 1; continue;
    end if;

    s := (w->>'started_at')::timestamptz; e := (w->>'ended_at')::timestamptz;
    dur := round((w->>'active_duration_s')::numeric)::int;
    dist := (w->>'distance_mi')::numeric;
    pace := (w->>'avg_pace_s_per_mi')::numeric; derived := false;
    if pace is null and dist > 0.05 and dur > 0 and (dur / dist) between 60 and 7200 then
      pace := round(dur / dist, 1); derived := true;
    end if;

    existing := null;
    if nullif(w->>'external_id', '') is not null then
      select * into existing from public.workouts
        where user_id = p_user and source = p_source and external_id = w->>'external_id';
    end if;
    if existing.id is null then
      -- Same session already stored from any source (e.g. logged by voice, then synced from the Watch).
      select * into existing from public.workouts
        where user_id = p_user and workout_type = w->>'workout_type'
          and abs(extract(epoch from started_at - s)) <= 90 and abs(extract(epoch from ended_at - e)) <= 90
        order by abs(extract(epoch from started_at - s)) limit 1;
      if existing.id is not null and (existing.source <> p_source or existing.external_id is distinct from nullif(w->>'external_id', '')) then
        dup := dup + 1; i := i + 1; continue;
      end if;
    end if;

    if existing.id is null then
      insert into public.workouts (user_id, external_id, source, source_name, workout_type, started_at, ended_at, timezone,
        active_duration_s, distance_mi, avg_pace_s_per_mi, pace_derived, avg_hr, max_hr, energy_kcal, elevation_gain_ft,
        cadence, cadence_unit, hr_zones, details, notes, synced_at)
      values (p_user, nullif(w->>'external_id', ''), p_source, left(w->>'source_name', 120), w->>'workout_type', s, e, left(w->>'timezone', 64),
        dur, dist, pace, derived, round((w->>'avg_hr')::numeric)::smallint, round((w->>'max_hr')::numeric)::smallint,
        (w->>'energy_kcal')::numeric, (w->>'elevation_gain_ft')::numeric, (w->>'cadence')::numeric, w->>'cadence_unit',
        case when jsonb_typeof(w->'hr_zones') = 'array' then w->'hr_zones' end,
        case when jsonb_typeof(w->'details') = 'object' then w->'details' end, w->>'notes', p_now);
      ins := ins + 1;
    elsif (existing.started_at, existing.ended_at, existing.workout_type, existing.active_duration_s, existing.distance_mi,
           existing.avg_hr, existing.max_hr, existing.energy_kcal, existing.elevation_gain_ft, existing.cadence)
          is not distinct from
          (s, e, w->>'workout_type', dur, dist, round((w->>'avg_hr')::numeric)::smallint, round((w->>'max_hr')::numeric)::smallint,
           (w->>'energy_kcal')::numeric, (w->>'elevation_gain_ft')::numeric, (w->>'cadence')::numeric) then
      dup := dup + 1;
    else
      -- Source corrected the record (e.g. Health recalculated it): update in place.
      update public.workouts set workout_type = w->>'workout_type', started_at = s, ended_at = e,
        timezone = coalesce(left(w->>'timezone', 64), timezone), active_duration_s = dur, distance_mi = dist,
        avg_pace_s_per_mi = pace, pace_derived = derived, avg_hr = round((w->>'avg_hr')::numeric)::smallint,
        max_hr = round((w->>'max_hr')::numeric)::smallint, energy_kcal = (w->>'energy_kcal')::numeric,
        elevation_gain_ft = (w->>'elevation_gain_ft')::numeric, cadence = (w->>'cadence')::numeric, cadence_unit = w->>'cadence_unit',
        hr_zones = case when jsonb_typeof(w->'hr_zones') = 'array' then w->'hr_zones' end,
        details = case when jsonb_typeof(w->'details') = 'object' then w->'details' else details end,
        source_name = coalesce(left(w->>'source_name', 120), source_name), synced_at = p_now
      where id = existing.id;
      upd := upd + 1;
    end if;
    i := i + 1;
  end loop;

  v_status := case when rej = 0 then 'success' when rej = i then 'failed' else 'partial' end;
  insert into public.sync_runs (user_id, connection_id, source, idempotency_key, status, received, inserted, updated, duplicates, rejected, errors)
    values (p_user, p_connection, p_source, p_idempotency_key, v_status, i, ins, upd, dup, rej, errs)
    returning jsonb_build_object('replayed', false, 'run_id', sync_runs.id, 'status', sync_runs.status, 'received', sync_runs.received, 'inserted', sync_runs.inserted,
      'updated', sync_runs.updated, 'duplicates', sync_runs.duplicates, 'rejected', sync_runs.rejected, 'errors', sync_runs.errors) into result;
  if p_connection is not null then
    update public.sync_connections set last_attempt_at = p_now,
      last_success_at = case when v_status <> 'failed' then p_now else last_success_at end,
      last_error = case when v_status = 'failed' then 'all records rejected' when v_status = 'partial' then 'some records rejected' end
    where id = p_connection and user_id = p_user;
  end if;
  return result;
end $$;

-- Signed-in app users (manual entry, Apple Health export files).
create or replace function public.import_workouts(p_source text, p_idempotency_key text, p_workouts jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_source not in ('manual', 'health_export') then raise exception 'source not allowed from the app'; end if;
  return public.onyx_import_workouts(auth.uid(), p_source, p_idempotency_key, p_workouts);
end $$;

create or replace function public.onyx_import_metrics(p_user uuid, p_source text, p_metrics jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m jsonb; ins int := 0; rej int := 0;
begin
  if jsonb_typeof(p_metrics) <> 'array' or jsonb_array_length(p_metrics) > 1000 then raise exception 'metrics must be an array of at most 1000'; end if;
  for m in select value from jsonb_array_elements(p_metrics) loop
    begin
      insert into public.health_metrics (user_id, metric, value, unit, measured_at, source, source_name)
      values (p_user, m->>'metric', (m->>'value')::numeric, m->>'unit', (m->>'measured_at')::timestamptz, p_source, left(m->>'source_name', 120))
      on conflict (user_id, metric, source, measured_at) do nothing;
      if found then ins := ins + 1; end if;
    exception when others then rej := rej + 1;
    end;
  end loop;
  return jsonb_build_object('inserted', ins, 'rejected', rej);
end $$;

-- ---------------------------------------------------------------- reads
create or replace function public.onyx_list_workouts(
  p_user uuid, p_from timestamptz default null, p_to timestamptz default null, p_type text default null, p_limit int default 50
) returns setof public.workouts
language sql stable security definer set search_path = '' as $$
  select * from public.workouts
  where user_id = p_user and (p_from is null or started_at >= p_from) and (p_to is null or started_at < p_to)
    and (p_type is null or workout_type = p_type)
  order by started_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

create or replace function public.onyx_get_workout(p_user uuid, p_id uuid) returns setof public.workouts
language sql stable security definer set search_path = '' as $$
  select * from public.workouts where user_id = p_user and id = p_id
$$;

create or replace function public.onyx_update_workout(p_user uuid, p_id uuid, p_patch jsonb) returns setof public.workouts
language plpgsql security definer set search_path = '' as $$
declare cur public.workouts; merged jsonb; err text;
  allowed text[] := array['workout_type','started_at','ended_at','active_duration_s','distance_mi','avg_pace_s_per_mi','avg_hr','max_hr',
    'energy_kcal','elevation_gain_ft','cadence','cadence_unit','hr_zones','details','notes','timezone'];
  k text;
begin
  select * into cur from public.workouts where user_id = p_user and id = p_id;
  if not found then return; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any (allowed)) then raise exception 'field % cannot be changed', k; end if;
  end loop;
  merged := (to_jsonb(cur) - 'id' - 'user_id') || p_patch;
  merged := merged || jsonb_build_object('started_at', to_char((merged->>'started_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                                         'ended_at', to_char((merged->>'ended_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  err := public.onyx_workout_error(merged);
  if err is not null then raise exception 'invalid workout: %', err; end if;
  return query update public.workouts set
    workout_type = merged->>'workout_type', started_at = (merged->>'started_at')::timestamptz, ended_at = (merged->>'ended_at')::timestamptz,
    active_duration_s = round((merged->>'active_duration_s')::numeric)::int, distance_mi = (merged->>'distance_mi')::numeric,
    avg_pace_s_per_mi = (merged->>'avg_pace_s_per_mi')::numeric,
    pace_derived = case when p_patch ? 'avg_pace_s_per_mi' then false else pace_derived end,
    avg_hr = round((merged->>'avg_hr')::numeric)::smallint, max_hr = round((merged->>'max_hr')::numeric)::smallint,
    energy_kcal = (merged->>'energy_kcal')::numeric, elevation_gain_ft = (merged->>'elevation_gain_ft')::numeric,
    cadence = (merged->>'cadence')::numeric, cadence_unit = merged->>'cadence_unit',
    hr_zones = case when jsonb_typeof(merged->'hr_zones') = 'array' then merged->'hr_zones' end,
    details = case when jsonb_typeof(merged->'details') = 'object' then merged->'details' end,
    notes = merged->>'notes', timezone = merged->>'timezone'
  where id = p_id and user_id = p_user returning *;
end $$;

create or replace function public.onyx_delete_workout(p_user uuid, p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.workouts where user_id = p_user and id = p_id;
  return found;
end $$;

-- Weekly totals in the user's time zone (weeks start Monday).
create or replace function public.onyx_weekly_summary(p_user uuid, p_tz text default 'UTC', p_weeks int default 4, p_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare tz text := coalesce(nullif(p_tz, ''), 'UTC'); first_week date; out jsonb;
begin
  perform now() at time zone tz; -- raises on an unknown zone
  first_week := (date_trunc('week', p_now at time zone tz) - make_interval(weeks => greatest(least(coalesce(p_weeks, 4), 52), 1) - 1))::date;
  select coalesce(jsonb_agg(row_to_json(x) order by x.week_start), '[]'::jsonb) into out from (
    select wk::date as week_start,
      count(w.id) as workouts,
      count(w.id) filter (where w.workout_type not in ('strength_training', 'recovery')) as cardio_sessions,
      round(coalesce(sum(coalesce(w.active_duration_s, extract(epoch from w.ended_at - w.started_at))) filter (where w.workout_type not in ('strength_training', 'recovery')), 0) / 60.0, 1) as cardio_minutes,
      round(coalesce(sum(w.distance_mi) filter (where w.workout_type in ('running', 'treadmill_running')), 0), 2) as running_miles,
      round(sum(w.energy_kcal), 0) as energy_kcal,
      count(w.id) filter (where w.energy_kcal is null) as sessions_without_energy,
      count(w.id) filter (where w.workout_type = 'strength_training') as strength_sessions
    from generate_series(first_week, (p_now at time zone tz)::date, interval '1 week') wk
    left join public.workouts w on w.user_id = p_user
      and (w.started_at at time zone tz) >= wk and (w.started_at at time zone tz) < wk + interval '1 week'
    group by wk
  ) x;
  return jsonb_build_object('timezone', tz, 'weeks', out);
end $$;

-- Per-session cardio metrics for trend charts.
create or replace function public.onyx_cardio_progress(p_user uuid, p_type text default null, p_days int default 90, p_tz text default 'UTC', p_now timestamptz default now())
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'date', (started_at at time zone coalesce(nullif(p_tz, ''), 'UTC'))::date, 'workout_type', workout_type,
        'distance_mi', distance_mi, 'active_duration_s', active_duration_s, 'avg_pace_s_per_mi', avg_pace_s_per_mi,
        'pace_derived', pace_derived, 'avg_hr', avg_hr, 'max_hr', max_hr, 'energy_kcal', energy_kcal, 'source', source) order by started_at)
      from public.workouts where user_id = p_user and started_at >= p_now - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 3650))
        and workout_type not in ('strength_training', 'recovery') and (p_type is null or workout_type = p_type)), '[]'::jsonb),
    'vo2max', coalesce((select jsonb_agg(jsonb_build_object('date', (measured_at at time zone coalesce(nullif(p_tz, ''), 'UTC'))::date, 'value', value, 'source', source) order by measured_at)
      from public.health_metrics where user_id = p_user and metric = 'vo2max'
        and measured_at >= p_now - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 3650))), '[]'::jsonb))
$$;

-- Strength sessions from the app document plus stored workouts.
create or replace function public.onyx_training_history(p_user uuid, p_days int default 30, p_now timestamptz default now())
returns jsonb language sql stable security definer set search_path = '' as $$
  with since as (select p_now - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 3650)) as t),
  app_sessions as (
    select jsonb_build_object(
      'kind', 'onyx_strength_session', 'name', s->>'dayName',
      'started_at', to_timestamp((s->>'startedAt')::numeric / 1000), 'ended_at', to_timestamp(nullif(s->>'endedAt', '')::numeric / 1000),
      'exercises', (select count(*) from jsonb_array_elements(s->'exercises')),
      'working_sets', (select count(*) from jsonb_array_elements(s->'exercises') e, jsonb_array_elements(e->'sets') st
                       where coalesce((st->>'done')::boolean, false) and st->>'kind' <> 'warmup')) as item,
      to_timestamp((s->>'startedAt')::numeric / 1000) as at
    from public.app_data d, jsonb_array_elements(coalesce(d.data->'sessions', '[]'::jsonb)) s, since
    where d.user_id = p_user and to_timestamp((s->>'startedAt')::numeric / 1000) >= since.t
  ),
  stored as (
    select jsonb_build_object('kind', 'workout', 'id', id, 'workout_type', workout_type, 'started_at', started_at, 'ended_at', ended_at,
      'active_duration_s', active_duration_s, 'distance_mi', distance_mi, 'energy_kcal', energy_kcal, 'source', source) as item, started_at as at
    from public.workouts, since where user_id = p_user and started_at >= since.t
  )
  select jsonb_build_object('items', coalesce(jsonb_agg(item order by at desc), '[]'::jsonb))
  from (select * from app_sessions union all select * from stored) all_items
$$;

create or replace function public.onyx_sync_status(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'connections', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'label', label, 'last_attempt_at', last_attempt_at,
        'last_success_at', last_success_at, 'last_error', last_error, 'revoked', revoked_at is not null) order by created_at)
      from public.sync_connections where user_id = p_user), '[]'::jsonb),
    'recent_runs', coalesce((select jsonb_agg(r order by r.created_at desc) from (
        select id, source, status, received, inserted, updated, duplicates, rejected, errors, created_at
        from public.sync_runs where user_id = p_user order by created_at desc limit 10) r), '[]'::jsonb),
    'last_workout_synced_at', (select max(synced_at) from public.workouts where user_id = p_user),
    'workout_count', (select count(*) from public.workouts where user_id = p_user))
$$;

create or replace function public.onyx_upsert_connection(p_user uuid, p_kind text, p_label text, p_client_id text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  insert into public.sync_connections (user_id, kind, label, client_id) values (p_user, p_kind, left(p_label, 120), p_client_id)
  on conflict (user_id, kind, label) do update set client_id = coalesce(excluded.client_id, sync_connections.client_id)
  returning id into cid;
  return cid;
end $$;

create or replace function public.onyx_connection_revoked(p_user uuid, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select revoked_at is not null from public.sync_connections where id = p_id and user_id = p_user), true)
$$;

create or replace function public.onyx_rate_limit(p_key text, p_limit int, p_window_s int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare ws timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s); c int;
begin
  insert into public.rate_limits (key, window_start, count) values (p_key, ws, 1)
  on conflict (key, window_start) do update set count = rate_limits.count + 1 returning count into c;
  if random() < 0.01 then delete from public.rate_limits where window_start < now() - interval '1 day'; end if;
  return c <= p_limit;
end $$;

-- Signed-in users: wipe all health data (workouts, metrics, sync history, connections).
create or replace function public.delete_my_health_data() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); n int;
begin
  if uid is null then raise exception 'not signed in'; end if;
  delete from public.workouts where user_id = uid; get diagnostics n = row_count;
  delete from public.health_metrics where user_id = uid;
  delete from public.sync_runs where user_id = uid;
  delete from public.sync_connections where user_id = uid;
  return jsonb_build_object('workouts_deleted', n);
end $$;

-- Signed-in wrappers for the dashboard.
create or replace function public.my_weekly_summary(p_tz text default 'UTC', p_weeks int default 8) returns jsonb
language sql stable security definer set search_path = '' as $$ select public.onyx_weekly_summary(auth.uid(), p_tz, p_weeks) $$;
create or replace function public.my_cardio_progress(p_days int default 90, p_tz text default 'UTC') returns jsonb
language sql stable security definer set search_path = '' as $$ select public.onyx_cardio_progress(auth.uid(), null, p_days, p_tz) $$;
create or replace function public.my_sync_status() returns jsonb
language sql stable security definer set search_path = '' as $$ select public.onyx_sync_status(auth.uid()) $$;

-- ---------------------------------------------------------------- privileges
do $$
declare f text;
begin
  -- Service-only functions: never executable by app users or anonymous callers.
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'onyx\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('import_workouts', 'delete_my_health_data', 'my_weekly_summary', 'my_cardio_progress', 'my_sync_status') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

grant select, insert, update, delete on public.workouts, public.health_metrics, public.sync_connections, public.sync_runs, public.rate_limits to service_role;

do $$ begin
  alter publication supabase_realtime add table public.workouts;
exception when duplicate_object then null; when undefined_object then null; end $$;
