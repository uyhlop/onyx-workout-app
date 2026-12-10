-- Strava sync (optional; the API leaves it off until STRAVA_* env vars are set).
--
-- Backward compatible: widens two check constraints and the import whitelist,
-- adds service-role-only tables. Nothing existing is rewritten or deleted.
--
-- Tokens never reach the browser. They are stored AES-256-GCM encrypted by the
-- API (key ONYX_TOKEN_KEY lives only in the API's environment), and the tables
-- below have RLS on with no policies, so only service_role can read them.

-- ---------------------------------------------------------------- sources
alter table public.workouts drop constraint if exists workouts_source_check;
alter table public.workouts add constraint workouts_source_check
  check (source in ('apple_health', 'health_export', 'chatgpt', 'mcp', 'manual', 'onyx_app', 'strava'));

alter table public.sync_connections drop constraint if exists sync_connections_kind_check;
alter table public.sync_connections add constraint sync_connections_kind_check
  check (kind in ('apple_health_ios', 'assistant', 'health_export', 'strava'));

-- Add 'strava' to the import whitelist without restating the whole function.
do $$
declare
  sig regprocedure := 'public.onyx_import_workouts(uuid,text,text,jsonb,uuid,timestamptz)'::regprocedure;
  def text := pg_get_functiondef(sig);
  old text := $q$'manual', 'onyx_app') then raise exception 'unsupported source'$q$;
  new text := $q$'manual', 'onyx_app', 'strava') then raise exception 'unsupported source'$q$;
begin
  if position(new in def) > 0 then return; end if; -- already applied
  if position(old in def) = 0 then raise exception 'onyx_import_workouts whitelist not found; update this migration'; end if;
  execute replace(def, old, new);
end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.strava_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  athlete_id bigint not null unique,
  scope text not null check (char_length(scope) <= 200),
  access_token_enc text not null check (char_length(access_token_enc) <= 1000),
  refresh_token_enc text not null check (char_length(refresh_token_enc) <= 1000),
  expires_at timestamptz not null,
  connection_id uuid references public.sync_connections(id) on delete set null,
  -- start time of the newest activity imported; the next sync asks Strava for activities after it (minus a day).
  newest_activity_at timestamptz,
  last_sync_at timestamptz,
  needs_reauth boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Single-use nonces (Strava OAuth state).
create table if not exists public.used_nonces (
  nonce_hash text primary key check (char_length(nonce_hash) = 64),
  expires_at timestamptz not null
);

alter table public.strava_accounts enable row level security;
alter table public.used_nonces enable row level security;
revoke all on public.strava_accounts, public.used_nonces from public, anon, authenticated;
grant select, insert, update, delete on public.strava_accounts, public.used_nonces to service_role;

drop trigger if exists strava_accounts_touch on public.strava_accounts;
create trigger strava_accounts_touch before update on public.strava_accounts
  for each row execute function public.onyx_touch_updated_at();

