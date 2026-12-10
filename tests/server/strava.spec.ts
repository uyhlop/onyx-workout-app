// MOCKED: Strava's HTTP API is replaced by FakeStrava below. These tests prove
// Onyx's side of the protocol (state, encryption, refresh rotation, webhook
// confirmation, dedupe, isolation) against real Postgres. They do not prove a
// live Strava app works: that needs the owner's Strava API application.
import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { handle, type Deps } from "../../server/src/app.js";
import type { Config } from "../../server/src/config.js";
import { seal, toWorkout, unseal, type StravaActivity, type StravaConfig } from "../../server/src/strava.js";
import { USER_A, USER_B } from "../fixtures/workouts";
import { asService, asUser, DB_URL, freshDb } from "../db/helpers";
import { PgDb } from "./pgdb";

test.skip(!DB_URL, "set ONYX_TEST_DATABASE_URL to run server tests");
test.describe.configure({ mode: "serial" });

const BASE = "https://onyx-api.test";
const JWT = { [USER_A]: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.synthetic-signature-a", [USER_B]: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJiIn0.synthetic-signature-b" };
const ATHLETE = 9001;
const T0 = Date.parse("2026-12-10T12:00:00Z");

const cfg: Config = {
  base: BASE,
  resource: `${BASE}/mcp`,
  appUrl: "https://app.test",
  appOrigins: [/^https:\/\/app\.test$/],
  supabaseUrl: "https://supabase.test",
  supabaseAnonKey: "anon",
  formKey: "test-form-key",
  accessTtlS: 3600,
  refreshTtlS: 86400,
};
const scfg: StravaConfig = { clientId: "123", clientSecret: "synthetic-secret", verifyToken: "synthetic-verify", tokenKey: Buffer.alloc(32, 7), subscriptionId: 77 };

/** Synthetic Strava: issues and rotates tokens, serves activities, can revoke. */
class FakeStrava {
  clock = T0;
  codes = new Map<string, number>(); // code → athlete
  access = new Map<string, { athlete: number; exp: number }>();
  refresh = new Map<string, number>();
  activities = new Map<number, StravaActivity>();
  calls: string[] = [];
  revoked = new Set<number>();
  n = 0;
  issue(athlete: number) {
    const at = `at_${++this.n}_synthetic`;
    const rt = `rt_${this.n}_synthetic`;
    this.access.set(at, { athlete, exp: this.clock + 6 * 3600_000 });
    this.refresh.set(rt, athlete);
    return { token_type: "Bearer", access_token: at, refresh_token: rt, expires_at: Math.floor((this.clock + 6 * 3600_000) / 1000), athlete: { id: athlete } };
  }
  revokeAthlete(athlete: number) {
    this.revoked.add(athlete);
    for (const [k, v] of this.access) if (v.athlete === athlete) this.access.delete(k);
    for (const [k, v] of this.refresh) if (v === athlete) this.refresh.delete(k);
  }
  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    this.calls.push(`${init.method || "GET"} ${url.pathname}`);
    const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    if (url.pathname === "/api/v3/oauth/token") {
      const f = new URLSearchParams(String(init.body));
      if (f.get("client_secret") !== scfg.clientSecret) return j({ message: "Bad Request" }, 400);
      if (f.get("grant_type") === "authorization_code") {
        const a = this.codes.get(f.get("code") || "");
        if (!a) return j({ message: "Bad Request" }, 400);
        this.codes.delete(f.get("code")!);
        return j(this.issue(a));
      }
      const a = this.refresh.get(f.get("refresh_token") || "");
      if (!a) return j({ message: "Bad Request", errors: [{ code: "invalid" }] }, 400);
      this.refresh.delete(f.get("refresh_token")!); // rotation: old refresh token stops working
      return j(this.issue(a));
    }
    if (url.pathname === "/oauth/revoke") {
      const a = this.refresh.get(new URLSearchParams(String(init.body)).get("token") || "");
      if (a) this.revokeAthlete(a);
      return j({}, a ? 200 : 400);
    }
    const tok = this.access.get((new Headers(init.headers).get("authorization") || "").replace("Bearer ", ""));
    if (!tok || tok.exp < this.clock) return j({ message: "Authorization Error" }, 401);
    if (url.pathname === "/api/v3/athlete") return j({ id: tok.athlete });
    if (url.pathname === "/api/v3/athlete/activities") {
      const after = Number(url.searchParams.get("after"));
      const per = Number(url.searchParams.get("per_page"));
      const page = Number(url.searchParams.get("page"));
      const all = [...this.activities.values()].filter((a) => a.athlete?.id === tok.athlete && Date.parse(a.start_date!) / 1000 > after);
      return j(all.slice((page - 1) * per, page * per));
    }
    const m = /^\/api\/v3\/activities\/(\d+)$/.exec(url.pathname);
    if (m) {
      const a = this.activities.get(Number(m[1]));
      return a && a.athlete?.id === tok.athlete ? j(a) : j({ message: "Record Not Found" }, 404);
    }
    return j({ message: "not found" }, 404);
  };
}

