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
import { fmtPaceValue, M_PER_KM, M_PER_MI, metresPer, paceSecPer, toMetres, type DistanceUnit } from "./units";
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
  /** Extra details shown on the activity screen; null/absent when the source didn't record them. */
  endedAt?: number | null;
  calories?: number | null;
  cadence?: number | null;
  cadenceUnit?: "spm" | "rpm" | null;
  /** The activity's own title (e.g. a Strava activity name). */
  title?: string | null;
  notes?: string | null;
  /** True when the source didn't measure pace and it was worked out from time and distance. */
  paceDerived?: boolean;
  /** Onyx-logged effort. */
  intensity?: CardioEntry["intensity"];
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
  ended_at?: string | null;
  energy_kcal?: number | null;
  cadence?: number | null;
  cadence_unit?: "spm" | "rpm" | null;
  notes?: string | null;
  pace_derived?: boolean | null;
  details?: { activity_type?: string; name?: string } | null;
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
    calories: a.calories ?? null,
    notes: a.notes || null,
    intensity: a.intensity,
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

// PostgREST returns numeric columns as numbers or strings depending on precision.
const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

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
    endedAt: w.ended_at ? Date.parse(w.ended_at) || null : null,
    calories: num(w.energy_kcal),
    cadence: num(w.cadence),
    cadenceUnit: w.cadence_unit ?? null,
    title: typeof w.details?.name === "string" && w.details.name.trim() ? w.details.name.trim() : null,
    notes: w.notes || null,
    paceDerived: !!w.pace_derived,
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

// ---------- one activity in the context of your history ----------

export const KIND_NOUN: Record<CardioKind, [string, string]> = {
  run: ["run", "runs"],
  walk: ["walk", "walks"],
  cycle: ["ride", "rides"],
  stair: ["stair session", "stair sessions"],
  row: ["row", "rows"],
  elliptical: ["elliptical session", "elliptical sessions"],
  other: ["session", "sessions"],
};

/** Distance per hour in the display unit, for rides. */
export function speedPerHour(distanceM: number | null | undefined, durationSec: number | null | undefined, u: DistanceUnit): number | null {
  if (!distanceM || !durationSec || durationSec <= 0) return null;
  return distanceM / metresPer(u) / (durationSec / 3600);
}

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

export interface Insight {
  /** Short headline, e.g. "Longest run of 2026". */
  title: string;
  detail?: string;
  /** Marks an all-time or yearly best. */
  best?: boolean;
}

const DAY = 86400e3;

/**
 * How one activity compares with the rest of the user's history. Only
 * measured values are compared; anything missing is skipped, never guessed.
 * "Similar distance" means within ±25% of this activity's distance.
 */
export function activityInsights(r: CardioRecord, all: CardioRecord[], u: DistanceUnit): Insight[] {
  const out: Insight[] = [];
  const [one, many] = KIND_NOUN[r.kind];
  const same = all.filter((x) => x.kind === r.kind);
  const year = new Date(r.start).getFullYear();
  const sameYear = same.filter((x) => new Date(x.start).getFullYear() === year);

  // Count in the year: "Run 23 of 2026".
  const nth = sameYear.filter((x) => x.start <= r.start).length;
  if (nth > 0) out.push({ title: `${one[0].toUpperCase()}${one.slice(1)} ${nth} of ${year}`, detail: `${sameYear.length} ${sameYear.length === 1 ? one : many} that year` });

  // Distance rank.
  if (r.distanceM) {
    const withDist = same.filter((x) => x.distanceM);
    const rank = withDist.filter((x) => (x.distanceM ?? 0) > r.distanceM!).length + 1;
    const yearRank = sameYear.filter((x) => x.distanceM && x.distanceM > r.distanceM!).length + 1;
    if (rank === 1 && withDist.length > 1) out.push({ title: `Longest ${one} ever`, detail: `Of ${withDist.length.toLocaleString()} ${many} with a distance`, best: true });
    else if (yearRank === 1 && sameYear.length > 1) out.push({ title: `Longest ${one} of ${year}`, best: true });
    else if (rank <= 10 && withDist.length >= 10) out.push({ title: `${ordinal(rank)} longest ${one}`, detail: `Of ${withDist.length.toLocaleString()} ${many}` });
  }

  // Pace (runs, walks) or speed (rides) against similar distances.
  const pace = (x: CardioRecord) => (x.kind === "cycle" ? null : paceSecPer(x.distanceM, x.durationSec, u));
  const mine = pace(r);
  if (mine != null && r.distanceM) {
    const similar = same.filter((x) => x !== r && x.id !== r.id && x.distanceM && Math.abs(x.distanceM - r.distanceM!) <= r.distanceM! * 0.25 && pace(x) != null);
    const recent = similar.filter((x) => x.start < r.start && x.start >= r.start - 90 * DAY);
    if (recent.length >= 3) {
      const avg = recent.reduce((a, x) => a + pace(x)!, 0) / recent.length;
      const diff = Math.round(avg - mine);
      if (Math.abs(diff) >= 3)
        out.push({
          title: `${fmtPaceValue(Math.abs(diff))}/${u} ${diff > 0 ? "faster" : "slower"} than usual`,
          detail: `Compared with your average of ${fmtPaceValue(avg)}/${u} over ${recent.length} similar-distance ${many} in the 90 days before`,
        });
      else out.push({ title: "Right on your usual pace", detail: `Average of ${recent.length} similar-distance ${many} in the 90 days before: ${fmtPaceValue(avg)}/${u}` });
    }
    if (similar.length >= 4) {
      const faster = similar.filter((x) => pace(x)! < mine).length;
      if (faster === 0) out.push({ title: `Fastest pace at this distance`, detail: `Of ${similar.length + 1} ${many} within 25% of this distance`, best: true });
      else if (faster < 3) out.push({ title: `${ordinal(faster + 1)} fastest at this distance`, detail: `Of ${similar.length + 1} ${many} within 25% of this distance` });
    }
  }
  if (r.kind === "run" && r.durationSec && r.distanceM) {
    const best = runRecords(all).bestPace.filter((b) => b.run.id === r.id && b.run.source === r.source);
    if (best.length) out.push({ title: `Best average pace for ${best.map((b) => b.band.label).join(", ")} or longer`, detail: "Whole-run average, not a split or race time", best: true });
  }

  // Heart rate against the same kind of activity.
  if (r.avgHr) {
    const hr = same.filter((x) => x.id !== r.id && x.avgHr && x.start < r.start && x.start >= r.start - 90 * DAY);
    if (hr.length >= 3) {
      const avg = hr.reduce((a, x) => a + x.avgHr!, 0) / hr.length;
      const d = Math.round(r.avgHr - avg);
      out.push({
        title: d === 0 ? "Usual average heart rate" : `Average heart rate ${Math.abs(d)} bpm ${d > 0 ? "higher" : "lower"} than usual`,
        detail: `Your ${many} in the 90 days before averaged ${Math.round(avg)} bpm`,
      });
    }
  }
  return out;
}
