import { allow, authenticate, clientIp, SCOPES, supabasePasswordCheck, supabaseUserLookup, type PasswordCheck, type Principal, type SupabaseUserLookup } from "./auth.js";
import { configFromEnv, type Config } from "./config.js";
import { PostgrestDb, userFacingDbError, type Db } from "./db.js";
import { cors, html, json } from "./http.js";
import { handleMcp, importFor } from "./mcp.js";
import * as oauth from "./oauth.js";
import * as strava from "./strava.js";

export interface Deps {
  db: Db;
  cfg: Config;
  lookupUser: SupabaseUserLookup;
  checkPassword: PasswordCheck;
  fetchMetadata?: (url: string) => Promise<unknown>;
  /** Present only when Strava is configured; every Strava route is off otherwise. */
  strava?: strava.StravaDeps | null;
}

export function depsFromEnv(): Deps {
  const cfg = configFromEnv();
  return {
    cfg,
    db: new PostgrestDb(cfg.supabaseUrl, process.env.ONYX_SUPABASE_SERVICE_KEY!),
    lookupUser: supabaseUserLookup(cfg),
    checkPassword: supabasePasswordCheck(cfg),
    strava: (() => {
      const sc = strava.stravaConfigFromEnv();
      return sc ? { cfg: sc, fetch: (...a: Parameters<typeof fetch>) => fetch(...a), get defer() { return strava.vercelWaitUntil(); } } : null;
    })(),
  };
}

const MAX_BODY = 2_000_000;

/**
 * MCP Streamable HTTP: servers must validate Origin (DNS rebinding). Server-to-server
 * clients (ChatGPT's backend, Claude's) send none; browsers send one. Allow known hosts
 * and loopback (MCP Inspector). The bearer token is still required either way.
 */
const MCP_ORIGINS = [/^https:\/\/(chatgpt\.com|chat\.openai\.com|platform\.openai\.com|claude\.ai)$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
export function mcpOriginAllowed(origin: string | null, cfg: Config): boolean {
  if (!origin) return true;
  return [...MCP_ORIGINS, ...cfg.appOrigins].some((re) => re.test(origin));
}

function unauthorized(cfg: Config, hadToken: boolean, extra: Record<string, string> = {}): Response {
  const params = [`resource_metadata="${cfg.base}/.well-known/oauth-protected-resource/mcp"`, `scope="${SCOPES.read} ${SCOPES.write}"`];
  if (hadToken) params.unshift('error="invalid_token"');
  return json({ error: hadToken ? "invalid_token" : "unauthorized", error_description: "Sign in to Onyx to continue" }, 401, {
    "WWW-Authenticate": `Bearer ${params.join(", ")}`,
    ...extra,
  });
}

async function readJson(req: Request): Promise<{ body?: Record<string, unknown>; error?: Response }> {
  if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return { error: json({ error: "payload_too_large" }, 413) };
  const text = await req.text();
  if (text.length > MAX_BODY) return { error: json({ error: "payload_too_large" }, 413) };
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return { body: v as Record<string, unknown> };
  } catch {
    return { error: json({ error: "invalid_json" }, 400) };
  }
}

