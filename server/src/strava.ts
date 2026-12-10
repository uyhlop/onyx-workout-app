// Strava sync. Off unless STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_VERIFY_TOKEN
// and ONYX_TOKEN_KEY are set. Tokens are encrypted before they reach the database
// and are never returned to the browser.
//
// Strava facts this relies on (developers.strava.com, checked 2026-12-10):
// - access tokens last 6 hours; refreshing returns a new refresh token and the old one stops working;
// - webhook POSTs are NOT signed, so every event is confirmed by asking Strava with the user's own token;
// - the app must answer a webhook within 2 seconds; Strava retries up to 3 times.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import type { Config } from "./config.js";
import { sha256, sign, verify } from "./crypto.js";
import type { Db } from "./db.js";
import { json } from "./http.js";

export const STRAVA_AUTHORIZE = "https://www.strava.com/oauth/authorize";
export const STRAVA_TOKEN = "https://www.strava.com/api/v3/oauth/token";
export const STRAVA_REVOKE = "https://www.strava.com/oauth/revoke";
export const STRAVA_DEAUTHORIZE = "https://www.strava.com/oauth/deauthorize";
export const STRAVA_API = "https://www.strava.com/api/v3";
const SCOPE = "activity:read_all";
const FIRST_LOOKBACK_S = 90 * 86400;
const PER_PAGE = 100;
const MAX_PAGES = 4;

export interface StravaConfig {
  clientId: string;
  clientSecret: string;
  verifyToken: string;
  tokenKey: Buffer;
  /** Webhook subscription id; events for any other subscription are ignored. */
  subscriptionId: number | null;
}

export interface StravaDeps {
  cfg: StravaConfig;
  fetch: typeof fetch;
  now?: () => number;
  /** Keeps work running after the response (Vercel waitUntil). Without it, work runs before responding. */
  defer?: (p: Promise<unknown>) => void;
}

export function stravaConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StravaConfig | null {
  const { STRAVA_CLIENT_ID: id, STRAVA_CLIENT_SECRET: secret, STRAVA_VERIFY_TOKEN: verifyToken, ONYX_TOKEN_KEY: key } = env;
  if (!id || !secret || !verifyToken || !key) return null;
  if (key.length < 32) throw new Error("ONYX_TOKEN_KEY must be at least 32 characters");
  const sub = Number(env.STRAVA_SUBSCRIPTION_ID);
  return { clientId: id, clientSecret: secret, verifyToken, tokenKey: createHash("sha256").update(key).digest(), subscriptionId: Number.isInteger(sub) && sub > 0 ? sub : null };
}

/** Vercel exposes waitUntil through this request-context symbol (what @vercel/functions reads). */
export function vercelWaitUntil(): ((p: Promise<unknown>) => void) | undefined {
  const ctx = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } } | undefined>)[Symbol.for("@vercel/request-context")];
  const wu = ctx?.get?.()?.waitUntil;
  return wu ? (p) => wu(p) : undefined;
}

// ---------------------------------------------------------------- token encryption

