-- OAuth 2.1 authorization server state for the Onyx MCP connector.
-- Only the Onyx API (service_role) touches these tables. Codes and tokens are
-- stored as SHA-256 hashes, never in plain text.

create table if not exists public.oauth_clients (
  client_id text primary key check (char_length(client_id) between 8 and 300),
  client_name text not null check (char_length(client_name) between 1 and 120),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  registration text not null check (registration in ('dcr', 'cimd')),
  created_at timestamptz not null default now(),
  refreshed_at timestamptz not null default now()
);

create table if not exists public.oauth_codes (
  code_hash text primary key,
  client_id text not null references public.oauth_clients(client_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  scope text not null,
  resource text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists public.oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  kind text not null check (kind in ('access', 'refresh')),
  family uuid not null,
  client_id text not null references public.oauth_clients(client_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null,
  resource text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists oauth_tokens_user on public.oauth_tokens (user_id, client_id);
create index if not exists oauth_tokens_family on public.oauth_tokens (family);

alter table public.oauth_clients enable row level security;
alter table public.oauth_codes enable row level security;
alter table public.oauth_tokens enable row level security;
revoke all on public.oauth_clients, public.oauth_codes, public.oauth_tokens from anon, authenticated;
grant select, insert, update, delete on public.oauth_clients, public.oauth_codes, public.oauth_tokens to service_role;

-- Signed-in users: which assistants can access Onyx, and revoking them.
create or replace function public.my_connected_apps() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x.connected_at), '[]'::jsonb) from (
    select c.client_id, c.client_name, min(t.created_at) as connected_at, max(t.last_used_at) as last_used_at, string_agg(distinct t.scope, ' ') as scopes
    from public.oauth_tokens t join public.oauth_clients c using (client_id)
    where t.user_id = auth.uid() and t.revoked_at is null and t.expires_at > now()
    group by c.client_id, c.client_name) x
$$;

create or replace function public.revoke_connected_app(p_client_id text) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  update public.oauth_tokens set revoked_at = now() where user_id = auth.uid() and client_id = p_client_id and revoked_at is null;
  get diagnostics n = row_count;
  update public.sync_connections set revoked_at = now() where user_id = auth.uid() and client_id = p_client_id and revoked_at is null;
  return n;
end $$;

revoke all on function public.my_connected_apps() from public, anon;
revoke all on function public.revoke_connected_app(text) from public, anon;
grant execute on function public.my_connected_apps() to authenticated;
grant execute on function public.revoke_connected_app(text) to authenticated;