const APP_SOURCES = ["apple_health", "health_export", "manual"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** REST API for the iOS companion and the PWA (Supabase session) or OAuth clients. */
async function rest(d: Deps, req: Request, path: string, p: Principal, h: Record<string, string>): Promise<Response> {
  const needs = (s: string) => (p.scopes.has(s) ? null : json({ error: "insufficient_scope", scope: s }, 403, h));
  const q = new URL(req.url).searchParams;
  try {
    if (req.method === "POST" && path === "/api/v1/workouts/import") {
      const deny = needs(SCOPES.write);
      if (deny) return deny;
      const key = req.headers.get("idempotency-key") || "";
      if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) return json({ error: "idempotency_key_required", error_description: "Send an Idempotency-Key header (8-100 chars)" }, 400, h);
      const { body, error } = await readJson(req);
      if (error) return error;
      const workouts = body!.workouts;
      if (!Array.isArray(workouts) || workouts.length === 0 || workouts.length > 500) return json({ error: "workouts must be an array of 1-500 items" }, 400, h);
      let source = String(body!.source ?? "");
      if (p.via === "oauth") source = /chatgpt\.com|openai\.com/i.test(p.clientId) ? "chatgpt" : "mcp";
      else if (!APP_SOURCES.includes(source)) return json({ error: `source must be one of ${APP_SOURCES.join(", ")}` }, 400, h);
      const conn = typeof body!.connection_id === "string" ? body!.connection_id : null;
      if (conn !== null) {
        if (!UUID.test(conn)) return json({ error: "connection_id must be a uuid" }, 400, h);
        if (await d.db.rpc<boolean>("onyx_connection_revoked", { p_user: p.userId, p_id: conn }))
          return json({ error: "connection_revoked", error_description: "Health sync was turned off for this device in Onyx. Reconnect to resume." }, 403, h);
      }
      return json(await importFor(d.db, p, source, workouts, key, conn), 200, h);
    }
    if (req.method === "POST" && path === "/api/v1/metrics/import") {
      const deny = needs(SCOPES.write);
      if (deny) return deny;
      const { body, error } = await readJson(req);
      if (error) return error;
      const source = p.via === "oauth" ? "mcp" : String(body!.source ?? "");
      if (p.via !== "oauth" && !APP_SOURCES.includes(source)) return json({ error: `source must be one of ${APP_SOURCES.join(", ")}` }, 400, h);
      return json(await d.db.rpc("onyx_import_metrics", { p_user: p.userId, p_source: source, p_metrics: body!.metrics ?? [] }), 200, h);
    }
    if (req.method === "POST" && path === "/api/v1/connections") {
      if (p.via !== "supabase") return json({ error: "forbidden" }, 403, h);
      const { body, error } = await readJson(req);
      if (error) return error;
      const kind = String(body!.kind ?? "");
      if (!["apple_health_ios", "health_export"].includes(kind)) return json({ error: "kind must be apple_health_ios or health_export" }, 400, h);
      const label = String(body!.label ?? "").trim().slice(0, 120) || (kind === "apple_health_ios" ? "iPhone" : "Health export");
      return json({ id: await d.db.rpc<string>("onyx_upsert_connection", { p_user: p.userId, p_kind: kind, p_label: label }) }, 200, h);
    }
    if (path === "/api/v1/strava" || path.startsWith("/api/v1/strava/")) {
      if (p.via !== "supabase") return json({ error: "forbidden" }, 403, h);
      const s = d.strava;
      if (req.method === "GET" && path === "/api/v1/strava") return json(s ? await strava.status(d.db, p.userId) : { enabled: false }, 200, h);
      if (!s) return json({ error: "strava_not_configured" }, 404, h);
      try {
        if (req.method === "POST" && path === "/api/v1/strava/authorize") return json({ url: strava.authorizeUrl(s, d.cfg, p.userId) }, 200, h);
        if (req.method === "POST" && path === "/api/v1/strava/sync") {
          if (!(await allow(d.db, `strava-sync:${p.userId}`, 10, 900))) return json({ error: "rate_limited" }, 429, { "Retry-After": "900", ...h });
          const r = await strava.syncUser(s, d.db, p.userId);
          return json(r, r.error ? 404 : 200, h);
        }
        if (req.method === "DELETE" && path === "/api/v1/strava") return json(await strava.disconnect(s, d.db, p.userId, q.get("delete_data") === "true"), 200, h);
      } catch (e) {
        const r = strava.stravaError(e, h);
        if (r) return r;
        throw e;
      }
      return json({ error: "not_found" }, 404, h);
    }
    if (req.method === "GET" && path === "/api/v1/sync-status") {
      const deny = needs(SCOPES.read);
      return deny ?? json(await d.db.rpc("onyx_sync_status", { p_user: p.userId }), 200, h);
    }
    if (req.method === "GET" && path === "/api/v1/workouts") {
      const deny = needs(SCOPES.read);
      if (deny) return deny;
      const limit = Math.min(200, Math.max(1, Number(q.get("limit") || 50) || 50));
      const rows = await d.db.rpc<Record<string, unknown>[]>("onyx_list_workouts", {
        p_user: p.userId,
        p_from: q.get("from"),
        p_to: q.get("to"),
        p_type: q.get("type"),
        p_limit: limit,
      });
      return json({ workouts: rows.map(({ user_id: _u, ...w }) => (void _u, w)) }, 200, h);
    }
    return json({ error: "not_found" }, 404, h);
  } catch (e) {
    const msg = userFacingDbError(e);
    return json({ error: msg ? "invalid_request" : "server_error", error_description: msg ?? "Something went wrong" }, msg ? 400 : 500, h);
  }
}

