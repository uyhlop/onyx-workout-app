// Read and write strength training in the user's Onyx app document (app_data).
// Mirrors src/lib/training.ts rules (Epley e1RM, warm-ups excluded from records);
// tests/unit/mcpStrength.spec.ts checks these results against the app's own code.
import { LIBRARY } from "./exerciseNames.js";

export interface SetEntry {
  id: string;
  kind: "warmup" | "working" | "drop";
  weight: number | null;
  reps: number | null;
  rir: number | null;
  durationSec?: number | null;
  distanceM?: number | null;
  done: boolean;
  completedAt?: number;
}
export interface SessionExercise {
  uid: string;
  exerciseId: string;
  sets: SetEntry[];
  repMin: number;
  repMax: number;
  restSec: number;
  targetSets: number;
  notes: string;
  group?: string;
}
export interface Session {
  id: string;
  weekday: number;
  dayName: string;
  startedAt: number;
  endedAt?: number;
  reducedVolume: boolean;
  exercises: SessionExercise[];
  notes: string;
}
interface CustomExercise {
  id: string;
  name: string;
  tracking?: string;
}
export interface AppDoc {
  sessions?: Session[];
  activities?: Record<string, unknown>[];
  customExercises?: CustomExercise[];
  program?: { days?: { weekday: number; kind: string; name: string; focus: string; exercises: { exerciseId: string; sets: number; repMin: number; repMax: number; repNote?: string; restSec: number }[] }[] };
  settings?: { unit?: "lb" | "kg"; distanceUnit?: "mi" | "km"; bodyweight?: number | null };
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Epley estimated 1RM, as in the app. Only meaningful for 1–15 reps with external load. */
export function e1rm(weight: number | null, reps: number | null): number {
  if (!weight || !reps || weight <= 0 || reps <= 0 || reps > 15) return 0;
  if (reps === 1) return weight;
  return weight * (1 + reps / 30);
}
const counted = (s: SetEntry) => s.done && s.kind !== "warmup";
const r1 = (n: number) => Math.round(n * 10) / 10;
const iso = (ms: number | undefined) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);

export function exerciseName(id: string, custom: CustomExercise[] = []): string {
  return LIBRARY[id]?.name ?? custom.find((c) => c.id === id)?.name ?? id;
}

/** Finds an exercise by id or (case-insensitive) name. Returns suggestions when ambiguous or unknown. */
export function resolveExercise(q: string, custom: CustomExercise[] = []): { id: string; name: string } | { suggestions: string[] } {
  const all = [...Object.entries(LIBRARY).map(([id, e]) => ({ id, name: e.name })), ...custom.map((c) => ({ id: c.id, name: c.name }))];
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const n = norm(q);
  const exact = all.find((e) => e.id === q || norm(e.name) === n) ?? all.find((e) => e.id === n.replace(/ /g, "-"));
  if (exact) return exact;
  const words = n.split(" ").filter(Boolean);
  const hits = all.filter((e) => words.every((w) => norm(e.name).includes(w) || e.id.includes(w)));
  if (hits.length === 1) return hits[0];
  return { suggestions: (hits.length ? hits : all.filter((e) => words.some((w) => norm(e.name).includes(w)))).slice(0, 8).map((e) => e.name) };
}

function setOut(s: SetEntry) {
  return {
    kind: s.kind,
    weight: s.weight,
    reps: s.reps,
    rir: s.rir,
    ...(s.durationSec != null ? { seconds: s.durationSec } : {}),
    ...(s.distanceM != null ? { distance_m: s.distanceM } : {}),
    done: s.done,
  };
}

export function sessionDetail(s: Session, doc: AppDoc) {
  const custom = doc.customExercises ?? [];
  return {
    id: s.id,
    name: s.dayName,
    started_at: iso(s.startedAt),
    ended_at: iso(s.endedAt),
    weight_unit: doc.settings?.unit ?? "lb",
    notes: s.notes || null,
    exercises: s.exercises.map((e) => {
      const done = e.sets.filter(counted);
      const best = done.reduce((m, x) => Math.max(m, e1rm(x.weight, x.reps)), 0);
      return {
        exercise: exerciseName(e.exerciseId, custom),
        exercise_id: e.exerciseId,
        superset: e.group ?? null,
        target: `${e.targetSets} × ${e.repMin === e.repMax ? e.repMin : `${e.repMin}–${e.repMax}`}`,
        sets: e.sets.map(setOut),
        working_sets_done: done.length,
        volume: done.reduce((v, x) => v + (x.weight ?? 0) * (x.reps ?? 0), 0),
        est_1rm: best ? r1(best) : null,
        notes: e.notes || null,
      };
    }),
  };
}

export function exerciseHistory(doc: AppDoc, exerciseId: string, limit: number) {
  const sessions = (doc.sessions ?? []).filter((s) => s.exercises.some((e) => e.exerciseId === exerciseId && e.sets.some(counted)));
  return sessions
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, limit)
    .map((s) => {
      const e = s.exercises.find((x) => x.exerciseId === exerciseId && x.sets.some(counted))!;
      const done = e.sets.filter(counted);
      const top = done.reduce<SetEntry | null>((m, x) => (!m || e1rm(x.weight, x.reps) > e1rm(m.weight, m.reps) ? x : m), null);
      return {
        session_id: s.id,
        date: iso(s.startedAt),
        sets: done.map(setOut),
        top_set: top ? setOut(top) : null,
        est_1rm: top && e1rm(top.weight, top.reps) ? r1(e1rm(top.weight, top.reps)) : null,
      };
    });
}

