import { getExercise } from "./exercises";
import type { ExerciseDef, LoadClass, Program, ProgramDay, ProgramExercise, Settings } from "./types";
import { uid } from "./utils";

type Row = [exerciseId: string, sets: number, repMin: number, repMax: number, warmups?: number, repNote?: string];

export const DEFAULT_REST: Record<LoadClass, number> = { heavy: 150, moderate: 105, isolation: 75 };

export function restFor(loadClass: LoadClass, s?: Pick<Settings, "restHeavy" | "restModerate" | "restIsolation">): number {
  if (!s) return DEFAULT_REST[loadClass];
  return loadClass === "heavy" ? s.restHeavy : loadClass === "moderate" ? s.restModerate : s.restIsolation;
}

function day(weekday: number, name: string, focus: string, rows: Row[]): ProgramDay {
  return {
    weekday,
    kind: "workout",
    name,
    focus,
    exercises: rows.map(([exerciseId, sets, repMin, repMax, warmups = 0, repNote]) => makeProgramExercise(exerciseId, sets, repMin, repMax, warmups, repNote)),
  };
}

export function makeProgramExercise(
  exerciseId: string,
  sets = 3,
  repMin = 8,
  repMax = 12,
  warmupSets = 0,
  repNote?: string,
  custom: ExerciseDef[] = [],
  settings?: Settings,
): ProgramExercise {
  const ex = getExercise(exerciseId, custom);
  return { uid: uid(), exerciseId, sets, repMin, repMax, repNote, restSec: restFor(ex.loadClass, settings), warmupSets };
}

export function defaultProgram(): Program {
  return {
    days: [
      day(0, "Push A", "Chest emphasis", [
        ["bench-press", 3, 6, 8, 2],
        ["incline-db-press", 3, 8, 12, 1],
        ["cable-fly", 3, 12, 15],
        ["seated-db-shoulder-press", 3, 8, 12],
        ["cable-lateral-raise", 3, 12, 15],
        ["rope-pushdown", 3, 10, 15],
        ["overhead-cable-triceps", 2, 10, 12],
      ]),
      day(1, "Pull A", "Back and biceps", [
        ["lat-pulldown", 4, 8, 12, 1],
        ["chest-supported-row", 3, 8, 12],
        ["seated-cable-row", 3, 10, 12],
        ["straight-arm-pulldown", 3, 12, 15],
        ["ez-curl", 3, 8, 12],
        ["incline-db-curl", 3, 10, 12],
        ["hammer-curl", 3, 10, 12],
      ]),
      day(2, "Legs A", "Quad emphasis", [
        ["back-squat", 3, 6, 8, 2],
        ["leg-press", 3, 10, 12, 1],
        ["bulgarian-split-squat", 2, 8, 12],
        ["leg-extension", 3, 12, 15],
        ["seated-leg-curl", 3, 10, 15],
        ["standing-calf-raise", 3, 12, 15],
        ["cable-crunch", 3, 12, 15],
      ]),
      day(3, "Push B", "Shoulder emphasis", [
        ["overhead-press", 3, 6, 10, 2],
        ["incline-bench-press", 3, 8, 10, 1],
        ["machine-chest-press", 3, 10, 12],
        ["db-lateral-raise", 3, 12, 20],
        ["cable-fly", 2, 12, 15],
        ["db-overhead-triceps", 3, 10, 12],
        ["cable-pushdown", 2, 12, 15],
      ]),
      day(4, "Pull B", "Back thickness", [
        ["pull-up", 3, 6, 10, 1],
        ["t-bar-row", 3, 8, 12, 1],
        ["single-arm-cable-row", 3, 10, 12],
        ["reverse-pec-deck", 3, 12, 15],
        ["preacher-curl", 3, 10, 12],
        ["cable-curl", 2, 12, 15],
        ["cross-body-hammer-curl", 2, 10, 12],
      ]),
      day(5, "Legs B", "Posterior chain", [
        ["rdl", 3, 6, 10, 2],
        ["hip-thrust", 3, 8, 12, 1],
        ["hack-squat", 3, 8, 12, 1],
        ["lying-leg-curl", 3, 10, 15],
        ["walking-lunge", 2, 10, 10, 0, "10 per leg"],
        ["seated-calf-raise", 3, 12, 20],
        ["hanging-knee-raise", 3, 10, 15],
      ]),
      { weekday: 6, kind: "recovery", name: "Recovery", focus: "Walk, mobility, stretching", exercises: [] },
    ],
  };
}

/** Reduced volume: about one-third fewer working sets, never below 2 (or the original if already lower). */
export function reducedSets(sets: number): number {
  if (sets <= 2) return sets;
  return Math.max(2, Math.round(sets * 0.67));
}

export const RECOVERY_ITEMS: { id: string; title: string; detail: string }[] = [
  { id: "walk", title: "Light walk", detail: "20–45 minutes at a conversational pace. Optional." },
  { id: "mobility", title: "Mobility flow", detail: "Cat-cow ×10, world's greatest stretch ×5/side, 90/90 hip switches ×10, thoracic rotations ×8/side." },
  { id: "stretch", title: "Stretching", detail: "Hold 30–60 s each: hip flexors, hamstrings, calves, pecs (doorway), lats (overhead reach)." },
  { id: "hydrate", title: "Hydration", detail: "Drink water steadily through the day; add electrolytes after sauna or long cardio." },
  { id: "sleep", title: "Sleep", detail: "Aim for 7–9 hours tonight; keep a consistent bedtime." },
  { id: "protein", title: "Protein", detail: "Spread protein across meals to support recovery." },
];