export function seal(key: Buffer, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function unseal(key: Buffer, sealed: string): string {
  const [v, iv, tag, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("bad sealed token");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

// ---------------------------------------------------------------- errors

export class StravaReauth extends Error {}
export class StravaRateLimited extends Error {}
export class StravaUnavailable extends Error {}

// ---------------------------------------------------------------- activity mapping

export interface StravaActivity {
  id: number;
  athlete?: { id?: number };
  name?: string;
  sport_type?: string;
  type?: string;
  start_date?: string;
  timezone?: string;
  elapsed_time?: number;
  moving_time?: number;
  distance?: number;
  total_elevation_gain?: number;
  trainer?: boolean;
  has_heartrate?: boolean;
  average_heartrate?: number;
  max_heartrate?: number;
  calories?: number;
  device_name?: string;
}

const RUNS = new Set(["Run", "TrailRun", "VirtualRun"]);
const RIDES = new Set(["Ride", "MountainBikeRide", "GravelRide", "EBikeRide", "EMountainBikeRide", "VirtualRide", "Velomobile", "Handcycle"]);
const WALKS = new Set(["Walk", "Hike"]);
const M_PER_MI = 1609.344;

export function workoutType(a: StravaActivity): string {
  const t = a.sport_type || a.type || "";
  if (RUNS.has(t)) return t === "VirtualRun" || a.trainer ? "treadmill_running" : "running";
  if (RIDES.has(t)) return "cycling";
  if (WALKS.has(t)) return "walking";
  if (t === "Elliptical") return "elliptical";
  if (t === "StairStepper") return "stairmaster";
  if (t === "WeightTraining" || t === "Crossfit") return "strength_training";
  if (t === "Yoga" || t === "Pilates") return "recovery";
  return "other";
}

const hr = (v: unknown) => (typeof v === "number" && v >= 25 && v <= 250 ? Math.round(v) : null);
const positive = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/** Strava activity → Onyx workout. Missing values stay null; nothing is estimated. */
export function toWorkout(a: StravaActivity): Record<string, unknown> | null {
  const start = a.start_date ? Date.parse(a.start_date) : NaN;
  const elapsed = positive(a.elapsed_time);
  if (!Number.isFinite(start) || elapsed === null || elapsed > 172800) return null;
  const moving = positive(a.moving_time);
  const dist = positive(a.distance);
  const elev = positive(a.total_elevation_gain);
  const avgHr = a.has_heartrate === false ? null : hr(a.average_heartrate);
  let maxHr = a.has_heartrate === false ? null : hr(a.max_heartrate);
  if (avgHr !== null && maxHr !== null && maxHr < avgHr) maxHr = null;
  const tz = /\)\s*([A-Za-z_]+\/[A-Za-z_/+-]+)$/.exec(a.timezone || "")?.[1] ?? null;
  const type = workoutType(a);
  const kcal = positive(a.calories);
  return {
    external_id: String(a.id),
    source_name: (a.device_name || "Strava").slice(0, 120),
    workout_type: type,
    started_at: new Date(start).toISOString(),
    ended_at: new Date(start + elapsed * 1000).toISOString(),
    timezone: tz,
    active_duration_s: moving !== null ? Math.min(Math.round(moving), Math.round(elapsed) + 60) : null,
    distance_mi: dist !== null && dist / M_PER_MI <= 1000 ? Math.round((dist / M_PER_MI) * 1000) / 1000 : null,
    avg_hr: avgHr,
    max_hr: maxHr,
    energy_kcal: kcal !== null && kcal <= 20000 ? Math.round(kcal * 10) / 10 : null,
    elevation_gain_ft: elev !== null && elev * 3.28084 <= 60000 ? Math.round(elev * 3.28084 * 10) / 10 : null,
    details: { strava_sport_type: a.sport_type || a.type || null, ...(type === "other" ? { activity_type: a.sport_type || a.type || "Other" } : {}), ...(a.name ? { name: a.name.slice(0, 200) } : {}) },
  };
}

// ---------------------------------------------------------------- Strava HTTP

interface Account {
  user_id: string;
  athlete_id: number;
  scope: string;
  access_token_enc: string;
  refresh_token_enc: string;
  expires_at: string;
  newest_activity_at: string | null;
  last_sync_at: string | null;
  needs_reauth: boolean;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  athlete?: { id?: number };
}

async function postToken(s: StravaDeps, params: Record<string, string>): Promise<{ status: number; body: TokenResponse }> {
  const r = await s
    .fetch(STRAVA_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ client_id: s.cfg.clientId, client_secret: s.cfg.clientSecret, ...params }).toString(),
      signal: AbortSignal.timeout(10_000),
    })
    .catch(() => null);
  if (!r) throw new StravaUnavailable("token endpoint unreachable");
  if (r.status === 429) throw new StravaRateLimited("rate limited");
  let body: TokenResponse = {};
  try {
    body = (await r.json()) as TokenResponse;
  } catch {
    /* empty */
  }
  return { status: r.status, body };
}

const nowMs = (s: StravaDeps) => (s.now ? s.now() : Date.now());

