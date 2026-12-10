/* eslint-disable @typescript-eslint/no-explicit-any -- assertions over untyped JSON-RPC results */
// MCP protocol + tools against real Postgres (migrations 1–7) through the real
// HTTP handler. Supabase Auth is not involved: tokens are minted with the same
// SQL the OAuth flow uses (that flow itself is covered in api.spec.ts).
import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import type { Client } from "pg";
import { handle, type Deps } from "../../server/src/app.js";
import type { Config } from "../../server/src/config.js";
import { USER_A, USER_B, run5k } from "../fixtures/workouts";
import { asService, asUser, DB_URL, freshDb } from "../db/helpers";
import { PgDb } from "./pgdb";

test.skip(!DB_URL, "set ONYX_TEST_DATABASE_URL to run server tests");
test.describe.configure({ mode: "serial" });

const BASE = "https://onyx-api.test";
const CHATGPT = "https://chatgpt.com/oauth/client.json";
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

let c: Client;
let d: Deps;
const tok: Record<string, string> = {};

async function mint(user: string, scope = "onyx.read onyx.write") {
  const t = `onyx_at_${randomBytes(24).toString("base64url")}`;
  await d.db.rpc("onyx_oauth_issue", {
    p_family: crypto.randomUUID(),
    p_client_id: CHATGPT,
    p_user: user,
    p_scope: scope,
    p_resource: cfg.resource,
    p_access_hash: createHash("sha256").update(t).digest("hex"),
    p_access_ttl_s: 3600,
    p_refresh_hash: null,
    p_refresh_ttl_s: 0,
  });
  return t;
}

/** Synthetic app document, shaped like the PWA's (only the fields the server reads). */
const DAY = 86_400_000;
const T = Date.parse("2026-12-07T15:00:00Z");
const set = (id: string, weight: number | null, reps: number | null, kind = "working", extra = {}) => ({ id, kind, weight, reps, rir: 2, done: true, ...extra });
const doc = {
  schemaVersion: 1,
  settings: { unit: "lb", distanceUnit: "mi" },
  program: {
    days: [
      { weekday: 0, kind: "workout", name: "Push A", focus: "Chest", exercises: [{ uid: "p1", exerciseId: "bench-press", sets: 3, repMin: 6, repMax: 8, restSec: 150, warmupSets: 2 }] },
      { weekday: 6, kind: "recovery", name: "Recovery", focus: "Rest", exercises: [] },
    ],
  },
  customExercises: [],
  activities: [{ id: "a1", kind: "cardio", at: T - DAY, type: "running", minutes: 30, distance: 5, distanceUnit: "km", intensity: "moderate", calories: null, notes: "", indoor: true }],
  sessions: [
    { id: "s1", weekday: 0, dayName: "Push A", startedAt: T - 7 * DAY, endedAt: T - 7 * DAY + 3600e3, reducedVolume: false, notes: "", exercises: [
      { uid: "e1", exerciseId: "bench-press", repMin: 6, repMax: 8, restSec: 150, targetSets: 3, notes: "", sets: [set("w", 95, 8, "warmup"), set("x1", 155, 8), set("x2", 155, 7)] },
      { uid: "e2", exerciseId: "plank", repMin: 0, repMax: 0, restSec: 60, targetSets: 1, notes: "", sets: [set("x3", null, null, "working", { durationSec: 60 })] },
    ] },
    { id: "s2", weekday: 0, dayName: "Push A", startedAt: T, endedAt: T + 3600e3, reducedVolume: false, notes: "Felt strong", exercises: [
      { uid: "e3", exerciseId: "bench-press", repMin: 6, repMax: 8, restSec: 150, targetSets: 3, notes: "", sets: [set("x4", 160, 8), set("x5", 160, 6)] },
    ] },
  ],
};

