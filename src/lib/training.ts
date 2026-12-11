import { getExercise } from "./exercises";
import { startingWeight } from "./plan";
import { reducedSets } from "./program";
import type { AppData, ExerciseDef, ProgramDay, ProgramExercise, Session, SessionExercise, SetEntry, Settings, Tracking } from "./types";
import { addDays, roundTo, startOfDay, startOfWeek, uid, weekdayIndex } from "./utils";

/** Epley estimated 1RM. Only meaningful for 1–15 reps with external load. */
export function e1rm(weight: number | null, reps: number | null): number {
  if (!weight || !reps || weight <= 0 || reps <= 0 || reps > 15) return 0;
  if (reps === 1) return weight;
  return weight * (1 + reps / 30);
}

export const isCounted = (s: SetEntry) => s.done && s.kind !== "warmup";

export function trackingOf(ex: ExerciseDef): Tracking {
  return ex.tracking ?? "reps";
}

/**
 * Seconds held for a timed set. Before timed sets existed the plank told
 * people to log seconds as reps, so for timed exercises an old set's reps
 * are read as seconds (read-only fallback; stored data is never rewritten).
 */
export function setSeconds(s: SetEntry, tracking: Tracking): number | null {
  if (s.durationSec != null) return s.durationSec;
  return tracking === "time" ? s.reps : null;
}

/** "45 s", "1:30" */
export function fmtSeconds(sec: number | null | undefined): string {
  if (sec == null) return "—";
  if (sec < 60) return `${sec} s`;
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
}

/**
 * What counts as load for volume. Bodyweight exercises (pull-ups, dips) count
 * the user's body weight plus any added weight when body weight is known;
 * otherwise only the added weight, as before. Uses today's body weight: there
 * is no weigh-in history yet.
 */
export interface VolumeCtx {
  bodyweight: number | null;
  custom: ExerciseDef[];
}

export const volumeCtx = (d: Pick<AppData, "settings" | "customExercises">): VolumeCtx => ({ bodyweight: d.settings.bodyweight, custom: d.customExercises });

export function setVolume(s: SetEntry, bodyLoad = 0): number {
  if (!isCounted(s)) return 0;
  return ((s.weight ?? 0) + bodyLoad) * (s.reps ?? 0);
}

export function exerciseVolume(e: SessionExercise, ctx?: VolumeCtx): number {
  const bodyLoad = ctx?.bodyweight && getExercise(e.exerciseId, ctx.custom).bodyweight ? ctx.bodyweight : 0;
  return e.sets.reduce((a, s) => a + setVolume(s, bodyLoad), 0);
}

export function sessionVolume(s: Session, ctx?: VolumeCtx): number {
  return s.exercises.reduce((a, e) => a + exerciseVolume(e, ctx), 0);
}

export function sessionWorkingSets(s: Session): number {
  return s.exercises.reduce((a, e) => a + e.sets.filter(isCounted).length, 0);
}

export function sessionDuration(s: Session): number {
  return (s.endedAt ?? Date.now()) - s.startedAt;
}

/** Completed sessions, newest first. */
export function completed(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => b.startedAt - a.startedAt);
}

/** The most recent completed performance of an exercise. */
export function lastPerformance(sessions: Session[], exerciseId: string, before = Infinity): { session: Session; ex: SessionExercise } | null {
  let best: { session: Session; ex: SessionExercise } | null = null;
  for (const s of sessions) {
    if (s.startedAt >= before) continue;
    const ex = s.exercises.find((e) => e.exerciseId === exerciseId && e.sets.some((x) => x.done));
    if (ex && (!best || s.startedAt > best.session.startedAt)) best = { session: s, ex };
  }
  return best;
}

/** Previous performance per set, aligned by kind + index within that kind. */
export function previousForSets(current: SessionExercise, prev: SessionExercise | null): (SetEntry | null)[] {
  if (!prev) return current.sets.map(() => null);
  const byKind: Record<string, SetEntry[]> = { warmup: [], working: [], drop: [] };
  for (const s of prev.sets) if (s.done) byKind[s.kind].push(s);
  const counters: Record<string, number> = { warmup: 0, working: 0, drop: 0 };
  return current.sets.map((s) => byKind[s.kind][counters[s.kind]++] ?? null);
}

function weightStep(settings: Settings) {
  return settings.unit === "kg" ? 2.5 : 5;
}

function warmupSet(weight: number | null, pct: number, settings: Settings): SetEntry {
  const w = weight ? Math.max(0, roundTo(weight * pct, weightStep(settings))) : null;
  return { id: uid(), kind: "warmup", weight: w || null, reps: null, rir: null, done: false };
}

