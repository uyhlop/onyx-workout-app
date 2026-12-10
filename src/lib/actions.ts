"use client";

import { getExercise } from "./exercises";
import { makeProgramExercise } from "./program";
import { store, updateActive } from "./store";
import { skipRest, startRest } from "./timer";
import { buildSession, buildSessionExercise, lastPerformance, normalizeGroups, trackingOf } from "./training";
import type { ProgramDay, Session, SetEntry, SetKind } from "./types";
import { uid, weekdayIndex } from "./utils";

export function startWorkout(day: ProgramDay, reduced: boolean) {
  const d = store.get();
  if (d.active) return;
  store.set({ ...d, active: buildSession(d, day, reduced), timer: null }, true);
}

/** A workout with no exercises yet, for unplanned sessions. */
export function startEmptyWorkout(name = "Workout") {
  const d = store.get();
  if (d.active) return;
  const s: Session = { id: uid(), weekday: weekdayIndex(), dayName: name, startedAt: Date.now(), reducedVolume: false, exercises: [], notes: "" };
  store.set({ ...d, active: s, timer: null }, true);
}

export function setWorkoutNotes(notes: string) {
  updateActive((s) => {
    s.notes = notes;
  });
}

/** Removes unlogged sets, then archives the session. Returns the archived session. */
export function finishWorkout(): Session | null {
  const d = store.get();
  if (!d.active) return null;
  const s = structuredClone(d.active);
  s.endedAt = Date.now();
  s.exercises = s.exercises.map((e) => ({ ...e, sets: e.sets.filter((x) => x.done) })).filter((e) => e.sets.length > 0);
  store.set({ ...d, active: null, timer: null, sessions: [...d.sessions, s] }, true);
  return s;
}

export function discardWorkout() {
  const d = store.get();
  store.set({ ...d, active: null, timer: null }, true);
}

function findSet(s: Session, exUid: string, setId: string) {
  const e = s.exercises.find((x) => x.uid === exUid);
  const set = e?.sets.find((x) => x.id === setId);
  return { e, set };
}

export function updateSet(exUid: string, setId: string, patch: Partial<SetEntry>, immediate = false) {
  updateActive((s) => {
    const { set } = findSet(s, exUid, setId);
    if (set) Object.assign(set, patch);
  }, immediate);
}

export type CompleteResult = { ok: true; startedTimer: boolean } | { ok: false; reason: string };

export type SetFallback = { weight: number | null; reps: number | null; durationSec?: number | null; distanceM?: number | null };

export function completeSet(exUid: string, setId: string, fallback: SetFallback): CompleteResult {
  const d = store.get();
  const s = d.active;
  if (!s) return { ok: false, reason: "No active workout" };
  const { e, set } = findSet(s, exUid, setId);
  if (!e || !set) return { ok: false, reason: "Set not found" };
  const ex = getExercise(e.exerciseId, d.customExercises);
  const tracking = trackingOf(ex);
  const weight = set.weight ?? fallback.weight;
  const patch: Partial<SetEntry> = { weight };
  if (tracking === "reps") {
    const reps = set.reps ?? fallback.reps;
    if (reps === null || reps <= 0) return { ok: false, reason: "Enter reps first" };
    if ((weight === null || weight < 0) && !ex.bodyweight) return { ok: false, reason: "Enter a weight first" };
    patch.reps = reps;
  } else if (tracking === "time") {
    const sec = set.durationSec ?? fallback.durationSec ?? null;
    if (sec === null || sec <= 0) return { ok: false, reason: "Enter the time first" };
    patch.durationSec = sec;
  } else {
    const m = set.distanceM ?? fallback.distanceM ?? null;
    if (m === null || m <= 0) return { ok: false, reason: "Enter the distance first" };
    patch.distanceM = m;
  }
  updateActive((draft) => {
    const t = findSet(draft, exUid, setId).set!;
    Object.assign(t, patch);
    t.done = true;
    t.completedAt = Date.now();
  }, true);
  let startedTimer = false;
  if (set.kind !== "warmup" && d.settings.autoRest) {
    // Supersets: rest only after the last exercise of the group, using the group's longest rest.
    const members = e.group ? s.exercises.filter((x) => x.group === e.group) : [e];
    if (members[members.length - 1].uid === e.uid) {
      startRest(Math.max(...members.map((x) => x.restSec)), members.length > 1 ? "Superset" : ex.name);
      startedTimer = true;
    }
  }
  return { ok: true, startedTimer };
}