const run = (id: number, start: string, extra: Partial<StravaActivity> = {}): StravaActivity => ({
  id,
  athlete: { id: ATHLETE },
  name: "Synthetic run",
  sport_type: "Run",
  start_date: start,
  timezone: "(GMT-05:00) America/New_York",
  elapsed_time: 1900,
  moving_time: 1800,
  distance: 5000,
  total_elevation_gain: 15,
  has_heartrate: true,
  average_heartrate: 151.4,
  max_heartrate: 172,
  ...extra,
});

let c: Client;
let fake: FakeStrava;
let d: Deps;

test.beforeAll(async () => {
  c = await freshDb();
  await c.query("insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')", [USER_A, USER_B]);
  fake = new FakeStrava();
  d = {
    db: new PgDb(c),
    cfg,
    lookupUser: async (jwt) => Object.entries(JWT).find(([, t]) => t === jwt)?.[0] ?? null,
    checkPassword: async () => null,
    strava: { cfg: scfg, fetch: fake.fetch as typeof fetch, now: () => fake.clock },
  };
});
test.afterAll(async () => c?.end());

const call = (path: string, init: RequestInit = {}) => handle(d, new Request(BASE + path, init));
const as = (user: string, method = "GET") => ({ method, headers: { Authorization: `Bearer ${JWT[user]}`, Origin: "https://app.test" } });

async function connect(user: string, athlete = ATHLETE, scope = "read,activity:read_all") {
  const { url } = await (await call("/api/v1/strava/authorize", as(user, "POST"))).json();
  const state = new URL(url).searchParams.get("state")!;
  const code = `synthcode${fake.n}${Math.floor(Math.random() * 1e9)}`;
  fake.codes.set(code, athlete);
  const r = await call(`/strava/callback?state=${encodeURIComponent(state)}&code=${code}&scope=${scope}`);
  return { r, state, location: r.headers.get("location") };
}

test("toWorkout keeps missing values null and maps sport types", () => {
  const w = toWorkout({ id: 1, sport_type: "StairStepper", start_date: "2026-12-01T10:00:00Z", elapsed_time: 1200 })!;
  expect(w).toMatchObject({ workout_type: "stairmaster", active_duration_s: null, distance_mi: null, avg_hr: null, max_hr: null, energy_kcal: null, elevation_gain_ft: null, ended_at: "2026-12-01T10:20:00.000Z" });
  expect(toWorkout(run(2, "2026-12-01T10:00:00Z", { trainer: true }))!.workout_type).toBe("treadmill_running");
  expect(toWorkout(run(3, "2026-12-01T10:00:00Z", { sport_type: "Kayaking" }))!.details).toMatchObject({ activity_type: "Kayaking" });
  expect(toWorkout(run(4, "2026-12-01T10:00:00Z", { has_heartrate: false }))!.avg_hr).toBeNull();
  expect(toWorkout(run(5, "2026-12-01T10:00:00Z"))).toMatchObject({ distance_mi: 3.107, avg_hr: 151, timezone: "America/New_York", elevation_gain_ft: 49.2 });
  expect(toWorkout({ id: 6, start_date: "nope", elapsed_time: 10 })).toBeNull();
  expect(unseal(scfg.tokenKey, seal(scfg.tokenKey, "secret"))).toBe("secret");
});

