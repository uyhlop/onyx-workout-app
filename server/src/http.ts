const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...SECURITY, ...headers } });
}

export function oauthError(error: string, description: string, status = 400): Response {
  return json({ error, error_description: description }, status);
}

const STYLE = `
:root{color-scheme:dark;--bg:#111110;--card:#1c1b19;--ink:#f5f2eb;--muted:#a39e93;--line:#2e2c28;--accent:#f5f2eb;--danger:#ff6b5e}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:440px;margin:0 auto;padding:40px 22px 60px}
.brand{font-size:13px;font-weight:700;letter-spacing:.18em;color:var(--muted);margin:0 0 18px}
h1{font-size:24px;line-height:1.25;margin:0 0 12px}.muted{color:var(--muted)}.small{font-size:13px}
ul{padding-left:20px;margin:8px 0 18px}li{margin:6px 0}
form{display:grid;gap:14px;margin-top:22px}label{display:grid;gap:6px;font-size:14px;font-weight:600}
input{font:inherit;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:14px;padding:13px 14px;min-height:48px}
button{font:inherit;font-weight:700;min-height:50px;border-radius:16px;border:1px solid var(--line);background:transparent;color:var(--ink);cursor:pointer}
button.primary{background:var(--accent);color:#111110;border-color:var(--accent)}
.error{color:var(--danger);margin:0}a{color:var(--ink)}`;

export function html(title: string, body: string, opts: { status?: number; formAction?: string } = {}): Response {
  const esc = title.replace(/[&<>"']/g, "");
  // form-action must allow the client's redirect origin: browsers apply it to the redirect after a form post.
  const formAction = ["'self'", opts.formAction].filter(Boolean).join(" ");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc}</title><style>${STYLE}</style></head><body>${body}</body></html>`,
    {
      status: opts.status ?? 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        ...SECURITY,
        // Not no-referrer: with it, browsers send `Origin: null` on the consent form post, which the
        // same-origin check would then refuse. same-origin still sends nothing to other sites.
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
        "X-Frame-Options": "DENY",
      },
    },
  );
}

/** CORS for the Onyx PWA calling the REST API with its Supabase session. */
export function cors(req: Request, allowed: RegExp[]): Record<string, string> {
  const o = req.headers.get("origin");
  if (!o || !allowed.some((re) => re.test(o))) return {};
  return {
    "Access-Control-Allow-Origin": o,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}
