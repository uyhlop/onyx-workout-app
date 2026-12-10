/**
 * Health data in the user's Onyx account (workouts imported from Apple Health,
 * assistants, export files). Reads use the signed-in user's Supabase session
 * (row-level security); imports go through the Onyx API, which validates,
 * de-duplicates and records each sync.
 */
import type { ImportMetric, ImportWorkout, ScanResult } from "./healthExport";
import { getClient } from "./sync";

export const API_URL = (process.env.NEXT_PUBLIC_ONYX_API_URL || "https://onyx-api-sigma.vercel.app").replace(/\/+$/, "");

export type Source = "apple_health" | "health_export" | "chatgpt" | "mcp" | "manual" | "onyx_app" | "strava";
export const SOURCE_LABEL: Record<Source, string> = {
  apple_health: "Apple Health",
  health_export: "Health export",
  chatgpt: "ChatGPT",
  mcp: "Assistant",
  manual: "Manual",
  onyx_app: "Onyx",
  strava: "Strava",
};

export interface WeekSummary {
  week_start: string;
  workouts: number;
  cardio_sessions: number;
  cardio_minutes: number;
  running_miles: number;
  energy_kcal: number | null;
  sessions_without_energy: number;
  strength_sessions: number;
}

export interface CardioSession {
  id: string;
  date: string;
  workout_type: string;
  distance_mi: number | null;
  active_duration_s: number | null;
  avg_pace_s_per_mi: number | null;
  pace_derived: boolean;
  avg_hr: number | null;
  max_hr: number | null;
  energy_kcal: number | null;
  source: Source;
}

export interface Connection {
  id: string;
  kind: "apple_health_ios" | "assistant" | "health_export" | "strava";
  label: string;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  revoked: boolean;
}

export interface SyncRun {
  id: string;
  source: Source;
  status: "success" | "partial" | "failed";
  received: number;
  inserted: number;
  updated: number;
  duplicates: number;
  rejected: number;
  errors: { index: number; message: string }[];
  created_at: string;
}

export interface Workout {
  id: string;
  source: Source;
  source_name: string | null;
  workout_type: string;
  started_at: string;
  ended_at: string;
  timezone: string | null;
  active_duration_s: number | null;
  distance_mi: number | null;
  avg_pace_s_per_mi: number | null;
  pace_derived: boolean;
  avg_hr: number | null;
  max_hr: number | null;
  energy_kcal: number | null;
  elevation_gain_ft: number | null;
  notes: string | null;
  details: { activity_type?: string } | null;
}

export interface ConnectedApp {
  client_id: string;
  client_name: string;
  connected_at: string;
  last_used_at: string | null;
  scopes: string;
}

export interface HealthOverview {
  weeks: WeekSummary[];
  cardio: CardioSession[];
  vo2max: { date: string; value: number; source: Source }[];
  status: { connections: Connection[]; recent_runs: SyncRun[]; last_workout_synced_at: string | null; workout_count: number };
  recent: Workout[];
  apps: ConnectedApp[];
}

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const c = await getClient();
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export async function loadOverview(): Promise<HealthOverview> {
  const c = await getClient();
  const [weekly, cardio, status, recent, apps] = await Promise.all([
    rpc<{ weeks: WeekSummary[] }>("my_weekly_summary", { p_tz: tz(), p_weeks: 8 }),
    rpc<{ sessions: CardioSession[]; vo2max: HealthOverview["vo2max"] }>("my_cardio_progress", { p_days: 180, p_tz: tz() }),
    rpc<HealthOverview["status"]>("my_sync_status"),
    c
      .from("workouts")
      .select("id,source,source_name,workout_type,started_at,ended_at,timezone,active_duration_s,distance_mi,avg_pace_s_per_mi,pace_derived,avg_hr,max_hr,energy_kcal,elevation_gain_ft,notes,details")
      .order("started_at", { ascending: false })
      .limit(20),
    rpc<ConnectedApp[]>("my_connected_apps"),
  ]);
  if (recent.error) throw new Error(recent.error.message);
  return { weeks: weekly.weeks, cardio: cardio.sessions, vo2max: cardio.vo2max, status, recent: (recent.data ?? []) as Workout[], apps };
}

export const disconnectApp = (clientId: string) => rpc<number>("revoke_connected_app", { p_client_id: clientId });

export async function turnOffConnection(id: string) {
  const c = await getClient();
  const { error } = await c.from("sync_connections").update({ revoked_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}

export const deleteMyHealthData = () => rpc<Record<string, number>>("delete_my_health_data");

// ------------------------------------------------------------------ imports

async function api<T>(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<T> {
  const c = await getClient();
  const { data } = await c.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in to Onyx first.");
  const r = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
    },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error_description?: string; error?: string }).error_description || (body as { error?: string }).error || `Request failed (${r.status})`);
  return body as T;
}

// ------------------------------------------------------------------ Strava (server-side; off unless the API has Strava keys)

export interface StravaStatus {
  enabled: boolean;
  connected?: boolean;
  needs_reauth?: boolean;
  last_sync_at?: string | null;
}
export interface StravaSyncResult {
  fetched: number;
  inserted: number;
  updated: number;
  duplicates: number;
  more: boolean;
}