test("Strava is off when not configured", async () => {
  const saved = d.strava;
  d.strava = null;
  expect(await (await call("/api/v1/strava", as(USER_A))).json()).toEqual({ enabled: false });
  expect((await call("/api/v1/strava/authorize", as(USER_A, "POST"))).status).toBe(404);
  expect((await call("/strava/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=y")).status).toBe(404);
  d.strava = saved;
});

test("connect: signed single-use state, tokens stored encrypted", async () => {
  expect((await call("/api/v1/strava/authorize", { method: "POST" })).status).toBe(401);
  const { url } = await (await call("/api/v1/strava/authorize", as(USER_A, "POST"))).json();
  const u = new URL(url);
  expect(u.origin + u.pathname).toBe("https://www.strava.com/oauth/authorize");
  expect(u.searchParams.get("scope")).toBe("activity:read_all");
  expect(u.searchParams.get("redirect_uri")).toBe(`${BASE}/strava/callback`);

  const { location, state } = await connect(USER_A);
  expect(location).toBe("https://app.test/?strava=connected#health");
  const [row] = await asService<Record<string, string>>(c, "select * from public.strava_accounts where user_id = $1", [USER_A]);
  expect(Number(row.athlete_id)).toBe(ATHLETE);
  expect(row.access_token_enc).not.toContain("synthetic");
  expect(row.refresh_token_enc).toMatch(/^v1\./);

  // Replayed or forged state is refused.
  fake.codes.set("synthcodereplay1", ATHLETE);
  expect((await call(`/strava/callback?state=${encodeURIComponent(state)}&code=synthcodereplay1&scope=activity:read_all`)).headers.get("location")).toContain("strava=expired");
  expect((await call(`/strava/callback?state=forged.state&code=synthcodereplay1&scope=activity:read_all`)).headers.get("location")).toContain("strava=expired");
  // Declined consent / missing activity scope.
  const s2 = new URL((await (await call("/api/v1/strava/authorize", as(USER_A, "POST"))).json()).url).searchParams.get("state")!;
  expect((await call(`/strava/callback?state=${encodeURIComponent(s2)}&error=access_denied`)).headers.get("location")).toContain("strava=denied");
  const s3 = new URL((await (await call("/api/v1/strava/authorize", as(USER_A, "POST"))).json()).url).searchParams.get("state")!;
  expect((await call(`/strava/callback?state=${encodeURIComponent(s3)}&code=synthcodeabc12&scope=read`)).headers.get("location")).toContain("strava=scope");

  expect(await (await call("/api/v1/strava", as(USER_A))).json()).toMatchObject({ enabled: true, connected: true, needs_reauth: false });
});

test("tokens are not readable by signed-in users", async () => {
  await expect(asUser(c, USER_A, "select * from public.strava_accounts")).rejects.toThrow(/permission denied/);
  await expect(asUser(c, USER_A, "select public.onyx_strava_get($1)", [USER_A])).rejects.toThrow(/permission denied/);
});