export function buildSessionExercise(pe: ProgramExercise, data: AppData, reduced: boolean): SessionExercise {
  const prev = lastPerformance(data.sessions, pe.exerciseId);
  const prevWorking = prev?.ex.sets.filter((s) => s.done && s.kind === "working") ?? [];
  const targetSets = reduced ? reducedSets(pe.sets) : pe.sets;
  // Never done here before: start from a recent set the user told us about during setup.
  const firstTime = prev ? null : startingWeight(data.profile?.baselines?.[pe.exerciseId], pe.repMax, weightStep(data.settings));
  const working: SetEntry[] = Array.from({ length: targetSets }, (_, i) => ({
    id: uid(),
    kind: "working",
    weight: prevWorking[i]?.weight ?? prevWorking[prevWorking.length - 1]?.weight ?? firstTime,
    reps: null,
    rir: null,
    done: false,
  }));
  if (trackingOf(getExercise(pe.exerciseId, data.customExercises)) !== "reps") {
    // Timed / distance sets: no generated warm-ups.
    return { uid: uid(), exerciseId: pe.exerciseId, sets: working, repMin: pe.repMin, repMax: pe.repMax, repNote: pe.repNote, restSec: pe.restSec, targetSets, notes: "" };
  }
  const top = working[0]?.weight ?? null;
  const pcts = pe.warmupSets >= 2 ? [0.5, 0.75] : pe.warmupSets === 1 ? [0.6] : [];
  const warmups = pcts.map((p) => warmupSet(top, p, data.settings));
  return {
    uid: uid(),
    exerciseId: pe.exerciseId,
    sets: [...warmups, ...working],
    repMin: pe.repMin,
    repMax: pe.repMax,
    repNote: pe.repNote,
    restSec: pe.restSec,
    targetSets,
    notes: "",
  };
}

export function buildSession(data: AppData, day: ProgramDay, reduced: boolean): Session {
  return {
    id: uid(),
    weekday: day.weekday,
    dayName: day.name,
    startedAt: Date.now(),
    reducedVolume: reduced,
    exercises: day.exercises.map((pe) => buildSessionExercise(pe, data, reduced)),
    notes: "",
  };
}

export function estimateMinutes(day: ProgramDay, reduced: boolean): number {
  let sec = 0;
  for (const pe of day.exercises) {
    const sets = reduced ? reducedSets(pe.sets) : pe.sets;
    sec += 60 + pe.warmupSets * 75 + sets * 40 + Math.max(0, sets - 1) * pe.restSec + pe.restSec * 0.5;
  }
  return Math.round(sec / 60 / 5) * 5;
}

export interface Recommendation {
  kind: "increase" | "hold" | "first";
  /** Last working weight */
  from: number | null;
  to: number | null;
  message: string;
}

export function increment(ex: ExerciseDef, settings: Settings): number {
  return ex.region === "lower" ? settings.incLower : settings.incUpper;
}

/**
 * Double progression: once every prescribed working set reaches the top of the
 * rep range without going past the intended effort (RIR ≥ 1 where recorded),
 * suggest a small load increase. Never applied without the user's tap.
 */
export function recommend(data: AppData, exerciseId: string, repMax: number, targetSets: number, before = Infinity): Recommendation | null {
  const prev = lastPerformance(data.sessions, exerciseId, before);
  const ex = getExercise(exerciseId, data.customExercises);
  // Weight/rep progression only makes sense for rep-based sets.
  if (trackingOf(ex) !== "reps") return null;
  if (!prev) {
    const b = data.profile?.baselines?.[exerciseId];
    const start = startingWeight(b, repMax, weightStep(data.settings));
    if (b && start)
      return { kind: "first", from: null, to: start, message: `From your ${b.weight} ${data.settings.unit} × ${b.reps}: start around ${start} ${data.settings.unit} and adjust so 2–3 reps are left at the top of the range.` };
    return { kind: "first", from: null, to: null, message: "First time: pick a weight you could lift for 2–3 more reps than the top of the range." };
  }
  const working = prev.ex.sets.filter((s) => s.done && s.kind === "working");
  if (working.length === 0) return null;
  const weights = working.map((s) => s.weight ?? 0);
  const top = Math.max(...weights);
  const allTop = working.length >= Math.min(targetSets, prev.ex.targetSets) && working.every((s) => (s.reps ?? 0) >= repMax);
  const effortOk = working.every((s) => s.rir === null || s.rir >= 1);
  if (ex.bodyweight && !top) {
    if (allTop) return { kind: "increase", from: null, to: null, message: `All sets hit ${repMax}. Add a little load or slow the tempo.` };
    return { kind: "hold", from: null, to: null, message: `Build reps toward ${repMax} on every set.` };
  }
  if (allTop && effortOk) {
    const inc = increment(ex, data.settings);
    return { kind: "increase", from: top, to: top + inc, message: `Every set hit ${repMax} reps last time. Try +${inc} ${data.settings.unit}.` };
  }
  if (allTop && !effortOk) {
    return { kind: "hold", from: top, to: top, message: `Top reps reached at 0 RIR. Repeat ${top} ${data.settings.unit} and own it with 1–2 reps in reserve.` };
  }
  return { kind: "hold", from: top, to: top, message: `Stay at ${top} ${data.settings.unit} and add reps until every set reaches ${repMax}.` };
}

