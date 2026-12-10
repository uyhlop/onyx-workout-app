import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { USER_A, USER_B, run5k, stairsNoHr, treadmill } from "../fixtures/workouts";
import { asService, asUser, DB_URL, freshDb } from "./helpers";

test.skip(!DB_URL, "set ONYX_TEST_DATABASE_URL to run database tests");
test.describe.configure({ mode: "serial" });

let c: Client;
const NOW = "2026-12-10T12:00:00Z";
type R = { r: Record<string, unknown> };
const importAs = async (user: string, source: string, key: string, workouts: unknown[]) =>
  (await asService<R>(c, "select public.onyx_import_workouts($1, $2, $3, $4::jsonb, null, $5) as r", [user, source, key, JSON.stringify(workouts), NOW]))[0].r;

test.beforeAll(async () => {
  c = await freshDb();
  await c.query("insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')", [USER_A, USER_B]);
});
test.afterAll(async () => c?.end());

test("imports workouts, keeps missing metrics null, derives pace only from real distance and time", async () => {
  const r = await importAs(USER_A, "apple_health", "key-0000000001", [run5k, stairsNoHr, treadmill]);
  expect(r).toMatchObject({ status: "success", inserted: 3, duplicates: 0, rejected: 0, replayed: false });
  const rows = await asUser<Record<string, unknown>>(c, USER_A, "select * from public.workouts order by started_at");
  expect(rows).toHaveLength(3);
  const [run, stairs, tread] = rows;
  expect(Number(run.avg_pace_s_per_mi)).toBeCloseTo(1800 / 3.11, 0);
  expect(run.pace_derived).toBe(true);
  expect(stairs.avg_hr).toBeNull();
  expect(stairs.distance_mi).toBeNull();
  expect(stairs.energy_kcal).toBeNull();
  expect(stairs.avg_pace_s_per_mi).toBeNull();
  expect(Number(tread.avg_pace_s_per_mi)).toBe(590); // provided by source, not recomputed
  expect(tread.pace_derived).toBe(false);
  // Time zone: stored as an instant; 07:00 New York = 12:00 UTC
  expect((run.started_at as Date).toISOString()).toBe("2026-12-07T12:00:00.000Z");
});

test("re-importing the same records is a no-op; replaying a request changes nothing", async () => {
  const again = await importAs(USER_A, "apple_health", "key-0000000002", [run5k, stairsNoHr]);
  expect(again).toMatchObject({ inserted: 0, duplicates: 2 });
  const replay = await importAs(USER_A, "apple_health", "key-0000000001", [run5k, { ...run5k, external_id: "HK-NEW" }]);
  expect(replay).toMatchObject({ replayed: true, inserted: 3 }); // original result, nothing new written
  const n = await asUser<{ n: string }>(c, USER_A, "select count(*) n from public.workouts");
  expect(Number(n[0].n)).toBe(3);
});

test("the same session from a different source is detected as a duplicate", async () => {
  const fromChat = { workout_type: "running", started_at: "2026-12-07T12:00:30Z", ended_at: "2026-12-07T12:31:20Z", distance_mi: 3.1 };
  const r = await importAs(USER_A, "chatgpt", "key-0000000003", [fromChat]);
  expect(r).toMatchObject({ inserted: 0, duplicates: 1 });
});

test("a corrected record from the source updates in place", async () => {
  const r = await importAs(USER_A, "apple_health", "key-0000000004", [{ ...run5k, energy_kcal: 350 }]);
  expect(r).toMatchObject({ updated: 1, inserted: 0 });
  const rows = await asUser<{ energy_kcal: string }>(c, USER_A, "select energy_kcal from public.workouts where external_id = 'HK-SYNTH-0001'");
  expect(Number(rows[0].energy_kcal)).toBe(350);
});