/** Same rules as computeRecords() in the app. */
export function personalRecords(doc: AppDoc) {
  const custom = doc.customExercises ?? [];
  type Rec = { value: number; at: number; reps?: number; weight?: number | null };
  const map = new Map<string, { bestWeight?: Rec; bestE1rm?: Rec; mostReps?: Rec; longestHold?: Rec; longestDistance?: Rec; sessions: number }>();
  for (const s of [...(doc.sessions ?? [])].sort((a, b) => a.startedAt - b.startedAt)) {
    for (const e of s.exercises) {
      const done = e.sets.filter(counted);
      if (!done.length) continue;
      const r = map.get(e.exerciseId) ?? { sessions: 0 };
      map.set(e.exerciseId, r);
      r.sessions++;
      for (const x of done) {
        const w = x.weight ?? 0;
        const reps = x.reps ?? 0;
        if (w > 0 && (!r.bestWeight || w > r.bestWeight.value)) r.bestWeight = { value: w, reps, at: s.startedAt };
        const est = e1rm(x.weight, x.reps);
        if (est > 0 && (!r.bestE1rm || est > r.bestE1rm.value)) r.bestE1rm = { value: est, at: s.startedAt };
        if (reps > 0 && (!r.mostReps || reps > r.mostReps.value)) r.mostReps = { value: reps, weight: x.weight, at: s.startedAt };
        const sec = x.durationSec ?? 0;
        if (sec > 0 && (!r.longestHold || sec > r.longestHold.value)) r.longestHold = { value: sec, at: s.startedAt };
        const m = x.distanceM ?? 0;
        if (m > 0 && (!r.longestDistance || m > r.longestDistance.value)) r.longestDistance = { value: m, at: s.startedAt };
      }
    }
  }
  const out = (x: Rec | undefined, extra: (x: Rec) => Record<string, unknown> = () => ({})) => (x ? { value: r1(x.value), date: iso(x.at), ...extra(x) } : null);
  return {
    weight_unit: doc.settings?.unit ?? "lb",
    records: [...map.entries()].map(([id, r]) => ({
      exercise: exerciseName(id, custom),
      exercise_id: id,
      sessions: r.sessions,
      heaviest_weight: out(r.bestWeight, (x) => ({ reps: x.reps })),
      best_est_1rm: out(r.bestE1rm),
      most_reps: out(r.mostReps, (x) => ({ weight: x.weight ?? null })),
      longest_hold_s: out(r.longestHold),
      longest_distance_m: out(r.longestDistance),
    })),
  };
}

export function routines(doc: AppDoc) {
  const custom = doc.customExercises ?? [];
  return {
    days: (doc.program?.days ?? [])
      .slice()
      .sort((a, b) => a.weekday - b.weekday)
      .map((d) => ({
        weekday: WEEKDAYS[d.weekday] ?? String(d.weekday),
        kind: d.kind,
        name: d.name,
        focus: d.focus,
        exercises: d.exercises.map((e) => ({
          exercise: exerciseName(e.exerciseId, custom),
          exercise_id: e.exerciseId,
          sets: e.sets,
          reps: e.repNote || (e.repMin === e.repMax ? `${e.repMin}` : `${e.repMin}–${e.repMax}`),
          rest_s: e.restSec,
        })),
      })),
  };
}

/** Cardio logged by hand in the app (not imported). Distances converted to miles. */
export function appCardio(doc: AppDoc, sinceMs: number) {
  return (doc.activities ?? [])
    .filter((a) => a.kind === "cardio" && typeof a.at === "number" && (a.at as number) >= sinceMs)
    .sort((a, b) => (b.at as number) - (a.at as number))
    .map((a) => {
      const d = typeof a.distance === "number" ? a.distance : null;
      return {
        id: a.id,
        date: iso(a.at as number),
        type: a.type,
        minutes: a.minutes ?? null,
        distance_mi: d === null ? null : r1(a.distanceUnit === "km" ? d / 1.609344 : d) ,
        indoor: a.indoor ?? null,
        avg_hr: a.avgHr ?? null,
        max_hr: a.maxHr ?? null,
        calories: a.calories ?? null,
        intensity: a.intensity ?? null,
        source: "logged_in_onyx",
      };
    });
}

function weekdayIn(ms: number, tz: string): number {
  let name: string;
  try {
    name = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: tz }).format(ms);
  } catch {
    name = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(ms);
  }
  return Math.max(0, WEEKDAYS.indexOf(name));
}

export interface StrengthInput {
  name: string;
  started_at: string;
  ended_at?: string;
  timezone: string;
  notes?: string | null;
  exercises: { exercise: string; notes?: string | null; sets: { weight?: number | null; reps?: number | null; seconds?: number | null; distance_m?: number | null; rir?: number | null; kind?: "warmup" | "working" | "drop" }[] }[];
}