export interface ExerciseRecord {
  exerciseId: string;
  bestWeight: { value: number; reps: number; at: number } | null;
  bestE1rm: { value: number; at: number } | null;
  bestSetVolume: { value: number; at: number } | null;
  mostReps: { value: number; weight: number | null; at: number } | null;
  /** Longest timed set (seconds) and longest distance set (metres). */
  longestHold: { value: number; at: number } | null;
  longestDistance: { value: number; at: number } | null;
  sessions: number;
}

export function computeRecords(sessions: Session[]): Map<string, ExerciseRecord> {
  const map = new Map<string, ExerciseRecord>();
  const sorted = [...sessions].sort((a, b) => a.startedAt - b.startedAt);
  for (const s of sorted) {
    for (const e of s.exercises) {
      const done = e.sets.filter(isCounted);
      if (!done.length) continue;
      let r = map.get(e.exerciseId);
      if (!r) {
        r = { exerciseId: e.exerciseId, bestWeight: null, bestE1rm: null, bestSetVolume: null, mostReps: null, longestHold: null, longestDistance: null, sessions: 0 };
        map.set(e.exerciseId, r);
      }
      r.sessions++;
      for (const x of done) {
        const w = x.weight ?? 0;
        const reps = x.reps ?? 0;
        if (w > 0 && (!r.bestWeight || w > r.bestWeight.value)) r.bestWeight = { value: w, reps, at: s.startedAt };
        const est = e1rm(x.weight, x.reps);
        if (est > 0 && (!r.bestE1rm || est > r.bestE1rm.value)) r.bestE1rm = { value: est, at: s.startedAt };
        const v = w * reps;
        if (v > 0 && (!r.bestSetVolume || v > r.bestSetVolume.value)) r.bestSetVolume = { value: v, at: s.startedAt };
        if (reps > 0 && (!r.mostReps || reps > r.mostReps.value)) r.mostReps = { value: reps, weight: x.weight, at: s.startedAt };
        const sec = x.durationSec ?? 0;
        if (sec > 0 && (!r.longestHold || sec > r.longestHold.value)) r.longestHold = { value: sec, at: s.startedAt };
        const m = x.distanceM ?? 0;
        if (m > 0 && (!r.longestDistance || m > r.longestDistance.value)) r.longestDistance = { value: m, at: s.startedAt };
      }
    }
  }
  return map;
}

export interface PRHit {
  exerciseId: string;
  type: "weight" | "e1rm" | "reps" | "time" | "distance";
  value: number;
  previous: number;
}

/** PRs achieved in `session` compared with all sessions before it. */
export function sessionPRs(session: Session, all: Session[]): PRHit[] {
  const prior = all.filter((s) => s.id !== session.id && s.startedAt < session.startedAt);
  const before = computeRecords(prior);
  const hits: PRHit[] = [];
  for (const e of session.exercises) {
    const done = e.sets.filter(isCounted);
    if (!done.length) continue;
    const rec = before.get(e.exerciseId);
    if (!rec) continue; // first exposure is a baseline, not a PR
    const maxW = Math.max(0, ...done.map((x) => x.weight ?? 0));
    const maxE = Math.max(0, ...done.map((x) => e1rm(x.weight, x.reps)));
    const maxR = Math.max(0, ...done.map((x) => x.reps ?? 0));
    if (rec.bestWeight && maxW > rec.bestWeight.value) hits.push({ exerciseId: e.exerciseId, type: "weight", value: maxW, previous: rec.bestWeight.value });
    else if (rec.bestE1rm && maxE > rec.bestE1rm.value + 0.01) hits.push({ exerciseId: e.exerciseId, type: "e1rm", value: maxE, previous: rec.bestE1rm.value });
    else if (!maxW && rec.mostReps && maxR > rec.mostReps.value) hits.push({ exerciseId: e.exerciseId, type: "reps", value: maxR, previous: rec.mostReps.value });
    else {
      const maxS = Math.max(0, ...done.map((x) => x.durationSec ?? 0));
      const maxM = Math.max(0, ...done.map((x) => x.distanceM ?? 0));
      if (rec.longestHold && maxS > rec.longestHold.value) hits.push({ exerciseId: e.exerciseId, type: "time", value: maxS, previous: rec.longestHold.value });
      else if (rec.longestDistance && maxM > rec.longestDistance.value) hits.push({ exerciseId: e.exerciseId, type: "distance", value: maxM, previous: rec.longestDistance.value });
    }
  }
  return hits;
}

