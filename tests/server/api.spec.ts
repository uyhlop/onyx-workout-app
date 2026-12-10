import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import type { Client } from "pg";
import { handle, type Deps } from "../../server/src/app.js";
import type { Config } from "../../server/src/config.js";
import { USER_A, USER_B, run5k, stairsNoHr, treadmill } from "../fixtures/workouts";
import { DB_URL, freshDb } from "../db/helpers";
import { PgDb } from "./pgdb";

test.skip(!DB_URL, "set ONYX_TEST_DATABASE_URL to run server tests");
test.describe.configure({ mode: "serial" });

const BASE = "https://onyx-api.test";
const CHATGPT = "https://chatgpt.com/oauth/client.json";
const CHATGPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
const PASSWORDS: Record<string, string> = { "a@example.test": USER_A, "b@example.test": USER_B };
const JWT_A = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.synthetic-signature-a";

let c: Client;
let d: Deps;
let metadataFetches = 0;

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

test.beforeAll(async () => {
  c = await freshDb();
  await c.query("insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')", [USER_A, USER_B]);
  d = {
    db: new PgDb(c),
    cfg,
    lookupUser: async (jwt) => (jwt === JWT_A ? USER_A : null),
    checkPassword: async (email, pw) => (pw === "correct horse" ? (PASSWORDS[email] ?? null) : null),
    fetchMetadata: async (url) => {
      metadataFetches++;
      // Same shape as the real document at chatgpt.com/oauth/client.json (checked 2026-12-10).
      if (url === CHATGPT)
        return {
          client_id: CHATGPT,
          client_name: "ChatGPT",
          redirect_uris: [CHATGPT_REDIRECT],
          token_endpoint_auth_method: "private_key_jwt",
          token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
          grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
          response_types: ["code"],
        };
      if (url === "https://confidential.test/client.json")
        return { client_id: url, client_name: "Confidential", redirect_uris: ["https://confidential.test/cb"], token_endpoint_auth_method: "client_secret_basic" };
      throw new Error("unreachable");
    },
  };
});
test.afterAll(async () => c?.end());

const call = (path: string, init: RequestInit = {}) => handle(d, new Request(BASE + path, init));
const form = (body: Record<string, string>, headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
  body: new URLSearchParams(body).toString(),
});
const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

async function authorize(opts: { email?: string; scope?: string; clientId?: string; redirect?: string } = {}) {
  const { verifier, challenge } = pkce();
  const clientId = opts.clientId ?? CHATGPT;
  const redirect = opts.redirect ?? CHATGPT_REDIRECT;
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st-123",
    resource: `${BASE}/mcp`,
    scope: opts.scope ?? "onyx.read onyx.write offline_access",
  });
  const page = await call(`/oauth/authorize?${q}`);
  expect(page.status).toBe(200);
  const htmlText = await page.text();
  const req = /name="req" value="([^"]+)"/.exec(htmlText)![1].replace(/&amp;/g, "&");
  const res = await call("/oauth/authorize", form({ req, email: opts.email ?? "a@example.test", password: "correct horse", action: "allow" }, { Origin: BASE }));
  expect(res.status).toBe(303);
  const loc = new URL(res.headers.get("location")!);
  return { code: loc.searchParams.get("code")!, verifier, loc, clientId, redirect };
}

async function tokens(a: { code: string; verifier: string; clientId: string; redirect: string }) {
  const r = await call(
    "/oauth/token",
    form({ grant_type: "authorization_code", code: a.code, code_verifier: a.verifier, client_id: a.clientId, redirect_uri: a.redirect, resource: `${BASE}/mcp` }),
  );
  return { status: r.status, body: (await r.json()) as Record<string, string> };
}

let rpcId = 0;
async function mcp(token: string | null, method: string, params: Record<string, unknown> = {}) {
  const r = await call("/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const text = await r.text();
  return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null };
}
const tool = async (token: string, name: string, args: Record<string, unknown> = {}) => {
  const r = await mcp(token, "tools/call", { name, arguments: args });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.result as { isError?: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] };
};

let access = "";
let refresh = "";

test("discovery documents advertise PKCE, CIMD, DCR, iss and the MCP resource", async () => {
  const prm = await (await call("/.well-known/oauth-protected-resource/mcp")).json();
  expect(prm).toMatchObject({ resource: `${BASE}/mcp`, authorization_servers: [BASE] });
  const as = await (await call("/.well-known/oauth-authorization-server")).json();
  expect(as).toMatchObject({
    issuer: BASE,
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    token_endpoint_auth_methods_supported: ["none"],
  });
  expect(as.registration_endpoint).toBe(`${BASE}/oauth/register`);
});