test("sync imports, maps, and is incremental + duplicate-safe", async () => {
  fake.activities.set(101, run(101, "2026-12-08T12:00:00Z"));
  fake.activities.set(102, run(102, "2026-12-09T12:00:00Z", { sport_type: "Ride", distance: 20000, has_heartrate: false, average_heartrate: undefined, max_heartrate: undefined }));
  fake.activities.set(103, run(103, "2026-06-01T12:00:00Z")); // older than the 90-day first lookback
  const r1 = await (await call("/api/v1/strava/sync", as(USER_A, "POST"))).json();
  expect(r1).toMatchObject({ fetched: 2, inserted: 2, duplicates: 0, more: false });
  const rows = await asUser<Record<string, unknown>>(c, USER_A, "select external_id, source, workout_type, distance_mi, avg_hr, pace_derived from public.workouts order by started_at");
  expect(rows).toEqual([
    { external_id: "101", source: "strava", workout_type: "running", distance_mi: "3.107", avg_hr: 151, pace_derived: true },
    { external_id: "102", source: "strava", workout_type: "cycling", distance_mi: "12.427", avg_hr: null, pace_derived: true },
  ]);

  // Next sync only asks for the last day before the newest import (102), and stores nothing new.
  const r2 = await (await call("/api/v1/strava/sync", as(USER_A, "POST"))).json();
  expect(r2).toMatchObject({ fetched: 1, inserted: 0, duplicates: 1 });
  expect(fake.calls.filter((x) => x.endsWith("/athlete/activities")).length).toBe(2);

  // The same run already recorded by Apple Health is not stored twice.
  await d.db.rpc("onyx_import_workouts", {
    p_user: USER_A,
    p_source: "apple_health",
    p_idempotency_key: "synthetic-hk-0001",
    p_workouts: [{ external_id: "HK-1", workout_type: "running", started_at: "2026-12-10T08:00:00Z", ended_at: "2026-12-10T08:31:00Z", distance_mi: 3.1 }],
  });
  fake.activities.set(104, run(104, "2026-12-10T08:00:30Z"));
  const r3 = await (await call("/api/v1/strava/sync", as(USER_A, "POST"))).json();
  expect(r3).toMatchObject({ fetched: 2, inserted: 0, duplicates: 2 });
  expect((await asUser(c, USER_A, "select 1 from public.workouts where started_at::date = '2026-12-10'")).length).toBe(1);
});

test("expired access token is refreshed and the rotated refresh token is stored", async () => {
  const [before] = await asService<{ refresh_token_enc: string }>(c, "select refresh_token_enc from public.strava_accounts where user_id = $1", [USER_A]);
  const oldRefresh = unseal(scfg.tokenKey, before.refresh_token_enc);
  fake.clock += 7 * 3600_000;
  const r = await call("/api/v1/strava/sync", as(USER_A, "POST"));
  expect(r.status).toBe(200);
  expect(fake.calls).toContain("POST /api/v3/oauth/token");
  const [after] = await asService<{ refresh_token_enc: string; expires_at: Date }>(c, "select refresh_token_enc, expires_at from public.strava_accounts where user_id = $1", [USER_A]);
  expect(unseal(scfg.tokenKey, after.refresh_token_enc)).not.toBe(oldRefresh);
  expect(fake.refresh.has(oldRefresh)).toBe(false);
  expect(after.expires_at.getTime()).toBeGreaterThan(fake.clock);
});

test("cross-user: one Strava athlete, one Onyx account", async () => {
  const { location } = await connect(USER_B, ATHLETE);
  expect(location).toContain("strava=taken");
  expect(await (await call("/api/v1/strava", as(USER_B))).json()).toMatchObject({ connected: false });
  expect((await call("/api/v1/strava/sync", as(USER_B, "POST"))).status).toBe(404);
  expect(await asUser(c, USER_B, "select * from public.workouts")).toEqual([]);
});

test("webhook: validation handshake", async () => {
  const ok = await call("/strava/webhook?hub.mode=subscribe&hub.verify_token=synthetic-verify&hub.challenge=abc123");
  expect(await ok.json()).toEqual({ "hub.challenge": "abc123" });
  expect((await call("/strava/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123")).status).toBe(403);
});

const event = (e: Record<string, unknown>) =>
  call("/strava/webhook", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscription_id: 77, owner_id: ATHLETE, event_time: 1765400000, ...e }) }).then((r) => r.json());