test("invalid records are rejected with field-level messages that don't echo values", async () => {
  const bad = [
    { workout_type: "skydiving", started_at: "2026-12-01T10:00:00Z", ended_at: "2026-12-01T11:00:00Z" },
    { workout_type: "running", started_at: "2026-12-01T10:00:00", ended_at: "2026-12-01T11:00:00" }, // no offset
    { workout_type: "running", started_at: "2026-12-01T11:00:00Z", ended_at: "2026-12-01T10:00:00Z" },
    { workout_type: "running", started_at: "2026-12-01T10:00:00Z", ended_at: "2026-12-01T11:00:00Z", avg_hr: 400 },
    { workout_type: "running", started_at: "2026-12-01T10:00:00Z", ended_at: "2026-12-01T11:00:00Z", distance_mi: "3" },
    { workout_type: "running", started_at: "2026-12-11T10:00:00Z", ended_at: "2026-12-11T11:00:00Z" }, // future
    { workout_type: "cycling", started_at: "2026-12-01T10:00:00Z", ended_at: "2026-12-01T10:30:00Z", active_duration_s: 7200 },
    { workout_type: "elliptical", started_at: "2026-12-02T10:00:00Z", ended_at: "2026-12-02T10:30:00Z" }, // valid
  ];
  const r = await importAs(USER_A, "apple_health", "key-0000000005", bad);
  expect(r).toMatchObject({ status: "partial", inserted: 1, rejected: 7 });
  const msgs = (r.errors as { index: number; message: string }[]).map((e) => e.message);
  expect(msgs).toEqual([
    "workout_type is missing or unsupported",
    "timestamps must include a UTC offset (e.g. Z or -05:00)",
    "ended_at is before started_at",
    "heart rate out of range",
    "distance_mi must be a number or null",
    "workout starts in the future",
    "active_duration_s exceeds the workout window",
  ]);
  expect(JSON.stringify(r.errors)).not.toContain("400");
});

test("users are isolated: no reading, editing or deleting another user's workouts", async () => {
  await importAs(USER_B, "apple_health", "key-b000000001", [{ ...run5k, external_id: "HK-B-1" }]);
  const seenByB = await asUser(c, USER_B, "select * from public.workouts");
  expect(seenByB).toHaveLength(1);
  const aId = (await asUser<{ id: string }>(c, USER_A, "select id from public.workouts limit 1"))[0].id;
  const upd = await asUser(c, USER_B, "update public.workouts set notes = 'hacked' where id = $1 returning id", [aId]);
  expect(upd).toHaveLength(0);
  const del = await asUser(c, USER_B, "delete from public.workouts where id = $1 returning id", [aId]);
  expect(del).toHaveLength(0);
  // Service functions scope by the user they're given
  const viaService = await asService(c, "select * from public.onyx_get_workout($1, $2)", [USER_B, aId]);
  expect(viaService).toHaveLength(0);
  expect(await asService(c, "select public.onyx_delete_workout($1, $2) as ok", [USER_B, aId])).toEqual([{ ok: false }]);
  // Anonymous callers see nothing
  await expect(asUser(c, null, "select * from public.workouts")).rejects.toThrow(/permission denied/);
});

test("app users can't write directly or call service-only functions", async () => {
  await expect(
    asUser(c, USER_A, "insert into public.workouts (user_id, source, workout_type, started_at, ended_at) values ($1, 'apple_health', 'running', now(), now())", [USER_A]),
  ).rejects.toThrow(/permission denied/);
  await expect(asUser(c, USER_A, "update public.workouts set distance_mi = 99")).rejects.toThrow(/permission denied/);
  await expect(asUser(c, USER_A, "select public.onyx_import_workouts($1, 'apple_health', 'key-x0000001', '[]'::jsonb)", [USER_B])).rejects.toThrow(
    /permission denied/,
  );
  await expect(asUser(c, USER_A, "select * from public.oauth_tokens")).rejects.toThrow(/permission denied/);
  // ...but can edit their own notes and use the validated import wrapper with app sources only
  expect(await asUser(c, USER_A, "update public.workouts set notes = 'felt good' where external_id = 'HK-SYNTH-0002' returning id")).toHaveLength(1);
  await expect(asUser(c, USER_A, "select public.import_workouts('apple_health', 'key-app00001', '[]'::jsonb)")).rejects.toThrow(/source not allowed/);
  const ok = await asUser<R>(c, USER_A, "select public.import_workouts('manual', 'key-app00002', $1::jsonb) as r", [
    JSON.stringify([{ workout_type: "walking", started_at: "2026-12-03T18:00:00Z", ended_at: "2026-12-03T18:45:00Z", distance_mi: 2 }]),
  ]);
  expect(ok[0].r).toMatchObject({ inserted: 1 });
});