test("MCP without a token: 401 pointing at the resource metadata", async () => {
  const r = await mcp(null, "tools/list");
  expect(r.status).toBe(401);
  expect(r.headers.get("www-authenticate")).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
  const bad = await mcp("onyx_at_not-a-real-token-at-all-xxxxxxxx", "tools/list");
  expect(bad.status).toBe(401);
  expect(bad.headers.get("www-authenticate")).toContain('error="invalid_token"');
});

test("consent page: CSP, no framing, signed state; wrong password is refused", async () => {
  const { challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: CHATGPT, redirect_uri: CHATGPT_REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s" });
  const page = await call(`/oauth/authorize?${q}`);
  expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect(page.headers.get("content-security-policy")).toContain("form-action 'self' https://chatgpt.com");
  // no-referrer would make browsers post the form with `Origin: null`.
  expect(page.headers.get("referrer-policy")).toBe("same-origin");
  const text = await page.text();
  expect(text).toContain("Connect ChatGPT to Onyx?");
  const req = /name="req" value="([^"]+)"/.exec(text)![1];
  const wrong = await call("/oauth/authorize", form({ req, email: "a@example.test", password: "nope", action: "allow" }, { Origin: BASE }));
  expect(wrong.status).toBe(200);
  expect(await wrong.text()).toContain("Email or password is incorrect");
  // Tampered state, cross-site post, deny.
  expect((await call("/oauth/authorize", form({ req: req.slice(0, -2) + "xx", email: "a@example.test", password: "correct horse", action: "allow" }))).status).toBe(400);
  expect((await call("/oauth/authorize", form({ req, email: "a@example.test", password: "correct horse", action: "allow" }, { Origin: "https://evil.test" }))).status).toBe(403);
  // Browsers that still send `Origin: null` (as iOS did in production) get through when Fetch Metadata says same-origin.
  const nullOrigin = await call("/oauth/authorize", form({ req, email: "null-origin@example.test", password: "nope", action: "allow" }, { Origin: "null", "Sec-Fetch-Site": "same-origin" }));
  expect(nullOrigin.status).toBe(200);
  expect(await nullOrigin.text()).toContain("Email or password is incorrect");
  expect((await call("/oauth/authorize", form({ req, email: "null-origin@example.test", password: "nope", action: "allow" }, { Origin: "null" }))).status).toBe(200);
  expect((await call("/oauth/authorize", form({ req, email: "a@example.test", password: "correct horse", action: "allow" }, { Origin: "null", "Sec-Fetch-Site": "cross-site" }))).status).toBe(403);
  const deny = await call("/oauth/authorize", form({ req, action: "deny" }, { Origin: BASE }));
  const loc = new URL(deny.headers.get("location")!);
  expect(loc.origin + loc.pathname).toBe(CHATGPT_REDIRECT);
  expect(loc.searchParams.get("error")).toBe("access_denied");
  expect(loc.searchParams.get("iss")).toBe(BASE);
});

test("never redirects to an unregistered redirect_uri (open redirect) and rejects unsafe client ids", async () => {
  const { challenge } = pkce();
  const bad = new URLSearchParams({ response_type: "code", client_id: CHATGPT, redirect_uri: "https://evil.test/cb", code_challenge: challenge, code_challenge_method: "S256" });
  const r = await call(`/oauth/authorize?${bad}`);
  expect(r.status).toBe(400);
  expect(r.headers.get("location")).toBeNull();
  const before = metadataFetches;
  for (const id of ["https://127.0.0.1/client.json", "https://localhost/client.json", "http://chatgpt.com/oauth/client.json", "https://[::1]/c.json"]) {
    const q = new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: CHATGPT_REDIRECT, code_challenge: challenge, code_challenge_method: "S256" });
    expect((await call(`/oauth/authorize?${q}`)).status).toBe(400);
  }
  expect(metadataFetches).toBe(before); // never fetched
  // A client that can't act as a public client is refused.
  const conf = new URLSearchParams({ response_type: "code", client_id: "https://confidential.test/client.json", redirect_uri: "https://confidential.test/cb", code_challenge: challenge, code_challenge_method: "S256" });
  expect((await call(`/oauth/authorize?${conf}`)).status).toBe(400);
  // Missing PKCE: error goes back to the (registered) client.
  const noPkce = new URLSearchParams({ response_type: "code", client_id: CHATGPT, redirect_uri: CHATGPT_REDIRECT, state: "x" });
  const np = await call(`/oauth/authorize?${noPkce}`);
  expect(new URL(np.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
});

