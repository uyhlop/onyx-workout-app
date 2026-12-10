/**
 * OAuth 2.1 authorization server for the Onyx MCP connector.
 *
 * - Authorization code + PKCE (S256 only), public clients only.
 * - Clients identify themselves with a Client ID Metadata Document (an https
 *   URL, as ChatGPT does) or register dynamically (RFC 7591).
 * - Resource indicators (RFC 8707): tokens are bound to the MCP endpoint.
 * - `iss` in the authorization response (RFC 9207).
 * - Opaque tokens, stored hashed; refresh tokens rotate and reuse revokes the grant.
 */
import { allow, clientIp, SCOPES, type PasswordCheck } from "./auth.js";
import type { Config } from "./config.js";
import { randomToken, sha256, sign, verify } from "./crypto.js";
import type { Db } from "./db.js";
import { html, json, oauthError } from "./http.js";

export interface OAuthDeps {
  db: Db;
  cfg: Config;
  checkPassword: PasswordCheck;
  /** Fetches a client metadata document. Injected for tests. */
  fetchMetadata?: (url: string) => Promise<unknown>;
}

interface Client {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  registration: "dcr" | "cimd";
  refreshed_at: string;
}

const SUPPORTED_SCOPES = [SCOPES.read, SCOPES.write, SCOPES.offline];
const DEFAULT_SCOPE = `${SCOPES.read} ${SCOPES.write} ${SCOPES.offline}`;

// ------------------------------------------------------------------ metadata

export function protectedResourceMetadata(cfg: Config) {
  return {
    resource: cfg.resource,
    authorization_servers: [cfg.base],
    // MCP: don't advertise offline_access here; refresh tokens are issued regardless.
    scopes_supported: [SCOPES.read, SCOPES.write],
    bearer_methods_supported: ["header"],
    resource_name: "Onyx workouts",
    resource_documentation: `${cfg.base}/`,
  };
}

export function authorizationServerMetadata(cfg: Config) {
  return {
    issuer: cfg.base,
    authorization_endpoint: `${cfg.base}/oauth/authorize`,
    token_endpoint: `${cfg.base}/oauth/token`,
    registration_endpoint: `${cfg.base}/oauth/register`,
    revocation_endpoint: `${cfg.base}/oauth/revoke`,
    scopes_supported: SUPPORTED_SCOPES,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

// ------------------------------------------------------------------ clients

/** Redirect URIs we accept: https anywhere, or http on loopback (desktop/CLI MCP clients). No fragments. */
export function validRedirectUri(u: string): boolean {
  if (typeof u !== "string" || u.length > 500) return false;
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
}

/** A client_id URL we're willing to fetch: https, a DNS name (no IP literals / localhost), no credentials. */
export function fetchableClientIdUrl(id: string): boolean {
  let u: URL;
  try {
    u = new URL(id);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.hash || u.port) return false;
  const h = u.hostname;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal") || h.endsWith(".local")) return false;
  if (/^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return false;
  return u.pathname.length > 1 && id.length <= 300;
}

async function defaultFetchMetadata(url: string): Promise<unknown> {
  const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`metadata fetch ${r.status}`);
  const len = Number(r.headers.get("content-length") || 0);
  if (len > 20_000) throw new Error("metadata too large");
  const text = await r.text();
  if (text.length > 20_000) throw new Error("metadata too large");
  return JSON.parse(text);
}

export async function resolveClient(d: OAuthDeps, clientId: string): Promise<Client | null> {
  if (!clientId || clientId.length > 300) return null;
  const known = await d.db.rpc<Client | null>("onyx_oauth_client", { p_client_id: clientId });
  if (!clientId.startsWith("https://")) return known;
  // Client ID Metadata Document: refresh at most daily.
  if (known && Date.now() - Date.parse(known.refreshed_at) < 86_400_000) return known;
  if (!fetchableClientIdUrl(clientId)) return null;
  try {
    const doc = (await (d.fetchMetadata ?? defaultFetchMetadata)(clientId)) as Record<string, unknown>;
    if (!doc || doc.client_id !== clientId) return null;
    const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter((x): x is string => typeof x === "string") : [];
    if (!uris.length || uris.length > 10 || !uris.every(validRedirectUri)) return null;
    // Public client required. ChatGPT's document prefers private_key_jwt but lists "none" as supported,
    // and this server only offers "none", so that is what it will use.
    const methods = [doc.token_endpoint_auth_method, ...(Array.isArray(doc.token_endpoint_auth_methods_supported) ? doc.token_endpoint_auth_methods_supported : [])];
    if (doc.token_endpoint_auth_method && !methods.includes("none")) return null;
    const name = typeof doc.client_name === "string" && doc.client_name.trim() ? doc.client_name.trim().slice(0, 120) : new URL(clientId).hostname;
    await d.db.rpc("onyx_oauth_register_client", { p_client_id: clientId, p_name: name, p_redirect_uris: uris, p_registration: "cimd" });
    return { client_id: clientId, client_name: name, redirect_uris: uris, registration: "cimd", refreshed_at: new Date().toISOString() };
  } catch {
    return known; // keep working with the last good copy if the document is briefly unreachable
  }
}

/** RFC 7591 dynamic registration (public clients only). */
export async function register(d: OAuthDeps, req: Request): Promise<Response> {
  if (!(await allow(d.db, `dcr:${clientIp(req)}`, 20, 3600))) return oauthError("slow_down", "Too many registrations", 429);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return oauthError("invalid_client_metadata", "Body must be JSON");
  }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (!uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && validRedirectUri(u)))
    return oauthError("invalid_redirect_uri", "redirect_uris must be https (or http on localhost) without fragments");
  const method = body.token_endpoint_auth_method ?? "none";
  if (method !== "none") return oauthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method=none) are supported");
  const grants = Array.isArray(body.grant_types) ? body.grant_types : ["authorization_code"];
  if (!grants.every((g) => g === "authorization_code" || g === "refresh_token")) return oauthError("invalid_client_metadata", "Unsupported grant_types");
  const name = (typeof body.client_name === "string" && body.client_name.trim() ? body.client_name.trim() : "MCP client").slice(0, 120);
  const clientId = randomToken("onyx_c_", 16);
  await d.db.rpc("onyx_oauth_register_client", { p_client_id: clientId, p_name: name, p_redirect_uris: uris, p_registration: "dcr" });
  return json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
  );
}