export function uncompleteSet(exUid: string, setId: string, cancelTimer: boolean) {
  updateActive((s) => {
    const { set } = findSet(s, exUid, setId);
    if (set) {
      set.done = false;
      delete set.completedAt;
    }
  }, true);
  if (cancelTimer) skipRest();
}

export function addSet(exUid: string, kind: SetKind) {
  updateActive((s) => {
    const e = s.exercises.find((x) => x.uid === exUid);
    if (!e) return;
    const working = e.sets.filter((x) => x.kind === "working");
    const lastW = working[working.length - 1];
    if (kind === "warmup") {
      const firstW = working[0]?.weight ?? null;
      const step = store.get().settings.unit === "kg" ? 2.5 : 5;
      const idx = e.sets.findIndex((x) => x.kind !== "warmup");
      const set: SetEntry = { id: uid(), kind, weight: firstW ? Math.round((firstW * 0.5) / step) * step || null : null, reps: null, rir: null, done: false };
      e.sets.splice(idx === -1 ? e.sets.length : idx, 0, set);
    } else if (kind === "drop") {
      // Drop set: ~20% lighter than the last working set, placed right after it.
      const ref = [...e.sets].reverse().find((x) => x.kind !== "warmup");
      const w = ref?.weight ? Math.round(ref.weight * 0.8 * 2) / 2 : null;
      e.sets.push({ id: uid(), kind, weight: w, reps: null, rir: null, done: false });
    } else {
      e.sets.push({ id: uid(), kind, weight: lastW?.weight ?? null, reps: null, rir: null, done: false });
    }
  }, true);
}

export function removeSet(exUid: string, setId: string) {
  updateActive((s) => {
    const e = s.exercises.find((x) => x.uid === exUid);
    if (e) e.sets = e.sets.filter((x) => x.id !== setId);
  }, true);
}

export function setSetKind(exUid: string, setId: string, kind: SetKind) {
  updateSet(exUid, setId, { kind }, true);
}

export function addExerciseToSession(exerciseId: string) {
  const d = store.get();
  const pe = makeProgramExercise(exerciseId, 3, 8, 12, 0, undefined, d.customExercises, d.settings);
  updateActive((s) => {
    s.exercises.push(buildSessionExercise(pe, d, false));
  }, true);
}

export function removeExercise(exUid: string) {
  updateActive((s) => {
    s.exercises = s.exercises.filter((e) => e.uid !== exUid);
    normalizeGroups(s.exercises);
  }, true);
}

export function moveExercise(exUid: string, dir: -1 | 1) {
  updateActive((s) => {
    const i = s.exercises.findIndex((e) => e.uid === exUid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= s.exercises.length) return;
    [s.exercises[i], s.exercises[j]] = [s.exercises[j], s.exercises[i]];
    normalizeGroups(s.exercises);
  }, true);
}

/** Pair an exercise with the one after it (joining that one's superset if it has one). */
export function supersetWithNext(exUid: string) {
  updateActive((s) => {
    const i = s.exercises.findIndex((e) => e.uid === exUid);
    const next = s.exercises[i + 1];
    if (i < 0 || !next) return;
    const g = s.exercises[i].group ?? next.group ?? uid();
    const old = next.group;
    for (const e of s.exercises) if (old && e.group === old) e.group = g;
    s.exercises[i].group = g;
    next.group = g;
    normalizeGroups(s.exercises);
  }, true);
}