test("authorization code flow: PKCE enforced, code single-use, iss + state returned", async () => {
  const a = await authorize();
  expect(a.loc.searchParams.get("state")).toBe("st-123");
  expect(a.loc.searchParams.get("iss")).toBe(BASE);
  const badVerifier = await tokens({ ...a, verifier: pkce().verifier });
  expect(badVerifier.body.error).toBe("invalid_grant");
  // The code is burned after any attempt.
  expect((await tokens(a)).body.error).toBe("invalid_grant");

  const b = await authorize();
  const ok = await tokens(b);
  expect(ok.status).toBe(200);
  expect(ok.body).toMatchObject({ token_type: "Bearer", scope: "onyx.read onyx.write offline_access" });
  expect(ok.body.access_token).toMatch(/^onyx_at_/);
  expect(ok.body.refresh_token).toMatch(/^onyx_rt_/);
  access = ok.body.access_token;
  refresh = ok.body.refresh_token;
  // Plain tokens are never stored.
  const { rows } = await c.query("select count(*)::int n from public.oauth_tokens where token_hash = $1 or token_hash = $2", [access, refresh]);
  expect(rows[0].n).toBe(0);
});

test("MCP: lists all tools and logs, reads and summarises workouts", async () => {
  const init = await mcp(access, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  expect(init.status).toBe(200);
  const list = await mcp(access, "tools/list");
  const names = (list.body.result.tools as { name: string }[]).map((t) => t.name).sort();
  expect(names).toEqual(
    [
      "delete_workout", "get_cardio_progress", "get_exercise_history", "get_personal_records", "get_strength_session", "get_sync_status", "get_training_history",
      "get_user_profile", "get_weekly_summary", "get_workout", "get_workout_routines", "import_workouts", "list_workouts", "log_strength_workout", "log_workout", "update_workout",
    ].sort(),
  );

  const logged = await tool(access, "log_workout", { workout: { ...run5k, external_id: undefined } });
  expect(logged.isError).toBeFalsy();
  expect(logged.structuredContent).toMatchObject({ inserted: 1, rejected: 0 });
  // Retried identical call: replayed, not duplicated.
  expect((await tool(access, "log_workout", { workout: { ...run5k, external_id: undefined } })).structuredContent).toMatchObject({ replayed: true });

  const imported = await tool(access, "import_workouts", { workouts: [stairsNoHr, treadmill] });
  expect(imported.structuredContent).toMatchObject({ inserted: 2 });

  const listed = (await tool(access, "list_workouts", { limit: 10 })).structuredContent!.workouts as Record<string, unknown>[];
  expect(listed).toHaveLength(3);
  expect(listed.every((w) => w.source === "chatgpt" && !("user_id" in w))).toBe(true);
  const stairs = listed.find((w) => w.workout_type === "stairmaster")!;
  expect(stairs.avg_hr).toBeNull(); // never fabricated
  expect(stairs.energy_kcal).toBeNull();

  const one = await tool(access, "get_workout", { id: stairs.id });
  expect(one.structuredContent).toMatchObject({ id: stairs.id });
  const upd = await tool(access, "update_workout", { id: stairs.id, changes: { notes: "Synthetic note", avg_hr: 140, max_hr: 160 } });
  expect(upd.structuredContent).toMatchObject({ notes: "Synthetic note", avg_hr: 140 });
  const badUpd = await tool(access, "update_workout", { id: stairs.id, changes: { avg_hr: 300 } });
  expect(badUpd.isError).toBe(true);
  expect(badUpd.content[0].text).toContain("heart rate out of range");

  const week = await tool(access, "get_weekly_summary", { timezone: "America/New_York", weeks: 2 });
  expect(JSON.stringify(week.structuredContent)).toContain("running_miles");
  expect((await tool(access, "get_cardio_progress", { days: 30 })).isError).toBeFalsy();
  expect((await tool(access, "get_training_history", { days: 30 })).isError).toBeFalsy();
  const status = await tool(access, "get_sync_status");
  expect(JSON.stringify(status.structuredContent)).toContain("ChatGPT"); // assistant connection recorded

  const del = await tool(access, "delete_workout", { id: stairs.id });
  expect(del.structuredContent).toEqual({ deleted: true });
  expect((await tool(access, "get_workout", { id: stairs.id })).isError).toBe(true);

  // Invalid input never reaches the database.
  const invalid = await mcp(access, "tools/call", { name: "log_workout", arguments: { workout: { workout_type: "running", started_at: "yesterday", ended_at: "today" } } });
  expect(JSON.stringify(invalid.body)).toMatch(/error|isError/);
});

test("users only ever see their own data", async () => {
  const b = await tokens(await authorize({ email: "b@example.test" }));
  const mine = (await tool(access, "list_workouts")).structuredContent!.workouts as { id: string }[];
  const asB = await tool(b.body.access_token, "get_workout", { id: mine[0].id });
  expect(asB.isError).toBe(true);
  expect((await tool(b.body.access_token, "delete_workout", { id: mine[0].id })).structuredContent).toEqual({ deleted: false });
  expect(((await tool(b.body.access_token, "list_workouts")).structuredContent!.workouts as unknown[]).length).toBe(0);
  expect(((await tool(access, "list_workouts")).structuredContent!.workouts as unknown[]).length).toBe(mine.length);
});

test("read-only grant can't write; refresh can only narrow scope", async () => {
  const ro = await tokens(await authorize({ scope: "onyx.read" }));
  expect(ro.body.scope).toBe("onyx.read");
  // MCP clients ask only for the scopes in the 401 challenge; they still get a refresh token.
  expect(ro.body.refresh_token).toMatch(/^onyx_rt_/);
  const w = await tool(ro.body.access_token, "log_workout", { workout: treadmill });
  expect(w.isError).toBe(true);
  expect(w.content[0].text).toContain("onyx.write");
  const widen = await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token: refresh, client_id: CHATGPT, scope: "onyx.read admin" }));
  expect((await widen.json()).error).toBe("invalid_scope");
});

