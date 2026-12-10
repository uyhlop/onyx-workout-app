/** The API talks to Postgres only through `onyx_*` functions (service_role). */
export interface Db {
  rpc<T = unknown>(fn: string, args: Record<string, unknown>, opts?: { set?: boolean }): Promise<T>;
}

export class DbError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

/** Production: Supabase PostgREST over HTTPS with the service key (server-side only). */
export class PostgrestDb implements Db {
  private url: string;
  private serviceKey: string;
  constructor(url: string, serviceKey: string) {
    this.url = url;
    this.serviceKey = serviceKey;
  }
  async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const r = await fetch(`${this.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: this.serviceKey, Authorization: `Bearer ${this.serviceKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    if (!r.ok) {
      let msg = `database error (${r.status})`;
      try {
        msg = (JSON.parse(text) as { message?: string }).message || msg;
      } catch {
        /* keep generic */
      }
      throw new DbError(msg, r.status >= 500 ? 502 : 400);
    }
    return (text ? JSON.parse(text) : null) as T;
  }
}

/** Messages from our own SQL `raise exception` are safe to show; anything else is not. */
export function userFacingDbError(e: unknown): string | null {
  if (!(e instanceof Error)) return null;
  const m = e.message;
  if (/^(invalid workout: |field .* cannot be changed|at most 500 workouts|workouts must be an array|metrics must be)/.test(m)) return m;
  return null;
}
