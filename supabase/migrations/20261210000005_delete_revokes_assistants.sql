-- "Delete my health data" also disconnects every assistant: revokes OAuth
-- tokens and discards unused authorization codes, so nothing keeps access.
create or replace function public.delete_my_health_data() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); n int; t int;
begin
  if uid is null then raise exception 'not signed in'; end if;
  delete from public.workouts where user_id = uid; get diagnostics n = row_count;
  delete from public.health_metrics where user_id = uid;
  delete from public.sync_runs where user_id = uid;
  delete from public.sync_connections where user_id = uid;
  update public.oauth_tokens set revoked_at = now() where user_id = uid and revoked_at is null; get diagnostics t = row_count;
  delete from public.oauth_codes where user_id = uid;
  return jsonb_build_object('workouts_deleted', n, 'tokens_revoked', t);
end $$;

revoke all on function public.delete_my_health_data() from public, anon;
grant execute on function public.delete_my_health_data() to authenticated;
