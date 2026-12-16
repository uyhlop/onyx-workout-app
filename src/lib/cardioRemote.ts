"use client";
/**
 * Imported cardio from the signed-in user's account (row-level security:
 * only their own rows). A small cache lets Today show this week's imported
 * cardio without a network request; it is keyed to the account and dropped
 * on sign-out.
 */
import { fromImported, type CardioRecord, type ImportedWorkout } from "./cardio";
import { getClient } from "./sync";

const CACHE_KEY = "bo-ppl:cardio-cache";
const CARDIO_TYPES = ["running", "treadmill_running", "walking", "cycling", "stairmaster", "elliptical", "other"];

export interface ImportedCardio {
  records: CardioRecord[];
  vo2max: { start: number; value: number }[];
}

// PostgREST caps individual responses. Count once and advance by the actual
// page length so a project with a smaller row limit still returns all years.
async function readPages<T>(read: (from: number, to: number) => PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
  count: number | null;
}>): Promise<T[]> {
  const size = 1000;
  const first = await read(0, size - 1);
  if (first.error) throw new Error(first.error.message);
  const rows: T[] = first.data ?? [];
  if (!rows.length) return rows;
  // With the total known, fetch the remaining pages at once rather than one after another.
  if (first.count != null && rows.length < first.count) {
    const step = rows.length;
    const starts: number[] = [];
    for (let from = step; from < first.count; from += step) starts.push(from);
    const pages = await Promise.all(starts.map((from) => read(from, from + step - 1)));
    for (const p of pages) {
      if (p.error) throw new Error(p.error.message);
      rows.push(...(p.data ?? []));
    }
    return rows;
  }
  // No count: page sequentially until a short page.
  while (first.count == null && rows.length % size === 0) {
    const p = await read(rows.length, rows.length + size - 1);
    if (p.error) throw new Error(p.error.message);
    if (!p.data?.length) break;
    rows.push(...p.data);
    if (p.data.length < size) break;
  }
  return rows;
}

export async function loadImportedCardio(email: string, signal: AbortSignal): Promise<ImportedCardio> {
  const c = await getClient();
  const [rows, readings] = await Promise.all([
    readPages<ImportedWorkout>((from, to) =>
      c.from("workouts")
        .select("id,source,source_name,workout_type,started_at,ended_at,active_duration_s,distance_mi,avg_hr,max_hr,elevation_gain_ft,energy_kcal,cadence,cadence_unit,notes,pace_derived,details", { count: from === 0 ? "exact" : undefined })
        .in("workout_type", CARDIO_TYPES)
        .order("started_at", { ascending: false })
        .order("id")
        .range(from, to)
        .abortSignal(signal),
    ),
    // Read just the measurements: my_cardio_progress would send the workouts
    // again and has its own lookback limit. Both tables enforce account RLS.
    readPages<{ measured_at: string; value: number }>((from, to) =>
      c.from("health_metrics")
        .select("measured_at,value", { count: from === 0 ? "exact" : undefined })
        .eq("metric", "vo2max")
        .order("measured_at")
        .order("id")
        .range(from, to)
        .abortSignal(signal),
    ).catch(() => []), // Optional measurements must never block workout history.
  ]);
  signal.throwIfAborted();
  const records = rows.map(fromImported).filter((r): r is CardioRecord => r !== null);
  const vo2max = readings.map((v) => ({ start: Date.parse(v.measured_at), value: Number(v.value) }));
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ email, records: records.filter((r) => r.start > Date.now() - 35 * 86400e3) }));
  } catch {}
  return { records, vo2max };
}

/** Recently imported cardio for this account from the last load, or nothing. */
export function cachedImportedCardio(email: string | null): CardioRecord[] {
  if (!email || typeof localStorage === "undefined") return [];
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    return c && c.email === email && Array.isArray(c.records) ? c.records : [];
  } catch {
    return [];
  }
}

export function clearCardioCache() {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {}
}
