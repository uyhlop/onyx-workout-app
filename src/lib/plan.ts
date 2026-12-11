/**
 * Builds a weekly program from what the user told us during setup: goal,
 * experience, days per week, session length, equipment and any joints to go
 * easy on. Pure functions, so the result is predictable and testable.
 */
import { getExercise, isAvailable } from "./exercises";
import { makeProgramExercise } from "./program";
import type { DailyActivity, Equipment, Experience, Goal, Limitation, Profile, Program, ProgramDay, ProgramExercise, Settings } from "./types";
import { DAY_NAMES } from "./utils";

type Pattern =
  | "press"
  | "inclinePress"
  | "chestIso"
  | "overheadPress"
  | "lateral"
  | "rearDelt"
  | "triceps"
  | "tricepsOverhead"
  | "verticalPull"
  | "verticalPull2"
  | "row"
  | "row2"
  | "heavyRow"
  | "biceps"
  | "biceps2"
  | "squat"
  | "squat2"
  | "singleLeg"
  | "quadIso"
  | "hinge"
  | "glute"
  | "hamCurl"
  | "calf"
  | "core";

/** Candidates in order of preference; the first one the user can do is used. */
const CANDIDATES: Record<Pattern, string[]> = {
  press: ["bench-press", "db-bench-press", "smith-bench-press", "machine-chest-press", "push-up"],
  inclinePress: ["incline-db-press", "incline-bench-press", "machine-chest-press", "push-up"],
  chestIso: ["cable-fly", "pec-deck", "db-fly"],
  overheadPress: ["overhead-press", "seated-db-shoulder-press", "machine-shoulder-press"],
  lateral: ["cable-lateral-raise", "db-lateral-raise", "machine-lateral-raise"],
  rearDelt: ["face-pull", "reverse-pec-deck", "rear-delt-fly"],
  triceps: ["rope-pushdown", "cable-pushdown", "db-overhead-triceps", "skull-crusher", "dip"],
  tricepsOverhead: ["overhead-cable-triceps", "db-overhead-triceps", "skull-crusher"],
  verticalPull: ["lat-pulldown", "pull-up", "chin-up"],
  verticalPull2: ["pull-up", "chin-up", "lat-pulldown"],
  row: ["chest-supported-row", "seated-cable-row", "machine-row", "db-row"],
  row2: ["seated-cable-row", "single-arm-cable-row", "db-row", "machine-row"],
  heavyRow: ["t-bar-row", "chest-supported-row", "db-row"],
  biceps: ["ez-curl", "db-curl", "cable-curl"],
  biceps2: ["incline-db-curl", "hammer-curl", "preacher-curl", "cable-curl", "db-curl"],
  squat: ["back-squat", "hack-squat", "smith-squat", "leg-press", "goblet-squat"],
  squat2: ["leg-press", "hack-squat", "goblet-squat", "bulgarian-split-squat"],
  singleLeg: ["bulgarian-split-squat", "walking-lunge", "goblet-squat"],
  quadIso: ["leg-extension", "goblet-squat"],
  hinge: ["rdl", "db-rdl", "hip-thrust", "glute-bridge"],
  glute: ["hip-thrust", "glute-bridge"],
  hamCurl: ["lying-leg-curl", "seated-leg-curl", "db-rdl", "glute-bridge"],
  calf: ["standing-calf-raise", "seated-calf-raise", "leg-press-calf-raise"],
  core: ["cable-crunch", "hanging-knee-raise", "plank"],
};

/**
 * Exercises left out for each sore spot. Conservative defaults so the first plan
 * doesn't load a joint the user flagged; they can add anything back.
 */
export const AVOID: Record<Limitation, string[]> = {
  shoulder: ["overhead-press", "seated-db-shoulder-press", "machine-shoulder-press", "dip", "bench-press", "incline-bench-press", "close-grip-bench", "skull-crusher"],
  lower_back: ["back-squat", "smith-squat", "rdl", "db-rdl", "t-bar-row", "walking-lunge"],
  knee: ["back-squat", "smith-squat", "hack-squat", "bulgarian-split-squat", "walking-lunge", "leg-extension", "goblet-squat"],
  hip: ["back-squat", "bulgarian-split-squat", "walking-lunge", "hanging-knee-raise"],
  wrist_elbow: ["skull-crusher", "close-grip-bench", "preacher-curl", "push-up", "dip", "ez-curl"],
  neck: ["back-squat", "overhead-press"],
};