export function leaveSuperset(exUid: string) {
  updateActive((s) => {
    const i = s.exercises.findIndex((e) => e.uid === exUid);
    if (i < 0) return;
    const g = s.exercises[i].group;
    delete s.exercises[i].group;
    // Leaving from the middle would split the group: keep the part before it.
    if (g) for (let k = i + 1; k < s.exercises.length && s.exercises[k].group === g; k++) delete s.exercises[k].group;
    normalizeGroups(s.exercises);
  }, true);
}

/** Swap the movement, keeping set count and prescription; re-prefill from the new exercise's history. */
export function substituteExercise(exUid: string, newId: string, alsoInProgram: boolean) {
  const d = store.get();
  const s = d.active;
  if (!s) return;
  const e = s.exercises.find((x) => x.uid === exUid);
  if (!e) return;
  const prev = lastPerformance(d.sessions, newId);
  const prevWorking = prev?.ex.sets.filter((x) => x.done && x.kind === "working") ?? [];
  const original = e.substitutedFrom ?? e.exerciseId;
  updateActive((draft) => {
    const t = draft.exercises.find((x) => x.uid === exUid)!;
    t.substitutedFrom = original === newId ? undefined : original;
    t.exerciseId = newId;
    let wi = 0;
    t.sets = t.sets.map((x) => {
        if (x.done) return x;
        if (x.kind === "working") {
          const w = prevWorking[wi]?.weight ?? prevWorking[prevWorking.length - 1]?.weight ?? null;
          wi++;
        return { ...x, weight: w, reps: null };
      }
      return { ...x, weight: null, reps: null };
    });
  }, true);
  if (alsoInProgram) {
    store.update((dd) => {
      const p = structuredClone(dd.program);
      const day = p.days.find((x) => x.weekday === s.weekday);
      const pe = day?.exercises.find((x) => x.exerciseId === original || x.exerciseId === e.exerciseId);
      if (pe) pe.exerciseId = newId;
      return { ...dd, program: p };
    }, true);
  }
}

/** User-confirmed weight change from the progression engine. Only touches unlogged working sets. */
export function applyWeight(exUid: string, weight: number) {
  const step = store.get().settings.unit === "kg" ? 2.5 : 5;
  updateActive((s) => {
    const e = s.exercises.find((x) => x.uid === exUid);
    if (!e) return;
    for (const x of e.sets) if (!x.done && x.kind === "working") x.weight = weight;
    const warm = e.sets.filter((x) => x.kind === "warmup" && !x.done);
    const pcts = warm.length >= 2 ? [0.5, 0.75] : [0.6];
    warm.forEach((x, i) => (x.weight = Math.round((weight * (pcts[i] ?? 0.75)) / step) * step || null));
  }, true);
}

export function setExerciseRest(exUid: string, restSec: number) {
  updateActive((s) => {
    const e = s.exercises.find((x) => x.uid === exUid);
    if (e) e.restSec = restSec;
  }, true);
}

export function setSessionExerciseNotes(exUid: string, notes: string) {
  updateActive((s) => {
    const e = s.exercises.find((x) => x.uid === exUid);
    if (e) e.notes = notes;
  });
}

export function setPersistentNote(exerciseId: string, note: string) {
  store.update((d) => ({ ...d, exerciseNotes: { ...d.exerciseNotes, [exerciseId]: note } }));
}

/**
 * Edit a finished workout. The session keeps its id, so sync treats it as a
 * newer version of the same record; records and charts are derived and
 * recompute automatically.
 */
export function updateSession(id: string, next: Session) {
  store.update((d) => ({ ...d, sessions: d.sessions.map((s) => (s.id === id ? { ...next, id } : s)) }), true);
}

export function deleteSession(id: string) {
  store.update((d) => ({ ...d, sessions: d.sessions.filter((s) => s.id !== id) }), true);
}