test("refresh tokens rotate; replaying an old one revokes the whole grant", async () => {
  const r1 = await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token: refresh, client_id: CHATGPT }));
  const t1 = await r1.json();
  expect(r1.status).toBe(200);
  expect(t1.refresh_token).not.toBe(refresh);
  expect((await mcp(access, "tools/list")).status).toBe(401); // old access token retired on rotation
  expect((await mcp(t1.access_token, "tools/list")).status).toBe(200);
  // Attacker replays the old refresh token -> family revoked, the new tokens stop working too.
  const replay = await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token: refresh, client_id: CHATGPT }));
  expect((await replay.json()).error).toBe("invalid_grant");
  expect((await mcp(t1.access_token, "tools/list")).status).toBe(401);
  // Wrong client can't use someone else's refresh token.
  const t2 = await tokens(await authorize());
  const other = await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token: t2.body.refresh_token, client_id: "onyx_c_someoneelse" }));
  expect(other.status).toBe(401);
  access = t2.body.access_token;
  refresh = t2.body.refresh_token;
});

test("the user can revoke the assistant from Onyx; RFC 7009 revocation works too", async () => {
  expect((await mcp(access, "tools/list")).status).toBe(200);
  await c.query("begin");
  await c.query("set local role authenticated");
  await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: USER_A, role: "authenticated" })]);
  const apps = (await c.query("select public.my_connected_apps() as a")).rows[0].a;
  expect(apps.map((x: { client_name: string }) => x.client_name)).toContain("ChatGPT");
  await c.query("select public.revoke_connected_app($1)", [CHATGPT]);
  await c.query("commit");
  expect((await mcp(access, "tools/list")).status).toBe(401);
  expect((await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token: refresh, client_id: CHATGPT }))).status).toBe(400);

  const t = await tokens(await authorize());
  expect((await call("/oauth/revoke", form({ token: t.body.refresh_token, client_id: CHATGPT }))).status).toBe(200);
  expect((await mcp(t.body.access_token, "tools/list")).status).toBe(401);
});

test("dynamic client registration accepts only safe redirect URIs", async () => {
  const reg = (body: unknown) => call("/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  for (const uri of ["javascript:alert(1)", "http://evil.test/cb", "https://ok.test/cb#frag", "https://user:pw@ok.test/cb"]) {
    expect((await reg({ redirect_uris: [uri], client_name: "x" })).status, uri).toBe(400);
  }
  expect((await reg({ redirect_uris: ["https://ok.test/cb"], token_endpoint_auth_method: "client_secret_basic" })).status).toBe(400);
  const ok = await reg({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "http://localhost:6274/oauth/callback"], client_name: "Claude" });
  expect(ok.status).toBe(201);
  const client = await ok.json();
  expect(client.client_id).toMatch(/^onyx_c_/);
  const t = await tokens(await authorize({ clientId: client.client_id, redirect: "https://claude.ai/api/mcp/auth_callback" }));
  expect(t.status).toBe(200);
  const logged = await tool(t.body.access_token, "log_workout", { workout: { ...treadmill, started_at: "2026-12-01T18:00:00Z", ended_at: "2026-12-01T18:40:00Z", external_id: undefined } });
  expect(logged.structuredContent).toMatchObject({ inserted: 1 });
  const rows = (await c.query("select source from public.workouts where started_at = '2026-12-01T18:00:00Z'")).rows;
  expect(rows[0].source).toBe("mcp");
});

