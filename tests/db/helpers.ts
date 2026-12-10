import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";

export const DB_URL = process.env.ONYX_TEST_DATABASE_URL ?? "";

/** Fresh database with the stub + every migration applied. */
export async function freshDb(): Promise<Client> {
  const admin = new Client({ connectionString: DB_URL });
  await admin.connect();
  const name = `onyx_t_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(DB_URL);
  url.pathname = `/${name}`;
  const c = new Client({ connectionString: url.toString() });
  await c.connect();
  await c.query("set client_min_messages = warning");
  await c.query(readFileSync("supabase/tests/local-stub.sql", "utf8"));
  for (const f of readdirSync("supabase/migrations").sort()) await c.query(readFileSync(`supabase/migrations/${f}`, "utf8"));
  return c;
}

/** Run a statement as a signed-in app user (role authenticated + JWT sub), like PostgREST does. */
export async function asUser<T = Record<string, unknown>>(c: Client, uid: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  await c.query("begin");
  try {
    await c.query(`set local role ${uid ? "authenticated" : "anon"}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(uid ? { sub: uid, role: "authenticated" } : { role: "anon" })]);
    const r = await c.query(sql, params);
    await c.query("commit");
    return r.rows as T[];
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
}

/** Run as the Onyx API (service_role). */
export async function asService<T = Record<string, unknown>>(c: Client, sql: string, params: unknown[] = []): Promise<T[]> {
  await c.query("begin");
  try {
    await c.query("set local role service_role");
    const r = await c.query(sql, params);
    await c.query("commit");
    return r.rows as T[];
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
}
