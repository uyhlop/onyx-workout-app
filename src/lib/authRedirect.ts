/**
 * Where Supabase may send people back to after email links, and where the app
 * may send them after that. Pure functions: unit-tested.
 */

/** Production origin. Email links must never point at localhost in production. */
export const PRODUCTION_ORIGIN = (process.env.NEXT_PUBLIC_SITE_URL || "https://workout-app-iota-six-71.vercel.app").replace(/\/+$/, "");

const ALLOWED_ORIGINS: RegExp[] = [
  /^https:\/\/workout-app-iota-six-71\.vercel\.app$/,
  /^https:\/\/workout-app-[a-z0-9-]+-uyhlops-projects\.vercel\.app$/, // Vercel previews
  /^http:\/\/localhost:(3000|4173)$/,
];

/** Origin to put in emailRedirectTo: the current one if it's a known Onyx origin, else production. */
export function redirectOrigin(current: string | undefined | null): string {
  const o = (current || "").replace(/\/+$/, "");
  const extra = PRODUCTION_ORIGIN;
  if (o === extra || ALLOWED_ORIGINS.some((re) => re.test(o))) return o;
  return extra;
}

export function callbackUrl(current: string | undefined | null, kind: "callback" | "reset" = "callback"): string {
  return `${redirectOrigin(current)}/auth/${kind}`;
}

/**
 * Post-login destination from an untrusted `next` parameter. Only same-app
 * paths/hashes are allowed: no schemes, no protocol-relative URLs, no
 * backslashes or control characters (open-redirect protection).
 */
export function safeNext(next: string | null | undefined): string {
  if (!next) return "/";
  let v = next;
  try {
    v = decodeURIComponent(next);
  } catch {
    return "/";
  }
  if (v.length > 200) return "/";
  if (/[\\\u0000-\u001f\u007f]/.test(v)) return "/";
  if (v.startsWith("#")) return /^#[a-z0-9-]*$/i.test(v) ? `/${v}` : "/";
  if (!v.startsWith("/") || v.startsWith("//")) return "/";
  if (!/^\/[a-z0-9\-/]*(#[a-z0-9-]*)?$/i.test(v)) return "/";
  if (v.startsWith("/auth/")) return "/"; // never loop back into the callback
  return v;
}

export type CallbackParams =
  | { kind: "error"; code: string; description: string }
  | { kind: "code"; code: string }
  | { kind: "token_hash"; tokenHash: string; type: "email" | "signup" | "recovery" | "email_change" | "magiclink" | "invite" }
  | { kind: "implicit"; accessToken: string; refreshToken: string; type: string | null }
  | { kind: "none" };

/** Reads what Supabase put in the callback URL (query or fragment). */
export function parseCallback(href: string): CallbackParams {
  const u = new URL(href);
  const q = u.searchParams;
  const h = new URLSearchParams(u.hash.replace(/^#/, ""));
  const err = q.get("error_code") || h.get("error_code") || q.get("error") || h.get("error");
  if (err) return { kind: "error", code: err, description: (q.get("error_description") || h.get("error_description") || "").slice(0, 200) };
  const code = q.get("code");
  if (code && /^[A-Za-z0-9-_.]{8,200}$/.test(code)) return { kind: "code", code };
  const th = q.get("token_hash");
  const type = q.get("type");
  if (th && /^[A-Za-z0-9-_]{8,200}$/.test(th) && type && ["email", "signup", "recovery", "email_change", "magiclink", "invite"].includes(type)) {
    return { kind: "token_hash", tokenHash: th, type: type as "email" };
  }
  const at = h.get("access_token");
  const rt = h.get("refresh_token");
  if (at && rt) return { kind: "implicit", accessToken: at, refreshToken: rt, type: h.get("type") };
  return { kind: "none" };
}

export function friendlyAuthError(code: string): string {
  if (/otp_expired|expired/i.test(code)) return "This link has expired or was already used. Request a new one from the sign-in screen.";
  if (/access_denied/i.test(code)) return "This link is no longer valid. Request a new one from the sign-in screen.";
  return "We couldn't complete that link. Request a new one from the sign-in screen.";
}