export const stravaStatus = () => api<StravaStatus>("/api/v1/strava");
export async function stravaConnect(): Promise<void> {
  const { url } = await api<{ url: string }>("/api/v1/strava/authorize", { method: "POST" });
  if (!url.startsWith("https://www.strava.com/")) throw new Error("Unexpected Strava address.");
  window.location.assign(url);
}
export const stravaSync = () => api<StravaSyncResult>("/api/v1/strava/sync", { method: "POST" });
export const stravaDisconnect = (deleteData: boolean) => api<{ workouts_deleted: number }>(`/api/v1/strava?delete_data=${deleteData}`, { method: "DELETE" });

async function hashKey(prefix: string, v: unknown): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(v)));
  return prefix + [...new Uint8Array(d)].slice(0, 20).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface ImportTotals {
  received: number;
  inserted: number;
  updated: number;
  duplicates: number;
  rejected: number;
  metrics: number;
  errors: string[];
}

/**
 * Sends workouts in batches. Each batch's idempotency key is a hash of its
 * content, so retrying after a dropped connection never double-imports.
 */
export async function uploadWorkouts(
  workouts: (ImportWorkout | Record<string, unknown>)[],
  source: "health_export" | "manual",
  metrics: ImportMetric[] = [],
  onProgress?: (done: number, total: number) => void,
): Promise<ImportTotals> {
  const t: ImportTotals = { received: 0, inserted: 0, updated: 0, duplicates: 0, rejected: 0, metrics: 0, errors: [] };
  const conn =
    source === "health_export"
      ? (await api<{ id: string }>("/api/v1/connections", { method: "POST", body: JSON.stringify({ kind: "health_export", label: "Health export" }) })).id
      : undefined;
  const BATCH = 200;
  // Stable across retries of this run (no double import after a dropped connection), new for each
  // run, so importing the same file again reports duplicates instead of replaying the old result.
  const run = crypto.randomUUID().slice(0, 8);
  for (let i = 0; i < workouts.length; i += BATCH) {
    const batch = workouts.slice(i, i + BATCH);
    const key = await hashKey(`${source}-${run}-`, batch);
    let attempt = 0;
    for (;;) {
      try {
        const r = await api<{ received: number; inserted: number; updated: number; duplicates: number; rejected: number; errors: { index: number; message: string }[] }>(
          "/api/v1/workouts/import",
          { method: "POST", idempotencyKey: key, body: JSON.stringify({ source, connection_id: conn, workouts: batch }) },
        );
        t.received += r.received;
        t.inserted += r.inserted;
        t.updated += r.updated;
        t.duplicates += r.duplicates;
        t.rejected += r.rejected;
        for (const e of r.errors ?? []) if (t.errors.length < 20) t.errors.push(`Workout ${i + e.index + 1}: ${e.message}`);
        break;
      } catch (e) {
        if (++attempt >= 3 || (e instanceof Error && /revoked|Sign in/.test(e.message))) throw e;
        await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
      }
    }
    onProgress?.(Math.min(i + BATCH, workouts.length), workouts.length);
  }
  for (let i = 0; i < metrics.length; i += 500) {
    const r = await api<{ inserted: number }>("/api/v1/metrics/import", { method: "POST", body: JSON.stringify({ source, metrics: metrics.slice(i, i + 500) }) });
    t.metrics += r.inserted;
  }
  return t;
}

export const importScan = (scan: ScanResult, onProgress?: (done: number, total: number) => void) =>
  uploadWorkouts(scan.workouts, "health_export", scan.metrics, onProgress);

/** Parses pasted JSON ({"workouts":[…]} or a bare array). The server validates every field. */
export function parsePasted(text: string): { workouts: Record<string, unknown>[] } | { error: string } {
  let v: unknown;
  try {
    v = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return { error: "That isn't valid JSON. Paste exactly what the assistant produced, starting with { or [." };
  }
  const arr = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { workouts?: unknown }).workouts) ? (v as { workouts: unknown[] }).workouts : null;
  if (!arr) return { error: 'Expected {"workouts": [...]} or a list of workouts.' };
  if (arr.length === 0) return { error: "No workouts found in the pasted data." };
  if (arr.length > 1000) return { error: "Paste at most 1,000 workouts at a time." };
  if (!arr.every((w) => w && typeof w === "object" && !Array.isArray(w))) return { error: "Each workout must be an object." };
  return { workouts: (arr as Record<string, unknown>[]).map((w) => ({ source_name: "Pasted from an assistant", ...w })) };
}

/** Prompt for ChatGPT (with Apple Health connected) to produce data Onyx can import. */
export const CHATGPT_EXPORT_PROMPT = `From my Apple Health data, list my workouts from the last 30 days as JSON in exactly this shape, with nothing else in the reply:

{"workouts":[{"workout_type":"running","started_at":"2026-12-07T07:00:00-05:00","ended_at":"2026-12-07T07:31:00-05:00","timezone":"America/New_York","active_duration_s":1800,"distance_mi":3.11,"avg_hr":152,"max_hr":171,"energy_kcal":342,"elevation_gain_ft":48,"source_name":"Apple Watch"}]}

Rules: workout_type is one of running, treadmill_running, cycling, stairmaster, walking, elliptical, strength_training, recovery, other. Timestamps must include the UTC offset. Use miles, seconds, bpm and kcal (active energy only). Only include values that are in my Health data; leave out any field you don't have instead of estimating it. Workouts only, not daily totals like steps.`;
