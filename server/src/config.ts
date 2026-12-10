import { createHmac } from "node:crypto";

export interface Config {
  /** Public origin of this API, e.g. https://onyx-api.vercel.app (no trailing slash). */
  base: string;
  /** OAuth resource identifier for the MCP endpoint (RFC 8707). */
  resource: string;
  /** Origins allowed to call the REST API from a browser (the Onyx PWA). */
  appOrigins: RegExp[];
  appUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  /** HMAC key for consent-form state; derived, never sent anywhere. */
  formKey: string;
  accessTtlS: number;
  refreshTtlS: number;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`missing env ${k}`);
    return v;
  };
  const base = need("ONYX_API_BASE_URL").replace(/\/+$/, "");
  const service = need("ONYX_SUPABASE_SERVICE_KEY");
  return {
    base,
    resource: `${base}/mcp`,
    appUrl: (env.ONYX_APP_URL || "https://workout-app-iota-six-71.vercel.app").replace(/\/+$/, ""),
    appOrigins: [/^https:\/\/workout-app-iota-six-71\.vercel\.app$/, /^https:\/\/workout-app-[a-z0-9-]+-uyhlops-projects\.vercel\.app$/, /^http:\/\/localhost:(3000|4173)$/],
    supabaseUrl: need("ONYX_SUPABASE_URL").replace(/\/+$/, ""),
    supabaseAnonKey: need("ONYX_SUPABASE_ANON_KEY"),
    formKey: createHmac("sha256", service).update("onyx-consent-form-v1").digest("hex"),
    accessTtlS: 3600,
    refreshTtlS: 60 * 86400,
  };
}