test("webhook: events are confirmed with Strava before anything changes", async () => {
  fake.activities.set(105, run(105, "2026-12-10T18:00:00Z"));
  expect((await event({ object_type: "activity", object_id: 105, aspect_type: "create" })).result).toBe("inserted");
  expect((await event({ object_type: "activity", object_id: 105, aspect_type: "create" })).result).toBe("inserted"); // retry: idempotent replay
  expect((await asUser(c, USER_A, "select 1 from public.workouts where external_id = '105'")).length).toBe(1);

  // Forged delete: the activity still exists at Strava, so nothing is deleted.
  expect((await event({ object_type: "activity", object_id: 105, aspect_type: "delete" })).result).toBe("ignored:still_exists");
  expect((await asUser(c, USER_A, "select 1 from public.workouts where external_id = '105'")).length).toBe(1);
  // Wrong subscription and unknown athlete are ignored.
  expect((await event({ subscription_id: 1, object_type: "activity", object_id: 105, aspect_type: "delete" })).result).toBe("ignored:subscription");
  expect((await event({ owner_id: 4242, object_type: "activity", object_id: 105, aspect_type: "delete" })).result).toBe("ignored:unknown_athlete");

  // Real delete.
  fake.activities.delete(105);
  expect((await event({ object_type: "activity", object_id: 105, aspect_type: "delete" })).result).toBe("deleted");
  expect((await asUser(c, USER_A, "select 1 from public.workouts where external_id = '105'")).length).toBe(0);

  // Update: Strava corrected the distance.
  fake.activities.set(101, run(101, "2026-12-08T12:00:00Z", { distance: 5100 }));
  expect((await event({ object_type: "activity", object_id: 101, aspect_type: "update", updates: { title: "x" } })).result).toBe("updated");

  // Forged deauthorization: tokens still work, so the account stays connected.
  expect((await event({ object_type: "athlete", object_id: ATHLETE, aspect_type: "update", updates: { authorized: "false" } })).result).toBe("ignored:still_authorized");
  expect(await (await call("/api/v1/strava", as(USER_A))).json()).toMatchObject({ connected: true });
});

test("real deauthorization forgets tokens and keeps imported workouts", async () => {
  const n = (await asUser(c, USER_A, "select 1 from public.workouts where source = 'strava'")).length;
  fake.revokeAthlete(ATHLETE);
  expect((await event({ object_type: "athlete", object_id: ATHLETE, aspect_type: "update", updates: { authorized: "false" } })).result).toBe("deauthorized");
  expect(await (await call("/api/v1/strava", as(USER_A))).json()).toMatchObject({ connected: false });
  expect((await asUser(c, USER_A, "select 1 from public.workouts where source = 'strava'")).length).toBe(n);
  fake.revoked.clear();
});

test("revoked refresh token → reconnect required, not a crash", async () => {
  await connect(USER_A);
  const [row] = await asService<{ refresh_token_enc: string }>(c, "select refresh_token_enc from public.strava_accounts where user_id = $1", [USER_A]);
  fake.refresh.delete(unseal(scfg.tokenKey, row.refresh_token_enc));
  fake.clock += 7 * 3600_000;
  const r = await call("/api/v1/strava/sync", as(USER_A, "POST"));
  expect(r.status).toBe(409);
  expect((await r.json()).error).toBe("strava_reauth_required");
  expect(await (await call("/api/v1/strava", as(USER_A))).json()).toMatchObject({ connected: true, needs_reauth: true });
  // Reconnecting clears it.
  await connect(USER_A);
  expect(await (await call("/api/v1/strava", as(USER_A))).json()).toMatchObject({ needs_reauth: false });
});

test("disconnect revokes at Strava and can delete imported workouts", async () => {
  const r = await (await call("/api/v1/strava?delete_data=true", as(USER_A, "DELETE"))).json();
  expect(r).toMatchObject({ disconnected: true, revoked_at_strava: true });
  expect(r.workouts_deleted).toBeGreaterThan(0);
  expect(fake.revoked.has(ATHLETE)).toBe(true);
  expect(await asService(c, "select 1 from public.strava_accounts")).toEqual([]);
  expect(await asUser(c, USER_A, "select 1 from public.workouts where source = 'strava'")).toEqual([]);
  // The Apple Health copy of the run is untouched.
  expect((await asUser(c, USER_A, "select 1 from public.workouts where source = 'apple_health'")).length).toBe(1);
});

test("assistants (OAuth tokens) cannot touch Strava routes", async () => {
  const r = await call("/api/v1/strava", { headers: { Authorization: "Bearer onyx_at_synthetic_not_a_real_token_xx" } });
  expect(r.status).toBe(401);
});