type Role = "main" | "secondary" | "accessory";
type Slot = [Pattern, Role];
interface Template {
  name: string;
  focus: string;
  slots: Slot[];
}

const T = {
  fullA: { name: "Full Body A", focus: "Squat, press, pull", slots: [["squat", "main"], ["press", "main"], ["verticalPull", "secondary"], ["hamCurl", "accessory"], ["lateral", "accessory"], ["biceps", "accessory"], ["core", "accessory"]] },
  fullB: { name: "Full Body B", focus: "Hinge, overhead press, row", slots: [["hinge", "main"], ["overheadPress", "main"], ["row", "secondary"], ["squat2", "secondary"], ["chestIso", "accessory"], ["triceps", "accessory"], ["calf", "accessory"]] },
  fullC: { name: "Full Body C", focus: "Legs, incline press, back", slots: [["squat2", "main"], ["inclinePress", "main"], ["row2", "secondary"], ["glute", "secondary"], ["rearDelt", "accessory"], ["biceps2", "accessory"], ["core", "accessory"]] },
  upperA: { name: "Upper A", focus: "Chest and back", slots: [["press", "main"], ["row", "main"], ["overheadPress", "secondary"], ["verticalPull", "secondary"], ["lateral", "accessory"], ["triceps", "accessory"], ["biceps", "accessory"]] },
  upperB: { name: "Upper B", focus: "Back and shoulders", slots: [["verticalPull", "main"], ["inclinePress", "main"], ["row2", "secondary"], ["chestIso", "accessory"], ["rearDelt", "accessory"], ["biceps2", "accessory"], ["tricepsOverhead", "accessory"]] },
  lowerA: { name: "Lower A", focus: "Quad emphasis", slots: [["squat", "main"], ["hamCurl", "secondary"], ["squat2", "secondary"], ["quadIso", "accessory"], ["calf", "accessory"], ["core", "accessory"]] },
  lowerB: { name: "Lower B", focus: "Posterior chain", slots: [["hinge", "main"], ["glute", "secondary"], ["singleLeg", "secondary"], ["hamCurl", "accessory"], ["calf", "accessory"], ["core", "accessory"]] },
  pushA: { name: "Push A", focus: "Chest emphasis", slots: [["press", "main"], ["inclinePress", "secondary"], ["overheadPress", "secondary"], ["chestIso", "accessory"], ["lateral", "accessory"], ["triceps", "accessory"], ["tricepsOverhead", "accessory"]] },
  pullA: { name: "Pull A", focus: "Back and biceps", slots: [["verticalPull", "main"], ["row", "secondary"], ["row2", "secondary"], ["rearDelt", "accessory"], ["biceps", "accessory"], ["biceps2", "accessory"], ["core", "accessory"]] },
  legsA: { name: "Legs A", focus: "Quad emphasis", slots: [["squat", "main"], ["squat2", "secondary"], ["hamCurl", "secondary"], ["singleLeg", "accessory"], ["quadIso", "accessory"], ["calf", "accessory"], ["core", "accessory"]] },
  pushB: { name: "Push B", focus: "Shoulder emphasis", slots: [["overheadPress", "main"], ["inclinePress", "secondary"], ["press", "secondary"], ["lateral", "accessory"], ["chestIso", "accessory"], ["tricepsOverhead", "accessory"], ["triceps", "accessory"]] },
  pullB: { name: "Pull B", focus: "Back thickness", slots: [["verticalPull2", "main"], ["heavyRow", "secondary"], ["row2", "secondary"], ["rearDelt", "accessory"], ["biceps2", "accessory"], ["biceps", "accessory"]] },
  legsB: { name: "Legs B", focus: "Posterior chain", slots: [["hinge", "main"], ["glute", "secondary"], ["squat2", "secondary"], ["hamCurl", "accessory"], ["singleLeg", "accessory"], ["calf", "accessory"], ["core", "accessory"]] },
} satisfies Record<string, Template>;