/** A usable access token, refreshing (and storing the rotated refresh token) when it is within 5 minutes of expiry. */
export async function accessToken(s: StravaDeps, db: Db, acct: Account): Promise<string> {
  if (acct.needs_reauth) throw new StravaReauth("reconnect required");
  if (Date.parse(acct.expires_at) - nowMs(s) > 300_000) return unseal(s.cfg.tokenKey, acct.access_token_enc);
  const { status, body } = await postToken(s, { grant_type: "refresh_token", refresh_token: unseal(s.cfg.tokenKey, acct.refresh_token_enc) });
  if (status === 400 || status === 401) {
    await db.rpc("onyx_strava_mark", { p_user: acct.user_id, p_needs_reauth: true, p_error: "Strava access ended. Reconnect Strava." });
    throw new StravaReauth("refresh rejected");
  }
  if (status !== 200 || !body.access_token || !body.refresh_token || !body.expires_at) throw new StravaUnavailable(`refresh failed (${status})`);
  const won = await db.rpc<boolean>("onyx_strava_set_tokens", {
    p_user: acct.user_id,
    p_expected_refresh: acct.refresh_token_enc,
    p_access: seal(s.cfg.tokenKey, body.access_token),
    p_refresh: seal(s.cfg.tokenKey, body.refresh_token),
    p_expires: new Date(body.expires_at * 1000).toISOString(),
  });
  // Lost a race with another refresh: that one stored the current pair. Either token works for now.
  void won;
  return body.access_token;
}

