/**
 * Cardio from every source in one shape: activities logged in Onyx and
 * workouts imported into the account (Apple Health export, assistants,
 * Strava, iOS companion). Pure functions, no I/O.
 *
 * Rules
 * - Metrics a source didn't provide stay null; nothing is estimated here.
 * - When the same session exists in both places (same kind, starts within
 *   5 minutes), the imported copy wins: it was measured by a device.
 * - "Best pace" is the fastest average pace over a whole run of at least the
 *   given distance. It is not a split or a race time, and is labelled so.
 */
import type { CardioEntry } from "./types";
import { M_PER_KM, M_PER_MI, paceSecPer, toMetres, type DistanceUnit } from "./units";
import { addDays, startOfDay, startOfWeek } from "./utils";

export type CardioKind = "run" | "walk" | "cycle" | "stair" | "row" | "elliptical" | "other";

export interface CardioRecord {
  id: string;
  /** "onyx" for activities logged in the app, otherwise the import source. */
  source: string;
  sourceName?: string;
  kind: CardioKind;
  /** Treadmill / indoor trainer; null when unknown. */
  indoor: boolean | null;
  start: number;
  durationSec: number | null;
  distanceM: number | null;
  avgHr: number | null;
  maxHr: number | null;
  elevationM: number | null;
  /** Free-text name for "other" imports (e.g. "Hiking"). */
  label?: string;
}

/** Imported workout row (subset of public.workouts). */
export interface ImportedWorkout {
  id: string;
  source: string;
  source_name?: string | null;
  workout_type: string;
  started_at: string;
  active_duration_s: number | null;
  distance_mi: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  elevation_gain_ft: number | null;
  details?: { activity_type?: string } | null;
}

const LOCAL_KIND: Record<CardioEntry["type"], CardioKind> = {
  running: "run",
  walking: "walk",
  cycling: "cycle",
  stairmaster: "stair",
  rowing: "row",
  elliptical: "elliptical",
  other: "other",
};

export function fromLocal(a: CardioEntry): CardioRecord {
  return {
    id: a.id,
    source: "onyx",
    kind: LOCAL_KIND[a.type] ?? "other",
    indoor: a.indoor ?? null,
    start: a.at,
    durationSec: a.minutes > 0 ? Math.round(a.minutes * 60) : null,
    distanceM: a.distance != null && a.distance > 0 ? toMetres(a.distance, a.distanceUnit) : null,
    avgHr: a.avgHr ?? null,
    maxHr: a.maxHr ?? null,
    elevationM: a.elevationM ?? null,
  };
}

const IMPORTED_KIND: Record<string, [CardioKind, boolean | null]> = {
  running: ["run", false],
  treadmill_running: ["run", true],
  walking: ["walk", null],
  cycling: ["cycle", null],
  stairmaster: ["stair", true],
  elliptical: ["elliptical", true],
  other: ["other", null],
};

/** Strength and recovery imports are not cardio and return null. */
export function fromImported(w: ImportedWorkout): CardioRecord | null {
  const k = IMPORTED_KIND[w.workout_type];
  if (!k) return null;
  const start = Date.parse(w.started_at);
  if (!Number.isFinite(start)) return null;
  return {
    id: w.id,
    source: w.source,
    sourceName: w.source_name ?? undefined,
    kind: k[0],
    indoor: k[1],
    start,
    durationSec: w.active_duration_s,
    distanceM: w.distance_mi != null ? w.distance_mi * M_PER_MI : null,
    avgHr: w.avg_hr,
    maxHr: w.max_hr,
    elevationM: w.elevation_gain_ft != null ? w.elevation_gain_ft / 3.28084 : null,
    label: w.workout_type === "other" && w.details?.activity_type ? w.details.activity_type.replace(/([a-z])([A-Z])/g, "$1 $2") : undefined,
  };
}

const DUP_WINDOW_MS = 5 * 60 * 1000;

/** All cardio, newest first, with local copies of imported sessions removed. */
export function mergeCardio(local: CardioRecord[], imported: CardioRecord[]): CardioRecord[] {
  const kept = local.filter((l) => !imported.some((i) => i.kind === l.kind && Math.abs(i.start - l.start) <= DUP_WINDOW_MS));
  return [...imported, ...kept].sort((a, b) => b.start - a.start);
}

export interface Bucket {
  start: number;
  distanceM: number;
  durationSec: number;
  sessions: number;
}

export type Interval = "day" | "week" | "month" | "year";
export type CardioRange = "recent" | "all" | Exclude<Interval, "day">;

