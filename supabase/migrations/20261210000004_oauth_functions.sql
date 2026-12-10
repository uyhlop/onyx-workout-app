-- OAuth 2.1 state transitions for the Onyx API, done atomically in the database.
-- Callers pass SHA-256 hashes of codes/tokens; plain values never reach the database.
-- service_role only.

alter table public.oauth_codes add column if not exists family uuid;
alter table public.oauth_codes add column if not exists created_at timestamptz not null default now();

-- Re-connecting (a new OAuth grant, or turning Health sync back on) re-activates a revoked connection.
create or replace function public.onyx_upsert_connection(p_user uuid, p_kind text, p_label text, p_client_id text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  insert into public.sync_connections (user_id, kind, label, client_id) values (p_user, p_kind, left(p_label, 120), p_client_id)
  on conflict (user_id, kind, label) do update
    set client_id = coalesce(excluded.client_id, sync_connections.client_id), revoked_at = null
  returning id into cid;
  return cid;
end $$;

-- base64url(SHA-256(verifier)) as required by PKCE S256 (RFC 7636 §4.6).
create or replace function public.onyx_pkce_s256(p_verifier text) returns text
language sql immutable set search_path = '' as $$
  select rtrim(translate(encode(sha256(convert_to(p_verifier, 'UTF8')), 'base64'), E'+/\n', '-_'), '=')
$$;

create or replace function public.onyx_oauth_register_client(p_client_id text, p_name text, p_redirect_uris text[], p_registration text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_registration not in ('dcr', 'cimd') then raise exception 'bad registration'; end if;
  insert into public.oauth_clients (client_id, client_name, redirect_uris, registration)
  values (p_client_id, left(p_name, 120), p_redirect_uris, p_registration)
  on conflict (client_id) do update
    set client_name = excluded.client_name, redirect_uris = excluded.redirect_uris, refreshed_at = now()
    where public.oauth_clients.registration = 'cimd' and excluded.registration = 'cimd';
end $$;

create or replace function public.onyx_oauth_client(p_client_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(c) from public.oauth_clients c where c.client_id = p_client_id
$$;

create or replace function public.onyx_oauth_create_code(
  p_code_hash text, p_client_id text, p_user uuid, p_redirect_uri text, p_challenge text, p_scope text, p_resource text, p_ttl_s int default 300
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_challenge !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'bad code_challenge'; end if;
  delete from public.oauth_codes where expires_at < now() - interval '1 day';
  insert into public.oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, resource, expires_at)
  values (p_code_hash, p_client_id, p_user, p_redirect_uri, p_challenge, p_scope, p_resource, now() + make_interval(secs => p_ttl_s));
end $$;

-- Issues an access token and, when p_refresh_hash is given, a refresh token in one family.
create or replace function public.onyx_oauth_issue(
  p_family uuid, p_client_id text, p_user uuid, p_scope text, p_resource text,
  p_access_hash text, p_access_ttl_s int, p_refresh_hash text, p_refresh_ttl_s int
) returns void language sql security definer set search_path = '' as $$
  insert into public.oauth_tokens (token_hash, kind, family, client_id, user_id, scope, resource, expires_at)
  values (p_access_hash, 'access', p_family, p_client_id, p_user, p_scope, p_resource, now() + make_interval(secs => p_access_ttl_s));
  insert into public.oauth_tokens (token_hash, kind, family, client_id, user_id, scope, resource, expires_at)
  select p_refresh_hash, 'refresh', p_family, p_client_id, p_user, p_scope, p_resource, now() + make_interval(secs => p_refresh_ttl_s)
  where p_refresh_hash is not null;
$$;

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
  if position('offline_access' in c.scope) = 0 then p_refresh_hash := null; end if;
  perform public.onyx_oauth_issue(fam, c.client_id, c.user_id, c.scope, c.resource, p_access_hash, p_access_ttl_s, p_refresh_hash, p_refresh_ttl_s);
  select client_name into cname from public.oauth_clients where client_id = c.client_id;
  perform public.onyx_upsert_connection(c.user_id, 'assistant', cname, c.client_id);
  return jsonb_build_object('user_id', c.user_id, 'scope', c.scope, 'resource', c.resource, 'refresh', p_refresh_hash is not null);
end $$;

create or replace function public.onyx_oauth_refresh(
  p_refresh_hash text, p_client_id text, p_scope text,
  p_access_hash text, p_access_ttl_s int, p_new_refresh_hash text, p_refresh_ttl_s int
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.oauth_tokens; s text;
begin
  select * into t from public.oauth_tokens where token_hash = p_refresh_hash and kind = 'refresh' for update;
  if not found then return jsonb_build_object('error', 'invalid_grant'); end if;
  if t.client_id <> p_client_id then return jsonb_build_object('error', 'invalid_grant'); end if;
  if t.revoked_at is not null then
    -- Rotated (or revoked) token presented again: treat as theft, kill the whole family.
    update public.oauth_tokens set revoked_at = now() where family = t.family and revoked_at is null;
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  if t.expires_at < now() then return jsonb_build_object('error', 'invalid_grant'); end if;
  s := t.scope;
  if p_scope is not null and p_scope <> '' then
    -- Scope may only narrow.
    if exists (select 1 from unnest(string_to_array(p_scope, ' ')) x where x <> '' and not x = any (string_to_array(t.scope, ' '))) then
      return jsonb_build_object('error', 'invalid_scope');
    end if;
    s := p_scope;
  end if;
  update public.oauth_tokens set revoked_at = now() where family = t.family and revoked_at is null; -- old access + refresh
  perform public.onyx_oauth_issue(t.family, t.client_id, t.user_id, s, t.resource, p_access_hash, p_access_ttl_s, p_new_refresh_hash, p_refresh_ttl_s);
  return jsonb_build_object('user_id', t.user_id, 'scope', s, 'resource', t.resource, 'refresh', true);
end $$;

-- Validates an access token for a resource. Returns null when invalid.
create or replace function public.onyx_oauth_authenticate(p_access_hash text, p_resource text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.oauth_tokens;
begin
  select * into t from public.oauth_tokens
  where token_hash = p_access_hash and kind = 'access' and revoked_at is null and expires_at > now() and resource = p_resource;
  if not found then return null; end if;
  if t.last_used_at is null or t.last_used_at < now() - interval '5 minutes' then
    update public.oauth_tokens set last_used_at = now() where id = t.id;
  end if;
  return jsonb_build_object('user_id', t.user_id, 'client_id', t.client_id, 'scope', t.scope);
end $$;

-- RFC 7009: revoking either token revokes its whole grant.
create or replace function public.onyx_oauth_revoke(p_token_hash text, p_client_id text) returns void
language sql security definer set search_path = '' as $$
  update public.oauth_tokens set revoked_at = now()
  where family = (select family from public.oauth_tokens where token_hash = p_token_hash and client_id = p_client_id)
    and revoked_at is null;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'onyx_pkce_s256(text)',
    'onyx_oauth_register_client(text,text,text[],text)',
    'onyx_oauth_client(text)',
    'onyx_oauth_create_code(text,text,uuid,text,text,text,text,int)',
    'onyx_oauth_issue(uuid,text,uuid,text,text,text,int,text,int)',
    'onyx_oauth_exchange_code(text,text,text,text,text,int,text,int)',
    'onyx_oauth_refresh(text,text,text,text,int,text,int)',
    'onyx_oauth_authenticate(text,text)',
    'onyx_oauth_revoke(text,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