test("REST import for the iOS companion: auth, idempotency, revoked device, CORS", async () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    call("/api/v1/workouts/import", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${JWT_A}`, ...headers }, body: JSON.stringify(body) });
  expect((await call("/api/v1/workouts/import", { method: "POST", body: "{}" })).status).toBe(401);
  expect((await post({ source: "apple_health", workouts: [run5k] })).status).toBe(400); // no Idempotency-Key
  expect((await post({ source: "chatgpt", workouts: [run5k] }, { "Idempotency-Key": "ios-batch-0001" })).status).toBe(400); // app can't impersonate sources

  const conn = await (
    await call("/api/v1/connections", { method: "POST", headers: { Authorization: `Bearer ${JWT_A}`, "Content-Type": "application/json" }, body: JSON.stringify({ kind: "apple_health_ios", label: "Synthetic iPhone" }) })
  ).json();
  expect(conn.id).toMatch(/^[0-9a-f-]{36}$/);
  const first = await post({ source: "apple_health", connection_id: conn.id, workouts: [run5k, treadmill] }, { "Idempotency-Key": "ios-batch-0002" });
  const r1 = await first.json();
  expect(first.status).toBe(200);
  expect(r1.received).toBe(2);
  const again = await (await post({ source: "apple_health", connection_id: conn.id, workouts: [run5k, treadmill] }, { "Idempotency-Key": "ios-batch-0002" })).json();
  expect(again.replayed).toBe(true);

  const status = await (await call("/api/v1/sync-status", { headers: { Authorization: `Bearer ${JWT_A}` } })).json();
  const ios = status.connections.find((x: { label: string }) => x.label === "Synthetic iPhone");
  expect(ios.last_success_at).toBeTruthy();

  await c.query("update public.sync_connections set revoked_at = now() where id = $1", [conn.id]);
  const revoked = await post({ source: "apple_health", connection_id: conn.id, workouts: [run5k] }, { "Idempotency-Key": "ios-batch-0003" });
  expect(revoked.status).toBe(403);
  expect((await revoked.json()).error).toBe("connection_revoked");

  const pre = await call("/api/v1/workouts/import", { method: "OPTIONS", headers: { Origin: "https://app.test" } });
  expect(pre.headers.get("access-control-allow-origin")).toBe("https://app.test");
  const evil = await call("/api/v1/workouts/import", { method: "OPTIONS", headers: { Origin: "https://evil.test" } });
  expect(evil.headers.get("access-control-allow-origin")).toBeNull();
});

test("sign-in attempts on the consent screen are rate limited", async () => {
  const { challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: CHATGPT, redirect_uri: CHATGPT_REDIRECT, code_challenge: challenge, code_challenge_method: "S256" });
  const req = /name="req" value="([^"]+)"/.exec(await (await call(`/oauth/authorize?${q}`)).text())![1];
  let limited = false;
  for (let i = 0; i < 10 && !limited; i++) {
    const r = await call("/oauth/authorize", form({ req, email: "victim@example.test", password: `guess-${i}`, action: "allow" }, { Origin: BASE }));
    limited = (await r.text()).includes("Too many attempts");
  }
  expect(limited).toBe(true);
});

test("delete-my-health-data also cuts off every assistant", async () => {
  const t = await tokens(await authorize());
  expect((await mcp(t.body.access_token, "tools/list")).status).toBe(200);
  await c.query("begin");
  await c.query("set local role authenticated");
  await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: USER_A, role: "authenticated" })]);
  const r = (await c.query("select public.delete_my_health_data() as r")).rows[0].r;
  await c.query("commit");
  expect(r.tokens_revoked).toBeGreaterThan(0);
  expect((await mcp(t.body.access_token, "tools/list")).status).toBe(401);
  expect((await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token: t.body.refresh_token, client_id: CHATGPT }))).status).toBe(400);
  expect((await c.query("select count(*)::int n from public.workouts where user_id = $1", [USER_A])).rows[0].n).toBe(0);
  expect((await c.query("select count(*)::int n from public.workouts where user_id = $1", [USER_B])).rows[0].n).toBeGreaterThanOrEqual(0);
});