/** Builds an app Session from tool input. Throws Error with a user-facing message on bad input. */
export function buildSession(input: StrengthInput, doc: AppDoc, sessionId: string): Session {
  const custom = doc.customExercises ?? [];
  const start = Date.parse(input.started_at);
  const end = input.ended_at ? Date.parse(input.ended_at) : NaN;
  if (Number.isFinite(end) && (end < start || end - start > 12 * 3600_000)) throw new Error("ended_at must be after started_at and within 12 hours of it.");
  if (start > Date.now() + 10 * 60_000) throw new Error("started_at is in the future.");
  const exercises: SessionExercise[] = input.exercises.map((x, i) => {
    const hit = resolveExercise(x.exercise, custom);
    if ("suggestions" in hit)
      throw new Error(`Unknown exercise "${x.exercise}".${hit.suggestions.length ? ` Did you mean: ${hit.suggestions.join(", ")}?` : " Use a name from get_workout_routines or the Onyx exercise library."}`);
    const tracking = LIBRARY[hit.id]?.tracking ?? (custom.find((c) => c.id === hit.id)?.tracking as string) ?? "reps";
    const sets = x.sets.map((s, j): SetEntry => {
      const amount = tracking === "time" ? s.seconds : tracking === "distance" ? s.distance_m : s.reps;
      if (amount == null || amount <= 0) throw new Error(`${hit.name} set ${j + 1}: ${tracking === "time" ? "seconds" : tracking === "distance" ? "distance_m" : "reps"} is required.`);
      return {
        id: `${sessionId}_${i}_${j}`,
        kind: s.kind ?? "working",
        weight: s.weight ?? null,
        reps: tracking === "reps" ? (s.reps ?? null) : null,
        rir: s.rir ?? null,
        ...(tracking === "time" ? { durationSec: s.seconds ?? null } : {}),
        ...(tracking === "distance" ? { distanceM: s.distance_m ?? null } : {}),
        done: true,
        completedAt: Number.isFinite(end) ? end : start,
      };
    });
    const reps = sets.map((s) => s.reps ?? 0).filter((r) => r > 0);
    return {
      uid: `${sessionId}_${i}`,
      exerciseId: hit.id,
      sets,
      repMin: reps.length ? Math.min(...reps) : 0,
      repMax: reps.length ? Math.max(...reps) : 0,
      restSec: 90,
      targetSets: sets.filter((s) => s.kind !== "warmup").length,
      notes: x.notes ?? "",
    };
  });
  return {
    id: sessionId,
    weekday: weekdayIn(start, input.timezone),
    dayName: input.name.trim().slice(0, 60) || "Workout",
    startedAt: start,
    ...(Number.isFinite(end) ? { endedAt: end } : {}),
    reducedVolume: false,
    exercises,
    notes: input.notes ?? "",
  };
}

/** Local calendar date (YYYY-MM-DD) of the Monday starting the week that contains `ms` in `tz`. */
export function weekStartIn(ms: number, tz: string): string {
  let local: string;
  try {
    local = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  } catch {
    local = new Date(ms).toISOString().slice(0, 10);
  }
  const d = new Date(`${local}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - weekdayIn(ms, tz));
  return d.toISOString().slice(0, 10);
}

type Week = { week_start: string; workouts: number; strength_sessions: number; cardio_sessions: number; cardio_minutes: number; running_miles: number; energy_kcal: number | null; sessions_without_energy: number };

/**
 * Adds what was logged in the Onyx app (strength sessions, cardio entries) to the weekly
 * summary built from imported workouts, so both kinds of training are counted.
 */
export function addAppToWeeks(weeks: Week[], doc: AppDoc | null, tz: string): Week[] {
  if (!doc) return weeks;
  const byStart = new Map(weeks.map((w) => [String(w.week_start).slice(0, 10), w]));
  for (const s of doc.sessions ?? []) {
    const w = typeof s.startedAt === "number" ? byStart.get(weekStartIn(s.startedAt, tz)) : undefined;
    if (!w) continue;
    w.workouts += 1;
    w.strength_sessions += 1;
    w.sessions_without_energy += 1; // the app doesn't record energy for strength sessions
  }
  for (const a of doc.activities ?? []) {
    if (a.kind !== "cardio" || typeof a.at !== "number") continue;
    const w = byStart.get(weekStartIn(a.at, tz));
    if (!w) continue;
    w.workouts += 1;
    w.cardio_sessions += 1;
    if (typeof a.minutes === "number") w.cardio_minutes = r1(Number(w.cardio_minutes) + a.minutes);
    const d = typeof a.distance === "number" ? (a.distanceUnit === "km" ? a.distance / 1.609344 : a.distance) : null;
    if (d !== null && a.type === "running") w.running_miles = Math.round((Number(w.running_miles) + d) * 100) / 100;
    if (typeof a.calories === "number") w.energy_kcal = Math.round(Number(w.energy_kcal ?? 0) + a.calories);
    else w.sessions_without_energy += 1;
  }
  return weeks;
}
