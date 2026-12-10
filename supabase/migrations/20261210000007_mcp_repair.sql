-- MCP connection repair. Backward compatible: replaces functions, adds
-- functions and one trigger. No table changes, no data rewritten.

-- 1. Always issue a refresh token with an authorization code.
--    MCP clients (ChatGPT included) request the scopes advertised in the 401
--    challenge, which never includes offline_access, so gating refresh tokens on
--    it left connections with a 1-hour token and no way to renew it.
--    Refresh tokens still rotate, are single-use, and reuse revokes the grant.
create or replace function public.onyx_oauth_exchange_code(
  p_code_hash text, p_client_id text, p_redirect_uri text, p_verifier text,
  p_access_hash text, p_access_ttl_s int, p_refresh_hash text, p_refresh_ttl_s int
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.oauth_codes; fam uuid := gen_random_uuid(); cname text;
begin
  select * into c from public.oauth_codes where code_hash = p_code_hash for update;
  if not found then return jsonb_build_object('error', 'invalid_grant'); end if;
  if c.used_at is not null then
    -- A code used twice: someone may have intercepted it. Revoke what it produced (RFC 9700 §4.2.4 / OAuth 2.1 §4.1.3).
    update public.oauth_tokens set revoked_at = now() where family = c.family and revoked_at is null;
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  update public.oauth_codes set used_at = now(), family = fam where code_hash = p_code_hash;
  if c.expires_at < now() or c.client_id <> p_client_id or c.redirect_uri <> p_redirect_uri then
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  if p_verifier is null or p_verifier !~ '^[A-Za-z0-9._~-]{43,128}$' or public.onyx_pkce_s256(p_verifier) <> c.code_challenge then
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  perform public.onyx_oauth_issue(fam, c.client_id, c.user_id, c.scope, c.resource, p_access_hash, p_access_ttl_s, p_refresh_hash, p_refresh_ttl_s);
  select client_name into cname from public.oauth_clients where client_id = c.client_id;
  perform public.onyx_upsert_connection(c.user_id, 'assistant', cname, c.client_id);
  return jsonb_build_object('user_id', c.user_id, 'scope', c.scope, 'resource', c.resource, 'refresh', p_refresh_hash is not null);
end $$;

-- 2. Read the user's app document (strength sessions, program, settings,
--    app-logged cardio) and their email for the profile tool. data is null
--    until the app has synced once.
create or replace function public.onyx_app_data(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('data', a.data, 'email', u.email)
  from auth.users u left join public.app_data a on a.user_id = u.id
  where u.id = p_user
$$;

-- 3. Append one finished strength session to the app document.
--    The session id is derived by the caller from the idempotency key, so a retry is a no-op.
--    changed_at is left alone: arrays merge by id on every device, so the session
--    appears on the next sync without making this copy "newer" for settings.
create or replace function public.onyx_append_session(p_user uuid, p_session jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.app_data; sid text := p_session->>'id';
begin
  if sid is null or sid !~ '^mcp_[A-Za-z0-9_-]{8,64}$' then raise exception 'invalid session'; end if;
  select * into d from public.app_data where user_id = p_user for update;
  if not found then return jsonb_build_object('status', 'no_app_data'); end if;
  if d.tombstones ? sid then return jsonb_build_object('status', 'deleted_before', 'id', sid); end if;
  if exists (select 1 from jsonb_array_elements(coalesce(d.data->'sessions', '[]'::jsonb)) s where s->>'id' = sid) then
    return jsonb_build_object('status', 'duplicate', 'id', sid);
  end if;
  update public.app_data
    set data = jsonb_set(data, '{sessions}', coalesce(data->'sessions', '[]'::jsonb) || jsonb_build_array(p_session)), updated_at = now()
  where user_id = p_user;
  return jsonb_build_object('status', 'inserted', 'id', sid);
end $$;

-- 4. A device pushes its whole document. If it pulled just before another
--    writer (another device, or the API) added an item, its push would drop
--    that item. Every real deletion leaves a tombstone, so keep any item that
--    disappeared without one.
create or replace function public.onyx_app_data_keep_unremoved() returns trigger
language plpgsql set search_path = '' as $$
declare k text; kept jsonb;
begin
  foreach k in array array['sessions', 'activities', 'customExercises'] loop
    if jsonb_typeof(old.data->k) = 'array' and jsonb_typeof(new.data->k) = 'array' then
      select coalesce(jsonb_agg(o), '[]'::jsonb) into kept
      from jsonb_array_elements(old.data->k) o
      where o ? 'id'
        and not (coalesce(new.tombstones, '{}'::jsonb) ? (o->>'id'))
        and not exists (select 1 from jsonb_array_elements(new.data->k) n where n->>'id' = o->>'id');
      if jsonb_array_length(kept) > 0 then
        new.data := jsonb_set(new.data, array[k], (new.data->k) || kept);
      end if;
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists app_data_keep_unremoved on public.app_data;
create trigger app_data_keep_unremoved before update on public.app_data
  for each row execute function public.onyx_app_data_keep_unremoved();

-- 5. Training history: include the session id so details can be fetched.
create or replace function public.onyx_training_history(p_user uuid, p_days int default 30, p_now timestamptz default now())
returns jsonb language sql stable security definer set search_path = '' as $$
  with since as (select p_now - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 3650)) as t),
  app_sessions as (
    select jsonb_build_object(
      'kind', 'onyx_strength_session', 'id', s->>'id', 'name', s->>'dayName',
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

do $$
declare f text;
begin
  foreach f in array array['onyx_app_data(uuid)', 'onyx_append_session(uuid,jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
