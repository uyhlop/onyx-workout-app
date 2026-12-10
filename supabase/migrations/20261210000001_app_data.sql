-- Per-user app document (local-first sync). Idempotent.
-- Workout app: run once in Supabase → SQL Editor.
-- One JSON document per user, readable and writable only by that user.
create table if not exists public.app_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  tombstones jsonb not null default '{}'::jsonb,
  changed_at bigint not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.app_data enable row level security;

drop policy if exists "own row select" on public.app_data;
drop policy if exists "own row insert" on public.app_data;
drop policy if exists "own row update" on public.app_data;
drop policy if exists "own row delete" on public.app_data;
create policy "own row select" on public.app_data for select to authenticated using ((select auth.uid()) = user_id);
create policy "own row insert" on public.app_data for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own row update" on public.app_data for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own row delete" on public.app_data for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.app_data from anon;
grant select, insert, update, delete on public.app_data to authenticated;

-- Live updates to other signed-in devices.
do $$ begin
  alter publication supabase_realtime add table public.app_data;
exception when duplicate_object then null; end $$;
