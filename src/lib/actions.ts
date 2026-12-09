"use client";

import { getExercise } from "./exercises";
import { makeProgramExercise } from "./program";
import { store, updateActive } from "./store";
import { skipRest, startRest } from "./timer";
import { buildSession, buildSessionExercise, lastPerformance } from "./training";
import type { ProgramDay, Session, SetEntry, SetKind } from "./types";
import { uid } from "./utils";

export function startWorkout(day: ProgramDay, reduced: boolean) {
  const d = store.get();
  if (d.active) return;
  store.set({ ...d, active: buildSession(d, day, reduced), timer: null }, true);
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

export function completeSet(exUid: string, setId: string, fallback: { weight: number | null; reps: number | null }): CompleteResult {
  const d = store.get();
  const s = d.active;
  if (!s) return { ok: false, reason: "No active workout" };
  const { e, set } = findSet(s, exUid, setId);
  if (!e || !set) return { ok: false, reason: "Set not found" };
  const ex = getExercise(e.exerciseId, d.customExercises);
  const weight = set.weight ?? fallback.weight;
  const reps = set.reps ?? fallback.reps;
  if (reps === null || reps <= 0) return { ok: false, reason: "Enter reps first" };
  if ((weight === null || weight < 0) && !ex.bodyweight) return { ok: false, reason: "Enter a weight first" };
  updateActive((draft) => {
    const t = findSet(draft, exUid, setId).set!;
    t.weight = weight;
    t.reps = reps;
    t.done = true;
    t.completedAt = Date.now();
  }, true);
  let startedTimer = false;
  if (set.kind !== "warmup" && d.settings.autoRest) {
    startRest(e.restSec, ex.name);
    startedTimer = true;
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
  }, true);
}

export function moveExercise(exUid: string, dir: -1 | 1) {
  updateActive((s) => {
    const i = s.exercises.findIndex((e) => e.uid === exUid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= s.exercises.length) return;
    [s.exercises[i], s.exercises[j]] = [s.exercises[j], s.exercises[i]];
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

export function deleteSession(id: string) {
  store.update((d) => ({ ...d, sessions: d.sessions.filter((s) => s.id !== id) }), true);
}