const LANDING = (cfg: Config) => `<main><p class="brand">ONYX</p><h1>Onyx API</h1>
<p class="muted">Connector endpoint for assistants: <code>${cfg.resource}</code></p>
<p class="muted small">Add it as a custom connector (MCP) in ChatGPT or Claude. You'll sign in with your Onyx account and choose what to allow. Revoke access anytime in Onyx → Settings → Connections &amp; imports.</p></main>`;

export async function handle(d: Deps, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const o = { db: d.db, cfg: d.cfg, checkPassword: d.checkPassword, fetchMetadata: d.fetchMetadata };
  try {
    // ---- discovery (public, cacheable)
    if (req.method === "GET" && (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp"))
      return json(oauth.protectedResourceMetadata(d.cfg), 200, { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" });
    if (req.method === "GET" && (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/oauth-authorization-server/mcp"))
      return json(oauth.authorizationServerMetadata(d.cfg), 200, { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" });

    // ---- OAuth
    if (path === "/oauth/register" && req.method === "POST") return await oauth.register(o, req);
    if (path === "/oauth/authorize" && req.method === "GET") return await oauth.authorizeGet(o, req);
    if (path === "/oauth/authorize" && req.method === "POST") return await oauth.authorizePost(o, req);
    if (path === "/oauth/token" && req.method === "POST") return await oauth.token(o, req);
    if (path === "/oauth/revoke" && req.method === "POST") return await oauth.revoke(o, req);

    // ---- Strava (public: browser redirect + Strava's webhook; both verified inside)
    if (path === "/strava/callback" || path === "/strava/webhook") {
      if (!d.strava) return json({ error: "not_found" }, 404);
      if (!(await allow(d.db, `strava-ip:${clientIp(req)}`, 120, 60))) return json({ error: "rate_limited" }, 429, { "Retry-After": "60" });
      if (path === "/strava/callback" && req.method === "GET") return await strava.callback(d.strava, d.cfg, d.db, req);
      if (path === "/strava/webhook" && req.method === "GET") return strava.webhookChallenge(d.strava, req);
      if (path === "/strava/webhook" && req.method === "POST") return await strava.webhookEvent(d.strava, d.db, req);
      return json({ error: "method_not_allowed" }, 405);
    }

    // ---- MCP
    if (path === "/mcp") {
      if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      if (!mcpOriginAllowed(req.headers.get("origin"), d.cfg)) return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Origin not allowed" } }, 403);
      const p = await authenticate(req, d.db, d.cfg, d.lookupUser);
      if (!p) return unauthorized(d.cfg, !!req.headers.get("authorization"));
      if (!(await allow(d.db, `mcp:${p.userId}`, 120, 60))) return json({ error: "rate_limited" }, 429, { "Retry-After": "60" });
      if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return json({ error: "payload_too_large" }, 413);
      return await handleMcp(d.db, p, req);
    }

    // ---- REST
    if (path.startsWith("/api/v1/")) {
      const h = cors(req, d.cfg.appOrigins);
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
      const p = await authenticate(req, d.db, d.cfg, d.lookupUser);
      if (!p) return unauthorized(d.cfg, !!req.headers.get("authorization"), h);
      if (!(await allow(d.db, `api:${p.userId}`, 60, 60))) return json({ error: "rate_limited" }, 429, { "Retry-After": "60", ...h });
      return await rest(d, req, path, p, h);
    }

    if (path === "/" && req.method === "GET") return html("Onyx API", LANDING(d.cfg));
    return json({ error: "not_found" }, 404);
  } catch {
    // Never echo internals (or request bodies with health data) back or into logs.
    console.error(`onyx-api: unhandled error on ${req.method} ${path}`);
    return json({ error: "server_error" }, 500);
  }
}