-- ---------------------------------------------------------------- functions (service_role only)
create or replace function public.onyx_consume_nonce(p_hash text, p_ttl_s int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.used_nonces where expires_at < now();
  insert into public.used_nonces (nonce_hash, expires_at) values (p_hash, now() + make_interval(secs => p_ttl_s))
    on conflict (nonce_hash) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- Connect (or reconnect) Strava. One Strava athlete can belong to one Onyx account.
create or replace function public.onyx_strava_save(
  p_user uuid, p_athlete bigint, p_scope text, p_access text, p_refresh text, p_expires timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  if exists (select 1 from public.strava_accounts where athlete_id = p_athlete and user_id <> p_user) then
    return jsonb_build_object('error', 'athlete_taken');
  end if;
  cid := public.onyx_upsert_connection(p_user, 'strava', 'Strava');
  update public.sync_connections set revoked_at = null where id = cid;
  insert into public.strava_accounts (user_id, athlete_id, scope, access_token_enc, refresh_token_enc, expires_at, connection_id)
    values (p_user, p_athlete, p_scope, p_access, p_refresh, p_expires, cid)
  on conflict (user_id) do update set athlete_id = excluded.athlete_id, scope = excluded.scope,
    access_token_enc = excluded.access_token_enc, refresh_token_enc = excluded.refresh_token_enc,
    expires_at = excluded.expires_at, connection_id = excluded.connection_id, needs_reauth = false,
    -- A different Strava athlete on the same Onyx account starts a fresh backfill.
    newest_activity_at = case when strava_accounts.athlete_id = excluded.athlete_id then strava_accounts.newest_activity_at end;
  return jsonb_build_object('connection_id', cid);
end $$;

create or replace function public.onyx_strava_get(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(a) from public.strava_accounts a where user_id = p_user
$$;

create or replace function public.onyx_strava_by_athlete(p_athlete bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(a) from public.strava_accounts a where athlete_id = p_athlete
$$;

-- Compare-and-set on the stored refresh token, so two concurrent refreshes
-- cannot overwrite each other's rotated token. Returns false if someone else won.
create or replace function public.onyx_strava_set_tokens(
  p_user uuid, p_expected_refresh text, p_access text, p_refresh text, p_expires timestamptz
) returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.strava_accounts set access_token_enc = p_access, refresh_token_enc = p_refresh, expires_at = p_expires, needs_reauth = false
    where user_id = p_user and refresh_token_enc = p_expected_refresh;
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function public.onyx_strava_mark(
  p_user uuid, p_newest timestamptz default null, p_synced_at timestamptz default null, p_needs_reauth boolean default null, p_error text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  update public.strava_accounts set
    newest_activity_at = greatest(newest_activity_at, p_newest),
    last_sync_at = coalesce(p_synced_at, last_sync_at),
    needs_reauth = coalesce(p_needs_reauth, needs_reauth)
  where user_id = p_user returning connection_id into cid;
  if cid is not null and (p_synced_at is not null or p_error is not null) then
    update public.sync_connections set last_attempt_at = now(),
      last_success_at = case when p_error is null then now() else last_success_at end,
      last_error = left(p_error, 300)
    where id = cid;
  end if;
end $$;

-- Disconnect: forget tokens, mark the connection revoked, optionally delete imported Strava workouts.
create or replace function public.onyx_strava_disconnect(p_user uuid, p_delete_data boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n int := 0;
begin
  delete from public.strava_accounts where user_id = p_user;
  update public.sync_connections set revoked_at = now() where user_id = p_user and kind = 'strava' and revoked_at is null;
  if p_delete_data then
    delete from public.workouts where user_id = p_user and source = 'strava';
    get diagnostics n = row_count;
  end if;
  return jsonb_build_object('workouts_deleted', n);
end $$;

create or replace function public.onyx_delete_source_workout(p_user uuid, p_source text, p_external_id text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.workouts where user_id = p_user and source = p_source and external_id = p_external_id;
  get diagnostics n = row_count;
  return n > 0;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'onyx_consume_nonce(text,int)',
    'onyx_strava_save(uuid,bigint,text,text,text,timestamptz)',
    'onyx_strava_get(uuid)',
    'onyx_strava_by_athlete(bigint)',
    'onyx_strava_set_tokens(uuid,text,text,text,timestamptz)',
    'onyx_strava_mark(uuid,timestamptz,timestamptz,boolean,text)',
    'onyx_strava_disconnect(uuid,boolean)',
    'onyx_delete_source_workout(uuid,text,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- "Delete my health data" also forgets Strava tokens (the API cannot be called
-- from SQL to revoke at Strava; webhooks for an unknown athlete are ignored).
create or replace function public.delete_my_health_data() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); n int; t int;
begin
  if uid is null then raise exception 'not signed in'; end if;
  delete from public.workouts where user_id = uid; get diagnostics n = row_count;
  delete from public.health_metrics where user_id = uid;
  delete from public.sync_runs where user_id = uid;
  delete from public.strava_accounts where user_id = uid;
  delete from public.sync_connections where user_id = uid;
  update public.oauth_tokens set revoked_at = now() where user_id = uid and revoked_at is null; get diagnostics t = row_count;
  delete from public.oauth_codes where user_id = uid;
  return jsonb_build_object('workouts_deleted', n, 'tokens_revoked', t);
end $$;

revoke all on function public.delete_my_health_data() from public, anon;
grant execute on function public.delete_my_health_data() to authenticated;