export function workoutDays(data: AppData): number[] {
  return data.program.days.filter((d) => d.kind === "workout" && d.exercises.length > 0).map((d) => d.weekday);
}

export function sessionsInRange(sessions: Session[], from: number, to: number) {
  return sessions.filter((s) => s.startedAt >= from && s.startedAt < to);
}

export function weekSummary(data: AppData, now = Date.now()) {
  const ws = startOfWeek(now);
  const done = sessionsInRange(data.sessions, ws, addDays(ws, 7));
  const planned = workoutDays(data).length;
  const doneDays = new Set(done.map((s) => weekdayIndex(new Date(s.startedAt))));
  return {
    weekStart: ws,
    planned,
    // Distinct training days: a morning and an evening session on Monday count once.
    completed: doneDays.size,
    doneDays,
    pct: planned ? Math.min(100, Math.round((Math.min(doneDays.size, planned) / planned) * 100)) : 0,
  };
}

/**
 * Streak of scheduled training days with a logged workout. Rest days are
 * skipped; today doesn't break the streak until it's over.
 */
export function currentStreak(data: AppData, now = Date.now()): number {
  const trainingDays = new Set(workoutDays(data));
  if (trainingDays.size === 0 || data.sessions.length === 0) return 0;
  const days = new Set(data.sessions.map((s) => startOfDay(s.startedAt)));
  const earliest = Math.min(...data.sessions.map((s) => startOfDay(s.startedAt)));
  let streak = 0;
  let t = startOfDay(now);
  const today = t;
  while (t >= earliest) {
    const trained = days.has(t);
    if (trained) streak++;
    else if (trainingDays.has(weekdayIndex(new Date(t))) && t !== today) break;
    t = addDays(t, -1);
  }
  return streak;
}

export function dayMuscles(day: ProgramDay, custom: ExerciseDef[]) {
  const set = new Set<string>();
  for (const pe of day.exercises) for (const m of getExercise(pe.exerciseId, custom).primary) set.add(m);
  return [...set];
}

/** Past sessions of one exercise, newest first. */
export function exerciseHistory(sessions: Session[], exerciseId: string, limit = 8): { session: Session; ex: SessionExercise }[] {
  const out: { session: Session; ex: SessionExercise }[] = [];
  for (const s of completed(sessions)) {
    const ex = s.exercises.find((e) => e.exerciseId === exerciseId && e.sets.some(isCounted));
    if (ex) out.push({ session: s, ex });
    if (out.length >= limit) break;
  }
  return out;
}

/** Superset letters ("A", "B", …) by order of first appearance; ungrouped exercises are absent. */
export function supersetLabels(s: Session): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of s.exercises) if (e.group && !map.has(e.group)) map.set(e.group, String.fromCharCode(65 + map.size));
  return map;
}

/**
 * Keep superset groups valid after exercises move or disappear: a group must be
 * a contiguous run of 2+ exercises. Anything else loses its group.
 */
export function normalizeGroups(exercises: SessionExercise[]): void {
  const seen = new Set<string>();
  let i = 0;
  while (i < exercises.length) {
    const g = exercises[i].group;
    let j = i + 1;
    while (g && j < exercises.length && exercises[j].group === g) j++;
    if (g) {
      if (seen.has(g) || j - i < 2) for (let k = i; k < j; k++) delete exercises[k].group;
      else seen.add(g);
    }
    i = j;
  }
}

export function sessionProgress(s: Session) {
  let total = 0;
  let done = 0;
  for (const e of s.exercises)
    for (const x of e.sets) {
      if (x.kind === "warmup") continue;
      total++;
      if (x.done) done++;
    }
  return { total, done };
}