async function stravaGet<T>(s: StravaDeps, token: string, path: string): Promise<T | null> {
  const r = await s.fetch(`${STRAVA_API}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!r) throw new StravaUnavailable("api unreachable");
  if (r.status === 401) throw new StravaReauth("token rejected");
  if (r.status === 429) throw new StravaRateLimited("rate limited");
  if (r.status === 404 || r.status === 403) return null;
  if (!r.ok) throw new StravaUnavailable(`api ${r.status}`);
  return (await r.json()) as T;
}

// ---------------------------------------------------------------- operations

type ImportFn = (userId: string, key: string, workouts: Record<string, unknown>[], connection: string | null) => Promise<Record<string, unknown>>;

const importer =
  (db: Db): ImportFn =>
  (userId, key, workouts, connection) =>
    db.rpc("onyx_import_workouts", { p_user: userId, p_source: "strava", p_idempotency_key: key, p_workouts: workouts, p_connection: connection });

async function getAccount(db: Db, userId: string): Promise<(Account & { connection_id: string | null }) | null> {
  return db.rpc("onyx_strava_get", { p_user: userId });
}

/** Pulls activities since the newest one already imported (minus a day, to pick up late edits). */
export async function syncUser(s: StravaDeps, db: Db, userId: string): Promise<Record<string, unknown>> {
  const acct = await getAccount(db, userId);
  if (!acct) return { error: "not_connected" };
  const token = await accessToken(s, db, acct);
  const now = Math.floor(nowMs(s) / 1000);
  const after = acct.newest_activity_at ? Math.floor(Date.parse(acct.newest_activity_at) / 1000) - 86400 : now - FIRST_LOOKBACK_S;
  const acts: StravaActivity[] = [];
  let more = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await stravaGet<StravaActivity[]>(s, token, `/athlete/activities?after=${after}&per_page=${PER_PAGE}&page=${page}`);
    if (!Array.isArray(list) || list.length === 0) break;
    acts.push(...list);
    if (list.length < PER_PAGE) break;
    if (page === MAX_PAGES) more = true;
  }
  const workouts = acts.map(toWorkout).filter((w): w is Record<string, unknown> => w !== null);
  const result = workouts.length ? await importer(db)(userId, `strava:sync:${randomUUID()}`, workouts, acct.connection_id) : { inserted: 0, updated: 0, duplicates: 0, rejected: 0 };
  const newest = workouts.reduce<string | null>((m, w) => (!m || (w.started_at as string) > m ? (w.started_at as string) : m), null);
  await db.rpc("onyx_strava_mark", { p_user: userId, p_newest: newest, p_synced_at: new Date(nowMs(s)).toISOString() });
  return { fetched: acts.length, skipped: acts.length - workouts.length, more, ...result };
}

export async function disconnect(s: StravaDeps, db: Db, userId: string, deleteData: boolean): Promise<Record<string, unknown>> {
  const acct = await getAccount(db, userId);
  let revoked = false;
  if (acct) {
    // Best effort: tell Strava to end the grant. Local tokens are forgotten either way.
    try {
      const refresh = unseal(s.cfg.tokenKey, acct.refresh_token_enc);
      const basic = Buffer.from(`${s.cfg.clientId}:${s.cfg.clientSecret}`).toString("base64");
      const r = await s.fetch(STRAVA_REVOKE, {
        method: "POST",
        headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refresh }).toString(),
        signal: AbortSignal.timeout(8000),
      });
      revoked = r.ok;
      if (!revoked) {
        const access = await accessToken(s, db, acct).catch(() => unseal(s.cfg.tokenKey, acct.access_token_enc));
        const d = await s.fetch(STRAVA_DEAUTHORIZE, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ access_token: access }).toString(),
          signal: AbortSignal.timeout(8000),
        });
        revoked = d.ok;
      }
    } catch {
      revoked = false;
    }
  }
  const r = await db.rpc<Record<string, unknown>>("onyx_strava_disconnect", { p_user: userId, p_delete_data: deleteData });
  return { disconnected: true, revoked_at_strava: revoked, ...r };
}

interface WebhookEvent {
  object_type?: string;
  object_id?: number;
  aspect_type?: string;
  updates?: Record<string, unknown>;
  owner_id?: number;
  subscription_id?: number;
  event_time?: number;
}

/** Handles one webhook event. Never trusts the event body: everything is confirmed with Strava. */
export async function processEvent(s: StravaDeps, db: Db, e: WebhookEvent): Promise<string> {
  if (!Number.isSafeInteger(e.owner_id) || !Number.isSafeInteger(e.object_id)) return "ignored:malformed";
  const acct = await db.rpc<(Account & { connection_id: string | null }) | null>("onyx_strava_by_athlete", { p_athlete: e.owner_id });
  if (!acct) return "ignored:unknown_athlete";

  if (e.object_type === "athlete") {
    if (e.updates?.authorized !== "false") return "ignored:athlete_update";
    // Unsigned event: only disconnect if Strava really refuses this user's tokens now.
    try {
      const token = await accessToken(s, db, { ...acct, needs_reauth: false });
      await stravaGet(s, token, "/athlete");
      return "ignored:still_authorized";
    } catch (err) {
      if (!(err instanceof StravaReauth)) throw err;
      await db.rpc("onyx_strava_disconnect", { p_user: acct.user_id, p_delete_data: false });
      return "deauthorized";
    }
  }
  if (e.object_type !== "activity") return "ignored:object_type";

  const token = await accessToken(s, db, acct);
  const a = await stravaGet<StravaActivity>(s, token, `/activities/${e.object_id}`);
  if (e.aspect_type === "delete") {
    if (a) return "ignored:still_exists";
    const gone = await db.rpc<boolean>("onyx_delete_source_workout", { p_user: acct.user_id, p_source: "strava", p_external_id: String(e.object_id) });
    return gone ? "deleted" : "ignored:not_imported";
  }
  if (!a || (a.athlete?.id !== undefined && a.athlete.id !== e.owner_id)) return "ignored:not_visible";
  const w = toWorkout(a);
  if (!w) return "ignored:unusable";
  const r = await importer(db)(acct.user_id, `strava:evt:${e.object_id}:${e.aspect_type}:${e.event_time ?? 0}`, [w], acct.connection_id);
  await db.rpc("onyx_strava_mark", { p_user: acct.user_id, p_newest: w.started_at, p_synced_at: new Date(nowMs(s)).toISOString() });
  return r.inserted ? "inserted" : r.updated ? "updated" : "duplicate";
}

// ---------------------------------------------------------------- HTTP handlers

interface State {
  k: "strava";
  u: string;
  n: string;
  e: number;
}

/** Separate key from the consent form, so neither kind of state can stand in for the other. */
const stateKey = (cfg: Config) => `${cfg.formKey}:strava-state`;

export function redirectUri(cfg: Config) {
  return `${cfg.base}/strava/callback`;
}

/** POST /api/v1/strava/authorize (signed-in Onyx user) → the Strava consent URL. */
export function authorizeUrl(s: StravaDeps, cfg: Config, userId: string): string {
  const state = sign(stateKey(cfg), { k: "strava", u: userId, n: randomUUID(), e: Math.floor(nowMs(s) / 1000) + 600 } satisfies State);
  const q = new URLSearchParams({ client_id: s.cfg.clientId, redirect_uri: redirectUri(cfg), response_type: "code", approval_prompt: "auto", scope: SCOPE, state });
  return `${STRAVA_AUTHORIZE}?${q}`;
}

const back = (cfg: Config, outcome: string) =>
  new Response(null, { status: 302, headers: { Location: `${cfg.appUrl}/?strava=${outcome}#health`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

/** GET /strava/callback: Strava sends the browser here after consent. */
export async function callback(s: StravaDeps, cfg: Config, db: Db, req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const st = verify<State>(stateKey(cfg), q.get("state") || "");
  if (!st || st.k !== "strava" || typeof st.u !== "string" || st.e < nowMs(s) / 1000) return back(cfg, "expired");
  if (!(await db.rpc<boolean>("onyx_consume_nonce", { p_hash: sha256(`strava:${st.n}`), p_ttl_s: 900 }))) return back(cfg, "expired");
  if (q.get("error")) return back(cfg, "denied");
  const granted = (q.get("scope") || "").split(",");
  if (!granted.includes("activity:read_all") && !granted.includes("activity:read")) return back(cfg, "scope");
  const code = q.get("code") || "";
  if (!/^[A-Za-z0-9]{10,200}$/.test(code)) return back(cfg, "error");
  try {
    const { status, body } = await postToken(s, { code, grant_type: "authorization_code" });
    const athlete = body.athlete?.id;
    if (status !== 200 || !body.access_token || !body.refresh_token || !body.expires_at || !Number.isSafeInteger(athlete)) return back(cfg, "error");
    const r = await db.rpc<{ error?: string }>("onyx_strava_save", {
      p_user: st.u,
      p_athlete: athlete,
      p_scope: granted.filter((g) => /^[a-z_:]{1,40}$/.test(g)).join(","),
      p_access: seal(s.cfg.tokenKey, body.access_token),
      p_refresh: seal(s.cfg.tokenKey, body.refresh_token),
      p_expires: new Date(body.expires_at * 1000).toISOString(),
    });
    return back(cfg, r.error === "athlete_taken" ? "taken" : "connected");
  } catch {
    return back(cfg, "error");
  }
}

/** GET /strava/webhook: subscription validation handshake. */
export function webhookChallenge(s: StravaDeps, req: Request): Response {
  const q = new URL(req.url).searchParams;
  const tok = q.get("hub.verify_token") || "";
  const challenge = q.get("hub.challenge") || "";
  if (q.get("hub.mode") !== "subscribe" || !challenge || challenge.length > 200 || sha256(tok) !== sha256(s.cfg.verifyToken)) return json({ error: "forbidden" }, 403);
  return json({ "hub.challenge": challenge });
}

/** POST /strava/webhook: acknowledge fast, then confirm the event with Strava. */
export async function webhookEvent(s: StravaDeps, db: Db, req: Request): Promise<Response> {
  if (Number(req.headers.get("content-length") || 0) > 10_000) return json({ error: "payload_too_large" }, 413);
  let e: WebhookEvent;
  try {
    const text = await req.text();
    if (text.length > 10_000) return json({ error: "payload_too_large" }, 413);
    e = JSON.parse(text) as WebhookEvent;
    if (!e || typeof e !== "object") throw new Error();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (s.cfg.subscriptionId !== null && e.subscription_id !== s.cfg.subscriptionId) return json({ ok: true, result: "ignored:subscription" });
  const work = processEvent(s, db, e).catch((err) => {
    // No event or health data in logs, just the failure class.
    console.error(`onyx-api: strava event failed (${err instanceof Error ? err.constructor.name : "error"})`);
    return "failed";
  });
  if (s.defer) {
    s.defer(work);
    return json({ ok: true });
  }
  return json({ ok: true, result: await work });
}

export async function status(db: Db, userId: string): Promise<Record<string, unknown>> {
  const a = await getAccount(db, userId);
  return {
    enabled: true,
    connected: !!a,
    needs_reauth: a?.needs_reauth ?? false,
    last_sync_at: a?.last_sync_at ?? null,
    scope: a?.scope ?? null,
  };
}

/** Maps Strava failures to API responses. */
export function stravaError(e: unknown, h: Record<string, string>): Response | null {
  if (e instanceof StravaReauth) return json({ error: "strava_reauth_required", error_description: "Strava access ended. Reconnect Strava in Onyx." }, 409, h);
  if (e instanceof StravaRateLimited) return json({ error: "strava_rate_limited", error_description: "Strava is busy. Try again in 15 minutes." }, 503, { "Retry-After": "900", ...h });
  if (e instanceof StravaUnavailable) return json({ error: "strava_unavailable", error_description: "Couldn't reach Strava. Try again shortly." }, 502, h);
  return null;
}
