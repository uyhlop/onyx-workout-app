import type { Config } from "./config.js";
import { sha256 } from "./crypto.js";
import type { Db } from "./db.js";

export const SCOPES = { read: "onyx.read", write: "onyx.write", offline: "offline_access" } as const;

export interface Principal {
  userId: string;
  /** OAuth client, or "onyx-app" for a signed-in Onyx user (PWA / iOS companion). */
  clientId: string;
  scopes: Set<string>;
  via: "oauth" | "supabase";
}

/** Checks a Supabase user access token (signed-in PWA or iOS app). Injected so tests can fake it. */
export type SupabaseUserLookup = (jwt: string) => Promise<string | null>;

export function supabaseUserLookup(cfg: Config): SupabaseUserLookup {
  const cache = new Map<string, { uid: string | null; until: number }>();
  return async (jwt) => {
    const key = sha256(jwt);
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.uid;
    const r = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    const uid = r && r.ok ? (((await r.json()) as { id?: string }).id ?? null) : null;
    if (cache.size > 1000) cache.clear();
    cache.set(key, { uid, until: Date.now() + (uid ? 60_000 : 10_000) });
    return uid;
  };
}

/** Verifies email + password with Supabase Auth (consent screen). Returns the user id or null. */
export type PasswordCheck = (email: string, password: string) => Promise<string | null>;

export function supabasePasswordCheck(cfg: Config): PasswordCheck {
  return async (email, password) => {
    const r = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!r || !r.ok) return null;
    const j = (await r.json()) as { user?: { id?: string }; refresh_token?: string; access_token?: string };
    // We only needed to confirm the password; end the Supabase session we just created.
    if (j.access_token)
      await fetch(`${cfg.supabaseUrl}/auth/v1/logout?scope=local`, {
        method: "POST",
        headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${j.access_token}` },
      }).catch(() => {});
    return j.user?.id ?? null;
  };
}

export async function authenticate(req: Request, db: Db, cfg: Config, lookup: SupabaseUserLookup): Promise<Principal | null> {
  const h = req.headers.get("authorization") || "";
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,4096})$/i.exec(h.trim());
  if (!m) return null;
  const token = m[1];
  if (token.startsWith("onyx_at_")) {
    const r = await db.rpc<{ user_id: string; client_id: string; scope: string } | null>("onyx_oauth_authenticate", {
      p_access_hash: sha256(token),
      p_resource: cfg.resource,
    });
    if (!r) return null;
    return { userId: r.user_id, clientId: r.client_id, scopes: new Set(r.scope.split(" ")), via: "oauth" };
  }
  if (token.split(".").length === 3) {
    const uid = await lookup(token);
    if (!uid) return null;
    return { userId: uid, clientId: "onyx-app", scopes: new Set([SCOPES.read, SCOPES.write]), via: "supabase" };
  }
  return null;
}

/** Fixed-window limiter backed by Postgres (works across serverless instances). */
export async function allow(db: Db, key: string, limit: number, windowS: number): Promise<boolean> {
  return db.rpc<boolean>("onyx_rate_limit", { p_key: sha256(key), p_limit: limit, p_window_s: windowS });
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "unknown").trim();
}