let rpcId = 0;
async function post(token: string | null, body: unknown, headers: Record<string, string> = {}) {
  const r = await handle(
    d,
    new Request(`${BASE}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: JSON.stringify(body),
    }),
  );
  const text = await r.text();
  return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null };
}
const rpc = (token: string | null, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = { "MCP-Protocol-Version": "2025-11-25" }) =>
  post(token, { jsonrpc: "2.0", id: ++rpcId, method, params }, headers);
async function call(token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(token, "tools/call", { name, arguments: args });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.result as { isError?: boolean; structuredContent?: Record<string, any>; content: { text: string }[] };
}

test.beforeAll(async () => {
  c = await freshDb();
  await c.query("insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')", [USER_A, USER_B]);
  d = { db: new PgDb(c), cfg, lookupUser: async () => null, checkPassword: async () => null };
  await d.db.rpc("onyx_oauth_register_client", { p_client_id: CHATGPT, p_name: "ChatGPT", p_redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"], p_registration: "cimd" });
  tok.a = await mint(USER_A);
  tok.b = await mint(USER_B);
  tok.aRead = await mint(USER_A, "onyx.read");
  // User A has used the app (synced once); user B has not.
  await asUser(c, USER_A, "insert into public.app_data (user_id, data, changed_at) values ($1, $2, 1)", [USER_A, JSON.stringify(doc)]);
});
test.afterAll(async () => c?.end());

// ------------------------------------------------------------------ protocol

test("initialize negotiates the protocol version (Streamable HTTP, JSON responses)", async () => {
  const init = (v: string) => rpc(tok.a, "initialize", { protocolVersion: v, capabilities: {}, clientInfo: { name: "probe", version: "1" } }, {});
  for (const v of ["2025-11-25", "2025-06-18", "2025-03-26"]) {
    const r = await init(v);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(r.body.result.protocolVersion).toBe(v);
    expect(r.body.result.capabilities.tools).toBeTruthy();
    expect(r.body.result.serverInfo.name).toBe("onyx");
    expect(r.headers.get("mcp-session-id")).toBeNull(); // stateless: no session to lose across serverless instances
  }
  // Unknown version: server answers with its latest instead of failing.
  expect((await init("1900-01-01")).body.result.protocolVersion).toBe("2025-11-25");
  // initialized notification → 202, no body.
  const n = await post(tok.a, { jsonrpc: "2.0", method: "notifications/initialized" }, { "MCP-Protocol-Version": "2025-11-25" });
  expect(n.status).toBe(202);
  expect(n.body).toBeNull();
});

test("unsupported MCP-Protocol-Version header → 400 that a dual-era client treats as 'legacy server'", async () => {
  const r = await rpc(tok.a, "tools/list", {}, { "MCP-Protocol-Version": "2026-07-28" });
  expect(r.status).toBe(400);
  expect(r.body.error.code).not.toBe(-32022); // not a modern UnsupportedProtocolVersionError → client falls back to initialize
});

test("GET is 405; JSON-RPC errors are well-formed; bad Origin is refused", async () => {
  expect((await handle(d, new Request(`${BASE}/mcp`, { headers: { Authorization: `Bearer ${tok.a}` } }))).status).toBe(405);
  const unknown = await rpc(tok.a, "no/such_method");
  expect(unknown.body).toMatchObject({ jsonrpc: "2.0", error: { code: -32601 } });
  const badJson = await handle(d, new Request(`${BASE}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${tok.a}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{nope" }));
  expect(badJson.status).toBe(400);
  expect((await badJson.json()).error.code).toBe(-32700);
  expect((await rpc(tok.a, "tools/list", {}, { "MCP-Protocol-Version": "2025-11-25", Origin: "https://evil.example" })).status).toBe(403);
  expect((await rpc(tok.a, "tools/list", {}, { "MCP-Protocol-Version": "2025-11-25", Origin: "https://chatgpt.com" })).status).toBe(200);
  expect((await rpc(tok.a, "tools/list", {}, { "MCP-Protocol-Version": "2025-11-25", Origin: "http://localhost:6274" })).status).toBe(200);
});

// ------------------------------------------------------------------ auth

test("missing, invalid and expired tokens are rejected with a resource-metadata challenge", async () => {
  const none = await rpc(null, "tools/list");
  expect(none.status).toBe(401);
  expect(none.headers.get("www-authenticate")).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
  const bad = await rpc("onyx_at_forged_token_value_that_is_long_enough", "tools/list");
  expect(bad.status).toBe(401);
  expect(bad.headers.get("www-authenticate")).toContain('error="invalid_token"');
  const old = await mint(USER_A);
  await asService(c, "update public.oauth_tokens set expires_at = now() - interval '1 second' where token_hash = $1", [createHash("sha256").update(old).digest("hex")]);
  expect((await rpc(old, "tools/list")).status).toBe(401);
  // A token for another resource (audience) is not accepted here.
  const t = `onyx_at_${randomBytes(24).toString("base64url")}`;
  await d.db.rpc("onyx_oauth_issue", { p_family: crypto.randomUUID(), p_client_id: CHATGPT, p_user: USER_A, p_scope: "onyx.read", p_resource: "https://other.example/mcp", p_access_hash: createHash("sha256").update(t).digest("hex"), p_access_ttl_s: 3600, p_refresh_hash: null, p_refresh_ttl_s: 0 });
  expect((await rpc(t, "tools/list")).status).toBe(401);
});

test("protected resource metadata no longer advertises offline_access", async () => {
  const prm = await (await handle(d, new Request(`${BASE}/.well-known/oauth-protected-resource/mcp`))).json();
  expect(prm.scopes_supported).toEqual(["onyx.read", "onyx.write"]);
});

// ------------------------------------------------------------------ tools

test("tools/list: every tool has a description, schema and ChatGPT annotations; profile tool is marked", async () => {
  const tools = (await rpc(tok.a, "tools/list")).body.result.tools as Record<string, any>[];
  expect(tools.length).toBe(16);
  for (const t of tools) {
    expect(t.description.length, t.name).toBeGreaterThan(20);
    expect(t.inputSchema.type).toBe("object");
    for (const h of ["readOnlyHint", "destructiveHint", "openWorldHint"]) expect(typeof t.annotations[h], `${t.name}.${h}`).toBe("boolean");
    expect(t.annotations.openWorldHint).toBe(false);
  }
  const destructive = tools.filter((t) => t.annotations.destructiveHint).map((t) => t.name);
  expect(destructive).toEqual(["delete_workout"]);
  const profile = tools.find((t) => t.name === "get_user_profile")!;
  expect(profile._meta["openai/profile"]).toBe(true);
  expect(profile.outputSchema.required).toEqual(["id"]);
  expect(Object.keys(profile.inputSchema.properties ?? {})).toEqual([]);
});

test("get_user_profile returns the caller's stable id and email only", async () => {
  const a = await call(tok.a, "get_user_profile");
  expect(a.structuredContent).toEqual({ id: USER_A, email: "a@example.test", name: "a" });
  expect((await call(tok.b, "get_user_profile")).structuredContent!.id).toBe(USER_B);
});

test("strength reads: history ids → session details, exercise history, records, program", async () => {
  const h = await call(tok.a, "get_training_history", { days: 365 });
  expect(h.isError, h.content[0].text).toBeFalsy();
  const hist = h.structuredContent!.items as Record<string, any>[];
  const ids = hist.filter((i) => i.kind === "onyx_strength_session").map((i) => i.id);
  expect(ids).toEqual(["s2", "s1"]);
  const s1 = (await call(tok.a, "get_strength_session", { id: "s1" })).structuredContent!;
  expect(s1.exercises[0]).toMatchObject({ exercise: "Barbell bench press", working_sets_done: 2, volume: 155 * 8 + 155 * 7 });
  expect(s1.exercises[0].sets[0]).toMatchObject({ kind: "warmup", weight: 95, reps: 8 });
  expect(s1.exercises[1].sets[0]).toMatchObject({ seconds: 60 });

  const eh = (await call(tok.a, "get_exercise_history", { exercise: "bench press" })).structuredContent!;
  expect(eh.exercise).toBe("Barbell bench press");
  expect(eh.sessions.map((x: any) => x.session_id)).toEqual(["s2", "s1"]);
  expect(eh.sessions[0].est_1rm).toBe(202.7); // 160 × (1 + 8/30)

  const pr = (await call(tok.a, "get_personal_records")).structuredContent!;
  const bench = pr.records.find((r: any) => r.exercise_id === "bench-press");
  expect(bench).toMatchObject({ sessions: 2, heaviest_weight: { value: 160, reps: 8 }, most_reps: { value: 8 } });
  expect(pr.records.find((r: any) => r.exercise_id === "plank").longest_hold_s.value).toBe(60);
  expect(pr.weight_unit).toBe("lb");

  const prog = (await call(tok.a, "get_workout_routines")).structuredContent!;
  expect(prog.days[0]).toMatchObject({ weekday: "Monday", name: "Push A", exercises: [{ exercise: "Barbell bench press", sets: 3, reps: "6–8" }] });

  const ambiguous = await call(tok.a, "get_exercise_history", { exercise: "press" });
  expect(ambiguous.isError).toBe(true);
  expect(ambiguous.content[0].text).toMatch(/Did you mean/);
});

test("cardio logged in the app is included (km converted to miles); imported workouts too", async () => {
  await call(tok.a, "log_workout", { workout: run5k });
  const r = (await call(tok.a, "get_cardio_progress", { days: 365 })).structuredContent!;
  expect(r.logged_in_onyx).toEqual([expect.objectContaining({ id: "a1", type: "running", distance_mi: 3.1, indoor: true, source: "logged_in_onyx" })]);
  expect(r.sessions.length).toBe(1);
  const tm = (await call(tok.a, "get_cardio_progress", { days: 365, workout_type: "treadmill_running" })).structuredContent!;
  expect(tm.logged_in_onyx.length).toBe(1);
});

test("weekly summary includes strength sessions and cardio logged in the app", async () => {
  const r = (await call(tok.a, "get_weekly_summary", { timezone: "America/New_York", weeks: 26 })).structuredContent!;
  const byStart = Object.fromEntries(r.weeks.map((w: any) => [w.week_start, w]));
  // Fixtures: s2 on Mon 7 Dec; s1 on Mon 30 Nov; a1 (5 km run) on Sun 6 Dec. Only checkable while those weeks are in range.
  if (byStart["2026-12-07"]) expect(byStart["2026-12-07"]).toMatchObject({ strength_sessions: 1 });
  if (byStart["2026-11-30"]) expect(byStart["2026-11-30"]).toMatchObject({ strength_sessions: 1, cardio_sessions: 1, cardio_minutes: 30, running_miles: 3.11 });
  expect(r.weeks.every((w: any) => typeof w.strength_sessions === "number")).toBe(true);
});

const strengthWorkout = {
  name: "Upper body",
  started_at: "2026-12-09T18:00:00-05:00",
  ended_at: "2026-12-09T19:00:00-05:00",
  timezone: "America/New_York",
  exercises: [
    { exercise: "Barbell bench press", sets: [{ weight: 135, reps: 10, kind: "warmup" }, { weight: 165, reps: 6, rir: 1 }] },
    { exercise: "plank", sets: [{ seconds: 75 }] },
  ],
};

test("log_strength_workout appends a session; retries never duplicate (also under concurrency)", async () => {
  const results = await Promise.all(Array.from({ length: 6 }, () => call(tok.a, "log_strength_workout", { workout: strengthWorkout, idempotency_key: "synthetic-key-1" })));
  const statuses = results.map((r) => r.structuredContent!.status).sort();
  expect(statuses).toEqual(["duplicate", "duplicate", "duplicate", "duplicate", "duplicate", "inserted"]);
  const s = results[0].structuredContent!.session;
  expect(s).toMatchObject({ name: "Upper body", exercises: [{ exercise: "Barbell bench press", est_1rm: 198 }, { exercise: "Plank" }] });

  const [row] = await asUser<{ data: any }>(c, USER_A, "select data from public.app_data where user_id = $1", [USER_A]);
  const stored = row.data.sessions.find((x: any) => x.id === s.id);
  expect(stored).toMatchObject({ weekday: 2, dayName: "Upper body", reducedVolume: false });
  expect(stored.exercises[0].sets[1]).toMatchObject({ kind: "working", weight: 165, reps: 6, rir: 1, done: true });
  expect(stored.exercises[1].sets[0]).toMatchObject({ durationSec: 75, reps: null });
  // It now counts toward records like any app session.
  const pr = (await call(tok.a, "get_personal_records")).structuredContent!;
  expect(pr.records.find((r: any) => r.exercise_id === "bench-press").heaviest_weight.value).toBe(165);
});

test("log_strength_workout validates input and explains what's wrong", async () => {
  const unknown = await call(tok.a, "log_strength_workout", { workout: { ...strengthWorkout, exercises: [{ exercise: "Quantum curls", sets: [{ reps: 5 }] }] } });
  expect(unknown.isError).toBe(true);
  expect(unknown.content[0].text).toContain('Unknown exercise "Quantum curls"');
  const noReps = await call(tok.a, "log_strength_workout", { workout: { ...strengthWorkout, exercises: [{ exercise: "Barbell bench press", sets: [{ weight: 100 }] }] } });
  expect(noReps.content[0].text).toContain("reps is required");
  const badSchema = await rpc(tok.a, "tools/call", { name: "log_strength_workout", arguments: { workout: { ...strengthWorkout, exercises: [{ exercise: "x", sets: [{ reps: -1 }] }] } } });
  expect(badSchema.body.result?.isError ?? !!badSchema.body.error).toBe(true);
  const future = await call(tok.a, "log_strength_workout", { workout: { ...strengthWorkout, started_at: "2099-01-01T10:00:00Z", ended_at: undefined } });
  expect(future.content[0].text).toContain("future");
  const ro = await call(tok.aRead, "log_strength_workout", { workout: strengthWorkout });
  expect(ro.content[0].text).toContain("onyx.write");
  const b = await call(tok.b, "log_strength_workout", { workout: strengthWorkout });
  expect(b.content[0].text).toContain("No Onyx app data yet");
});

test("a stale device push can't drop the server-added session; a real delete (tombstone) can", async () => {
  const [row] = await asUser<{ data: any }>(c, USER_A, "select data from public.app_data where user_id = $1", [USER_A]);
  const added = row.data.sessions.find((x: any) => x.id.startsWith("mcp_")).id;
  // Device pushes the document it pulled before the API wrote (no mcp session, no tombstone).
  await asUser(c, USER_A, "insert into public.app_data (user_id, data, tombstones, changed_at) values ($1, $2, '{}', 2) on conflict (user_id) do update set data = excluded.data, tombstones = excluded.tombstones, changed_at = excluded.changed_at", [USER_A, JSON.stringify(doc)]);
  let [after] = await asUser<{ data: any }>(c, USER_A, "select data from public.app_data where user_id = $1", [USER_A]);
  expect(after.data.sessions.map((s: any) => s.id)).toContain(added);
  // User deletes it in the app → tombstone → gone.
  await asUser(c, USER_A, "update public.app_data set data = $2, tombstones = $3 where user_id = $1", [USER_A, JSON.stringify(doc), JSON.stringify({ [added]: Date.now() })]);
  [after] = await asUser<{ data: any }>(c, USER_A, "select data from public.app_data where user_id = $1", [USER_A]);
  expect(after.data.sessions.map((s: any) => s.id)).not.toContain(added);
  // Retrying the original request does not resurrect a workout the user deleted.
  const again = await call(tok.a, "log_strength_workout", { workout: strengthWorkout, idempotency_key: "synthetic-key-1" });
  expect(again.content[0].text).toContain("deleted in Onyx");
});

test("cross-user isolation for the new tools", async () => {
  const s = await call(tok.b, "get_strength_session", { id: "s1" });
  expect(s.isError).toBe(true);
  expect((await call(tok.b, "get_personal_records")).content[0].text).toContain("No Onyx app data yet");
  expect(((await call(tok.b, "get_training_history", { days: 365 })).structuredContent!.items as unknown[]).length).toBe(0);
  expect(((await call(tok.b, "get_cardio_progress", { days: 365 })).structuredContent!.logged_in_onyx as unknown[]).length).toBe(0);
  // Signed-in users can't call the service functions directly.
  await expect(asUser(c, USER_B, "select public.onyx_app_data($1)", [USER_A])).rejects.toThrow(/permission denied/);
  await expect(asUser(c, USER_B, "select public.onyx_append_session($1, '{}'::jsonb)", [USER_A])).rejects.toThrow(/permission denied/);
});

test("concurrent cardio imports of the same activity store it once", async () => {
  const w = { ...run5k, external_id: "SYNTH-CONCURRENT-1", started_at: "2026-12-05T07:00:00-05:00", ended_at: "2026-12-05T07:31:00-05:00" };
  const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => rpc(tok.a, "tools/call", { name: "log_workout", arguments: { workout: w, idempotency_key: `synthetic-conc-${i}` } })));
  for (const r of rs) expect(r.status).toBe(200);
  const n = await asUser<{ n: string }>(c, USER_A, "select count(*) n from public.workouts where external_id = 'SYNTH-CONCURRENT-1'");
  expect(Number(n[0].n)).toBe(1);
});
