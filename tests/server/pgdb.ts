import type { Client } from "pg";
import type { Db } from "../../server/src/db.js";

/**
 * Test stand-in for PostgREST: calls the same functions with named arguments,
 * as service_role, so grants are exercised too.
 */
export class PgDb implements Db {
  calls: string[] = [];
  constructor(private c: Client) {}
  async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    if (!/^[a-z_][a-z0-9_]*$/.test(fn)) throw new Error("bad fn");
    this.calls.push(fn);
    const names = Object.keys(args);
    const vals = names.map((k) => {
      const v = args[k];
      if (v === undefined) return null;
      if (k === "p_redirect_uris") return v; // text[]
      return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
    });
    const call = `public.${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
    // setof functions come back as a JSON array (like PostgREST); scalars as themselves.
    const { rows: meta } = await this.c.query("select p.proretset from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1 limit 1", [fn]);
    const sql = meta[0]?.proretset ? `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as r from ${call} t` : `select r::text as r, pg_typeof(r)::text as t from (select ${call} as r offset 0) s`;
    await this.c.query("begin");
    try {
      await this.c.query("set local role service_role");
      const { rows } = await this.c.query(sql, vals);
      await this.c.query("commit");
      const r = rows[0];
      if (meta[0]?.proretset) return r.r as T;
      if (r.r === null || r.t === "void") return null as T;
      if (r.t === "jsonb" || r.t === "json") return JSON.parse(r.r) as T;
      if (r.t === "boolean") return (r.r === "true") as T;
      if (r.t === "integer") return Number(r.r) as T;
      return r.r as T;
    } catch (e) {
      await this.c.query("rollback");
      throw e;
    }
  }
}