test("weekly summary groups by the user's time zone", async () => {
  // A 23:30 UTC Sunday session is Sunday evening in New York but Monday in Tokyo.
  const ny = (await asService<R>(c, "select public.onyx_weekly_summary($1, 'America/New_York', 2, $2) as r", [USER_A, NOW]))[0].r as {
    weeks: { week_start: string; running_miles: number; cardio_minutes: number; sessions_without_energy: number }[];
  };
  expect(ny.weeks.map((w) => w.week_start)).toEqual(["2026-11-30", "2026-12-07"]);
  const thisWeek = ny.weeks[1];
  expect(Number(thisWeek.running_miles)).toBeCloseTo(3.11 + 4, 2);
  expect(Number(thisWeek.sessions_without_energy)).toBeGreaterThan(0); // missing energy isn't counted as 0
  const sundayLate = { workout_type: "walking", external_id: "HK-TZ", started_at: "2026-12-06T23:30:00Z", ended_at: "2026-12-07T00:00:00Z" };
  await importAs(USER_A, "apple_health", "key-tz0000001", [sundayLate]);
  const walkWeek = async (tz: string) =>
    ((await asService<R>(c, "select public.onyx_weekly_summary($1, $2, 2, $3) as r", [USER_A, tz, NOW]))[0].r as { weeks: { cardio_minutes: string }[] }).weeks.map((w) =>
      Number(w.cardio_minutes),
    );
  const [nyPrev] = await walkWeek("America/New_York");
  const [tokPrev] = await walkWeek("Asia/Tokyo");
  expect(nyPrev - tokPrev).toBeCloseTo(30, 0);
  await expect(asService(c, "select public.onyx_weekly_summary($1, 'Mars/Olympus', 2)", [USER_A])).rejects.toThrow(/time zone/);
});

test("update validates the merged record; delete-my-data wipes only my health data", async () => {
  const id = (await asUser<{ id: string }>(c, USER_A, "select id from public.workouts where external_id = 'HK-SYNTH-0003'"))[0].id;
  const upd = await asService<{ avg_hr: number }>(c, "select * from public.onyx_update_workout($1, $2, $3::jsonb)", [USER_A, id, '{"avg_hr": 140}']);
  expect(upd[0].avg_hr).toBe(140);
  await expect(asService(c, "select * from public.onyx_update_workout($1, $2, $3::jsonb)", [USER_A, id, '{"max_hr": 120}'])).rejects.toThrow(/max_hr below avg_hr/);
  await expect(asService(c, "select * from public.onyx_update_workout($1, $2, $3::jsonb)", [USER_A, id, '{"user_id": "x"}'])).rejects.toThrow(/cannot be changed/);
  await asUser(c, USER_A, "select public.delete_my_health_data()");
  expect(await asUser(c, USER_A, "select * from public.workouts")).toHaveLength(0);
  expect(await asUser(c, USER_B, "select * from public.workouts")).toHaveLength(1);
});

test("rate limiter allows up to the limit per window", async () => {
  const hits = [];
  for (let i = 0; i < 4; i++) hits.push((await asService<{ ok: boolean }>(c, "select public.onyx_rate_limit('t:1', 3, 60) ok"))[0].ok);
  expect(hits).toEqual([true, true, true, false]);
});