/** Default weekdays for each number of training days (0 = Monday). */
export const DEFAULT_DAYS: Record<number, number[]> = {
  1: [0],
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 1, 3, 4],
  5: [0, 1, 2, 4, 5],
  6: [0, 1, 2, 3, 4, 5],
  7: [0, 1, 2, 3, 4, 5, 6],
};

export function splitFor(days: number, goal: Goal, experience: Experience | null): Template[] {
  const novice = experience === "new" || experience === "beginner";
  if (days <= 2) return [T.fullA, T.fullB];
  if (days === 3) return novice || goal === "fat_loss" || goal === "health" || goal === "endurance" ? [T.fullA, T.fullB, T.fullC] : [T.pushA, T.pullA, T.legsA];
  if (days === 4) return [T.upperA, T.lowerA, T.upperB, T.lowerB];
  if (days === 5) return [T.upperA, T.lowerA, T.pushA, T.pullA, T.legsA];
  return [T.pushA, T.pullA, T.legsA, T.pushB, T.pullB, T.legsB];
}

/** How many exercises fit in a session of this length. */
export function exercisesFor(minutes: number): number {
  if (minutes <= 30) return 4;
  if (minutes <= 45) return 5;
  if (minutes <= 60) return 6;
  return 7;
}

interface Dose {
  sets: number;
  repMin: number;
  repMax: number;
  warmups: number;
}

export function doseFor(role: Role, goal: Goal, experience: Experience | null): Dose {
  const novice = experience === "new" || experience === "beginner";
  const reps: Record<Goal, Record<Role, [number, number]>> = {
    strength: { main: [4, 6], secondary: [6, 10], accessory: [10, 15] },
    muscle: { main: [6, 10], secondary: [8, 12], accessory: [12, 15] },
    fat_loss: { main: [8, 12], secondary: [10, 12], accessory: [12, 15] },
    endurance: { main: [8, 12], secondary: [10, 15], accessory: [12, 20] },
    health: { main: [8, 12], secondary: [10, 12], accessory: [12, 15] },
  };
  let sets = role === "accessory" ? 2 : 3;
  if (goal === "strength" && role === "main") sets = 4;
  if (goal === "muscle" && role !== "main" && experience === "advanced") sets += 1;
  if (experience === "new") sets = Math.min(sets, 2);
  else if (novice) sets = Math.min(sets, 3);
  const warmups = role === "main" ? (experience === "new" ? 1 : 2) : role === "secondary" && !novice ? 1 : 0;
  const [repMin, repMax] = reps[goal][role];
  return { sets, repMin, repMax, warmups };
}

export function pick(pattern: Pattern, equipment: Equipment[], limitations: Limitation[], used: Set<string>): string | null {
  const avoid = new Set(limitations.flatMap((l) => AVOID[l]));
  for (const id of CANDIDATES[pattern]) {
    if (used.has(id) || avoid.has(id)) continue;
    if (isAvailable(getExercise(id), equipment)) return id;
  }
  return null;
}

export interface PlanInput {
  goal: Goal;
  experience: Experience | null;
  trainingDays: number[];
  sessionMinutes: number;
  cardioPerWeek: number;
  limitations: Limitation[];
  equipment: Equipment[];
  settings?: Settings;
}