// ------------------------------------------------------------------ authorize

interface AuthzRequest {
  client_id: string;
  redirect_uri: string;
  state: string | null;
  code_challenge: string;
  scope: string;
  resource: string;
  exp: number;
}

function redirectWith(uri: string, params: Record<string, string | null>): Response {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return new Response(null, { status: 303, headers: { Location: u.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

function normalizeScope(raw: string | null): string | null {
  if (!raw || !raw.trim()) return DEFAULT_SCOPE;
  const parts = [...new Set(raw.split(/\s+/).filter(Boolean))];
  const known = parts.filter((p) => (SUPPORTED_SCOPES as string[]).includes(p));
  // Ignore unknown scopes (e.g. "openid") rather than failing, but require at least one Onyx scope.
  if (!known.some((p) => p === SCOPES.read || p === SCOPES.write)) return known.length ? `${SCOPES.read} ${known.join(" ")}` : null;
  return known.join(" ");
}

/** Validates the request. Errors about client/redirect are shown, never redirected (RFC 6749 §4.1.2.1). */
async function parseAuthorize(d: OAuthDeps, p: URLSearchParams): Promise<{ ok: AuthzRequest; client: Client } | { show: string } | { redirect: Response }> {
  const clientId = p.get("client_id") || "";
  const redirectUri = p.get("redirect_uri") || "";
  const client = await resolveClient(d, clientId);
  if (!client) return { show: "This app isn't registered with Onyx, or its registration couldn't be verified." };
  if (!client.redirect_uris.includes(redirectUri)) return { show: "This app asked to send you to an address it didn't register." };
  const state = p.get("state");
  const err = (error: string, description: string) => ({
    redirect: redirectWith(redirectUri, { error, error_description: description, state, iss: d.cfg.base }),
  });
  if (p.get("response_type") !== "code") return err("unsupported_response_type", "response_type must be code");
  const challenge = p.get("code_challenge") || "";
  if (p.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return err("invalid_request", "PKCE with S256 is required");
  const resource = p.get("resource") || d.cfg.resource;
  if (resource !== d.cfg.resource && resource !== d.cfg.base) return err("invalid_target", "Unknown resource");
  const scope = normalizeScope(p.get("scope"));
  if (!scope) return err("invalid_scope", "Request onyx.read and/or onyx.write");
  if (state && state.length > 1000) return err("invalid_request", "state too long");
  return {
    ok: { client_id: clientId, redirect_uri: redirectUri, state, code_challenge: challenge, scope, resource: d.cfg.resource, exp: Date.now() + 10 * 60_000 },
    client,
  };
}

const SCOPE_TEXT: Record<string, string> = {
  [SCOPES.read]: "See your workouts, weekly totals, cardio progress, training history and sync status",
  [SCOPES.write]: "Log, import, edit and delete workouts in your Onyx account",
  [SCOPES.offline]: "Stay connected until you disconnect it",
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function consentPage(d: OAuthDeps, client: Client, a: AuthzRequest, opts: { error?: string; email?: string } = {}): Response {
  const host = new URL(a.redirect_uri).host;
  const signed = sign(d.cfg.formKey, a);
  const scopes = a.scope
    .split(" ")
    .filter((s) => s !== SCOPES.offline)
    .map((s) => `<li>${esc(SCOPE_TEXT[s] ?? s)}</li>`)
    .join("");
  const body = `
<main>
  <p class="brand">ONYX</p>
  <h1>Connect ${esc(client.client_name)} to Onyx?</h1>
  <p class="muted">${esc(client.client_name)} (${esc(host)}) is asking to:</p>
  <ul>${scopes}</ul>
  <p class="muted small">${esc(client.client_name)} stays connected until you disconnect it in Onyx → Settings → Connections &amp; imports.</p>
  <p class="muted small">Health data you share with ${esc(client.client_name)} is handled under its own privacy terms. Onyx never shares your password.</p>
  <form method="post" action="/oauth/authorize">
    <input type="hidden" name="req" value="${esc(signed)}">
    <label>Email<input name="email" type="email" autocomplete="email" required value="${esc(opts.email ?? "")}"></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    ${opts.error ? `<p class="error" role="alert">${esc(opts.error)}</p>` : ""}
    <button name="action" value="allow" class="primary">Sign in and allow</button>
    <button name="action" value="deny" formnovalidate>Cancel</button>
  </form>
  <p class="muted small">No account yet? <a href="${esc(d.cfg.appUrl)}/#settings" target="_blank" rel="noopener">Create one in Onyx</a>, confirm your email, then come back.</p>
</main>`;
  return html(`Connect ${client.client_name} — Onyx`, body, { formAction: new URL(a.redirect_uri).origin });
}

export async function authorizeGet(d: OAuthDeps, req: Request): Promise<Response> {
  const p = new URL(req.url).searchParams;
  const r = await parseAuthorize(d, p);
  if ("show" in r) return html("Onyx", `<main><p class="brand">ONYX</p><h1>Can't connect</h1><p>${esc(r.show)}</p></main>`, { status: 400 });
  if ("redirect" in r) return r.redirect;
  return consentPage(d, r.client, r.ok);
}

export async function authorizePost(d: OAuthDeps, req: Request): Promise<Response> {
  const ct = req.headers.get("content-type") || "";
  if (!ct.startsWith("application/x-www-form-urlencoded")) return html("Onyx", "<main><h1>Bad request</h1></main>", { status: 400 });
  // Same-origin form posts only (defence in depth on top of the signed state).
  // Some browsers still send `Origin: null` (privacy settings, in-app browsers); accept it only when
  // Fetch Metadata doesn't mark the post as cross-site.
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  const sameOrigin = !origin || origin === d.cfg.base || (origin === "null" && (!site || site === "same-origin"));
  if (!sameOrigin)
    return html("Onyx", "<main><p class='brand'>ONYX</p><h1>Can't continue</h1><p>This sign-in form was sent from another site. Go back to the app and start connecting again.</p></main>", { status: 403 });
  const f = new URLSearchParams(await req.text());
  const a = verify<AuthzRequest>(d.cfg.formKey, f.get("req") || "");
  if (!a || a.exp < Date.now()) return html("Onyx", "<main><p class='brand'>ONYX</p><h1>This page expired</h1><p>Go back to the app and start connecting again.</p></main>", { status: 400 });
  const client = await resolveClient(d, a.client_id);
  if (!client || !client.redirect_uris.includes(a.redirect_uri)) return html("Onyx", "<main><h1>Can't connect</h1></main>", { status: 400 });
  if (f.get("action") !== "allow") return redirectWith(a.redirect_uri, { error: "access_denied", error_description: "The user declined", state: a.state, iss: d.cfg.base });

  const email = (f.get("email") || "").trim().toLowerCase().slice(0, 320);
  const password = f.get("password") || "";
  const ip = clientIp(req);
  if (!(await allow(d.db, `login-ip:${ip}`, 20, 600)) || !(await allow(d.db, `login-email:${email}`, 8, 600)))
    return consentPage(d, client, a, { email, error: "Too many attempts. Wait 10 minutes and try again." });
  const userId = email && password ? await d.checkPassword(email, password) : null;
  if (!userId) return consentPage(d, client, a, { email, error: "Email or password is incorrect, or the email isn't confirmed yet." });

  const code = randomToken("onyx_ac_");
  await d.db.rpc("onyx_oauth_create_code", {
    p_code_hash: sha256(code),
    p_client_id: a.client_id,
    p_user: userId,
    p_redirect_uri: a.redirect_uri,
    p_challenge: a.code_challenge,
    p_scope: a.scope,
    p_resource: a.resource,
    p_ttl_s: 300,
  });
  return redirectWith(a.redirect_uri, { code, state: a.state, iss: d.cfg.base });
}

// ------------------------------------------------------------------ token

async function formOrJson(req: Request): Promise<URLSearchParams> {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    const j = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return new URLSearchParams(Object.entries(j).filter(([, v]) => typeof v === "string") as [string, string][]);
  }
  return new URLSearchParams(await req.text());
}

export async function token(d: OAuthDeps, req: Request): Promise<Response> {
  const f = await formOrJson(req);
  const clientId = f.get("client_id") || "";
  if (!(await allow(d.db, `token:${clientIp(req)}`, 60, 60))) return oauthError("slow_down", "Too many requests", 429);
  const client = await resolveClient(d, clientId);
  if (!client) return oauthError("invalid_client", "Unknown client", 401);
  const resource = f.get("resource");
  if (resource && resource !== d.cfg.resource && resource !== d.cfg.base) return oauthError("invalid_target", "Unknown resource");

  const access = randomToken("onyx_at_");
  const refresh = randomToken("onyx_rt_");
  let r: { error?: string; scope?: string; refresh?: boolean };
  const grant = f.get("grant_type");
  if (grant === "authorization_code") {
    r = await d.db.rpc("onyx_oauth_exchange_code", {
      p_code_hash: sha256(f.get("code") || ""),
      p_client_id: clientId,
      p_redirect_uri: f.get("redirect_uri") || "",
      p_verifier: f.get("code_verifier") || "",
      p_access_hash: sha256(access),
      p_access_ttl_s: d.cfg.accessTtlS,
      p_refresh_hash: sha256(refresh),
      p_refresh_ttl_s: d.cfg.refreshTtlS,
    });
  } else if (grant === "refresh_token") {
    r = await d.db.rpc("onyx_oauth_refresh", {
      p_refresh_hash: sha256(f.get("refresh_token") || ""),
      p_client_id: clientId,
      p_scope: f.get("scope") || null,
      p_access_hash: sha256(access),
      p_access_ttl_s: d.cfg.accessTtlS,
      p_new_refresh_hash: sha256(refresh),
      p_refresh_ttl_s: d.cfg.refreshTtlS,
    });
  } else return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token");

  if (r.error) return oauthError(r.error, r.error === "invalid_scope" ? "Scope can only be narrowed" : "The grant is invalid, expired, revoked or was already used");
  return json({
    access_token: access,
    token_type: "Bearer",
    expires_in: d.cfg.accessTtlS,
    scope: r.scope,
    ...(r.refresh ? { refresh_token: refresh } : {}),
  });
}

/** RFC 7009. Always 200, even for unknown tokens. */
export async function revoke(d: OAuthDeps, req: Request): Promise<Response> {
  const f = await formOrJson(req);
  const t = f.get("token");
  const clientId = f.get("client_id") || "";
  if (t && clientId) await d.db.rpc("onyx_oauth_revoke", { p_token_hash: sha256(t), p_client_id: clientId });
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}