/** Calendar boundaries in the device's time zone, including Monday-start weeks. */
export function periodStart(t: number, interval: Interval): number {
  if (interval === "day") return startOfDay(t);
  if (interval === "week") return startOfWeek(t);
  const d = new Date(t);
  return new Date(d.getFullYear(), interval === "month" ? d.getMonth() : 0, 1).getTime();
}

export function shiftPeriod(start: number, interval: Interval, count: number): number {
  if (interval === "day" || interval === "week") return addDays(start, interval === "week" ? 7 * count : count);
  const d = new Date(start);
  return new Date(d.getFullYear(), d.getMonth() + (interval === "year" ? 12 : 1) * count, 1).getTime();
}

/** [start, end) includes the entire last day, even across a clock change. */
export function cardioPeriod(range: CardioRange, anchor: number, oldest: number, today: number) {
  const tomorrow = addDays(startOfDay(today), 1);
  if (range === "all") return { start: startOfDay(oldest), end: tomorrow };
  if (range === "recent") return { start: addDays(tomorrow, -365), end: tomorrow };
  const start = periodStart(anchor, range);
  return { start, end: Math.min(shiftPeriod(start, range, 1), tomorrow) };
}

/** Empty intervals are retained so a gap in training stays visible. */
export function cardioTotals(records: CardioRecord[], interval: Interval, start: number, end: number, filter: (r: CardioRecord) => boolean = () => true): Bucket[] {
  const buckets = new Map<number, Bucket>();
  for (let t = periodStart(start, interval); t < end; t = shiftPeriod(t, interval, 1)) {
    buckets.set(t, { start: t, distanceM: 0, durationSec: 0, sessions: 0 });
  }
  for (const r of records) {
    if (r.start < start || r.start >= end || !filter(r)) continue;
    const b = buckets.get(periodStart(r.start, interval));
    if (!b) continue;
    b.sessions++;
    b.distanceM += r.distanceM ?? 0;
    b.durationSec += r.durationSec ?? 0;
  }
  return [...buckets.values()];
}

export function weeklyTotals(records: CardioRecord[], weeks: number, now: number, filter?: (r: CardioRecord) => boolean) {
  const week = startOfWeek(now);
  return cardioTotals(records, "week", addDays(week, -(weeks - 1) * 7), addDays(week, 7), filter);
}

export function monthlyTotals(records: CardioRecord[], months: number, now: number, filter?: (r: CardioRecord) => boolean) {
  const month = periodStart(now, "month");
  return cardioTotals(records, "month", shiftPeriod(month, "month", 1 - months), shiftPeriod(month, "month", 1), filter);
}

export const isRun = (r: CardioRecord) => r.kind === "run";

/** Sum time and distance over the same timed runs. Missing metrics never count as zero pace. */
export function averageRunPace(records: CardioRecord[], unit: DistanceUnit) {
  let metres = 0;
  let seconds = 0;
  for (const r of records) {
    if (!isRun(r) || !r.distanceM || !r.durationSec || paceSecPer(r.distanceM, r.durationSec, unit) == null) continue;
    metres += r.distanceM;
    seconds += r.durationSec;
  }
  return paceSecPer(metres, seconds, unit);
}

export const BANDS = [
  { id: "5k", label: "5K", m: 5 * M_PER_KM },
  { id: "10k", label: "10K", m: 10 * M_PER_KM },
  { id: "half", label: "Half marathon", m: 21.0975 * M_PER_KM },
  { id: "full", label: "Marathon", m: 42.195 * M_PER_KM },
] as const;

export interface RunRecords {
  longest: CardioRecord | null;
  /** Fastest average pace (s per metre) over runs of at least each band's distance. */
  bestPace: { band: (typeof BANDS)[number]; run: CardioRecord; secPerM: number }[];
  runs: number;
  totalM: number;
}

export function runRecords(records: CardioRecord[]): RunRecords {
  const runs = records.filter(isRun);
  let longest: CardioRecord | null = null;
  for (const r of runs) if (r.distanceM && (!longest || r.distanceM > (longest.distanceM ?? 0))) longest = r;
  const bestPace: RunRecords["bestPace"] = [];
  for (const band of BANDS) {
    let best: { run: CardioRecord; secPerM: number } | null = null;
    for (const r of runs) {
      // 1% tolerance: a GPS "5K" often reads 4.98 km.
      if (!r.distanceM || !r.durationSec || r.distanceM < band.m * 0.99) continue;
      const p = r.durationSec / r.distanceM;
      if (!best || p < best.secPerM) best = { run: r, secPerM: p };
    }
    if (best) bestPace.push({ band, ...best });
  }
  return { longest, bestPace, runs: runs.length, totalM: runs.reduce((a, r) => a + (r.distanceM ?? 0), 0) };
}