export function generateProgram(input: PlanInput): Program {
  const trainingDays = [...new Set(input.trainingDays)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  const templates = splitFor(trainingDays.length, input.goal, input.experience);
  const perDay = exercisesFor(input.sessionMinutes);
  const cardioFocus =
    input.cardioPerWeek > 0 || input.goal === "endurance" || input.goal === "fat_loss" ? "Easy cardio 20–40 min, walk or mobility" : "Walk, mobility, stretching";
  const days: ProgramDay[] = DAY_NAMES.map((_, weekday) => {
    const i = trainingDays.indexOf(weekday);
    if (i < 0) return { weekday, kind: "recovery", name: "Recovery", focus: cardioFocus, exercises: [] };
    // Repeat the split when there are more days than templates (7 days).
    const t = templates[i % templates.length];
    const used = new Set<string>();
    const exercises: ProgramExercise[] = [];
    for (const [pattern, role] of t.slots) {
      if (exercises.length >= perDay) break;
      const id = pick(pattern, input.equipment, input.limitations, used);
      if (!id) continue;
      used.add(id);
      const d = doseFor(role, input.goal, input.experience);
      const ex = getExercise(id);
      const timed = ex.tracking === "time";
      exercises.push(makeProgramExercise(id, d.sets, timed ? 30 : d.repMin, timed ? 60 : d.repMax, timed ? 0 : d.warmups, timed ? "30–60 s hold" : undefined, [], input.settings));
    }
    return { weekday, kind: "workout", name: t.name, focus: t.focus, exercises };
  });
  return { days };
}

export function programFromProfile(profile: Profile, settings: Settings): Program {
  return generateProgram({
    goal: profile.goals[0] ?? "muscle",
    experience: profile.experience,
    trainingDays: profile.trainingDays,
    sessionMinutes: profile.sessionMinutes,
    cardioPerWeek: profile.cardioPerWeek,
    limitations: profile.limitations,
    equipment: settings.equipment,
    settings,
  });
}

// ---------- calories ----------

const ACTIVITY_FACTOR: Record<DailyActivity, number> = { sedentary: 1.2, light: 1.35, active: 1.5, very_active: 1.65 };

export interface CalorieEstimate {
  maintenance: number;
  target: number;
  proteinG: [number, number];
}

/**
 * Mifflin–St Jeor resting energy × an activity factor (daily life plus training
 * days), adjusted for the goal. Returns null unless every input is known: we
 * don't estimate from guesses.
 */
export function estimateCalories(p: Pick<Profile, "sex" | "birthYear" | "heightCm" | "dailyActivity" | "goals" | "daysPerWeek">, weight: number | null, unit: "lb" | "kg", now = new Date()): CalorieEstimate | null {
  if (!p.sex || !p.birthYear || !p.heightCm || !p.dailyActivity || !weight) return null;
  const kg = unit === "kg" ? weight : weight * 0.45359237;
  const age = now.getFullYear() - p.birthYear;
  if (age < 13 || age > 100 || kg < 30 || kg > 300 || p.heightCm < 120 || p.heightCm > 230) return null;
  const sexTerm = p.sex === "male" ? 5 : p.sex === "female" ? -161 : -78;
  const bmr = 10 * kg + 6.25 * p.heightCm - 5 * age + sexTerm;
  const maintenance = bmr * (ACTIVITY_FACTOR[p.dailyActivity] + 0.025 * Math.min(7, Math.max(0, p.daysPerWeek)));
  const goal = p.goals[0];
  let target = goal === "fat_loss" ? maintenance * 0.85 : goal === "muscle" ? maintenance * 1.08 : maintenance;
  target = Math.max(target, bmr * 1.1); // never suggest eating below resting needs
  const r50 = (n: number) => Math.round(n / 50) * 50;
  return { maintenance: r50(maintenance), target: r50(target), proteinG: [Math.round(kg * 1.6), Math.round(kg * 2.2)] };
}

/** Whether the full-screen setup should show: a brand-new user who hasn't finished or skipped it. */
export function needsSetup(d: { profile: Profile; sessions: unknown[]; activities: unknown[]; active: unknown }): boolean {
  return !d.profile.completedAt && !d.profile.skippedAt && d.sessions.length === 0 && d.activities.length === 0 && !d.active;
}

/** First-time working weight from a known recent set: aim for the top of the range with ~2 reps left. */
export function startingWeight(baseline: { weight: number; reps: number } | undefined, repMax: number, step: number): number | null {
  if (!baseline || baseline.weight <= 0 || baseline.reps <= 0) return null;
  const e1 = baseline.weight * (1 + baseline.reps / 30);
  const w = e1 / (1 + (repMax + 2) / 30);
  return Math.max(step, Math.floor(w / step) * step);
}
