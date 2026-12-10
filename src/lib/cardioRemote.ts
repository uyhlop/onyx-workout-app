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
  vo2max: { date: string; value: number }[];
}

export async function loadImportedCardio(email: string, days = 365): Promise<ImportedCardio> {
  const c = await getClient();
  const since = new Date(Date.now() - days * 86400e3).toISOString();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const [rows, prog] = await Promise.all([
    c
      .from("workouts")
      .select("id,source,workout_type,started_at,active_duration_s,distance_mi,avg_hr,max_hr,elevation_gain_ft,details")
      .in("workout_type", CARDIO_TYPES)
      .gte("started_at", since)
      .order("started_at", { ascending: false })
      .limit(1000),
    c.rpc("my_cardio_progress", { p_days: days, p_tz: tz }),
  ]);
  if (rows.error) throw new Error(rows.error.message);
  const records = ((rows.data ?? []) as ImportedWorkout[]).map(fromImported).filter((r): r is CardioRecord => r !== null);
  const vo2max = ((prog.data as { vo2max?: { date: string; value: number }[] } | null)?.vo2max ?? []).map((v) => ({ date: v.date, value: Number(v.value) }));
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
