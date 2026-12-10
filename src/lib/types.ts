// Versioned data model. Bump SCHEMA_VERSION and add a migration in storage.ts
// whenever a persisted shape changes.
export const SCHEMA_VERSION = 1;

export type Muscle =
  | "chest"
  | "front-delts"
  | "side-delts"
  | "rear-delts"
  | "triceps"
  | "lats"
  | "upper-back"
  | "traps"
  | "biceps"
  | "forearms"
  | "abs"
  | "obliques"
  | "lower-back"
  | "glutes"
  | "quads"
  | "hamstrings"
  | "adductors"
  | "calves"
  | "hip-flexors";

export type Equipment =
  | "barbell"
  | "dumbbell"
  | "ez-bar"
  | "cable"
  | "machine"
  | "smith"
  | "bench"
  | "rack"
  | "pullup-bar"
  | "landmine"
  | "bodyweight";

/** Drives default rest duration. */
export type LoadClass = "heavy" | "moderate" | "isolation";

export interface ExerciseDef {
  id: string;
  name: string;
  loadClass: LoadClass;
  /** Lower-body lifts progress with the larger increment. */
  region: "upper" | "lower" | "core";
  /** If true, logged weight is optional added load (e.g. pull-ups). */
  bodyweight?: boolean;
  /** True when the movement is performed one side at a time (reps are per side). */
  unilateral?: boolean;
  primary: Muscle[];
  secondary: Muscle[];
  equipment: Equipment[];
  instructions: string[];
  mistakes: string[];
  safety: string[];
  alternatives: string[];
  custom?: boolean;
  /** What a set records besides load. Default "reps". */
  tracking?: Tracking;
}

/** reps: weight × reps · time: hold/duration · distance: carries, sled, rower. */
export type Tracking = "reps" | "time" | "distance";

export interface ProgramExercise {
  uid: string;
  exerciseId: string;
  sets: number;
  repMin: number;
  repMax: number;
  /** Shown instead of the numeric range, e.g. "10 per leg". */
  repNote?: string;
  restSec: number;
  warmupSets: number;
}

export interface ProgramDay {
  /** 0 = Monday … 6 = Sunday */
  weekday: number;
  kind: "workout" | "recovery";
  name: string;
  focus: string;
  exercises: ProgramExercise[];
}

export interface Program {
  days: ProgramDay[];
}

export type SetKind = "warmup" | "working" | "drop";

export interface SetEntry {
  id: string;
  kind: SetKind;
  weight: number | null;
  reps: number | null;
  /** Reps in reserve (0 = failure). */
  rir: number | null;
  /** Timed sets (tracking "time"), seconds. */
  durationSec?: number | null;
  /** Distance sets (tracking "distance"), metres. */
  distanceM?: number | null;
  done: boolean;
  completedAt?: number;
}

export interface SessionExercise {
  uid: string;
  exerciseId: string;
  /** Exercise id originally scheduled, when substituted. */
  substitutedFrom?: string;
  sets: SetEntry[];
  repMin: number;
  repMax: number;
  repNote?: string;
  restSec: number;
  targetSets: number;
  notes: string;
  /** Exercises sharing a group id form a superset (performed back to back). */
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

export interface RestTimer {
  /** Absolute timestamp (ms) when rest ends; null while paused. */
  endsAt: number | null;
  /** Remaining ms captured while paused. */
  pausedRemaining: number | null;
  durationMs: number;
  label: string;
  /** Set when completion feedback has fired, so it never fires twice. */
  alerted: boolean;
}

export type CardioType = "running" | "cycling" | "stairmaster" | "walking" | "rowing" | "elliptical" | "other";
export type Intensity = "easy" | "moderate" | "hard";

export interface CardioEntry {
  id: string;
  kind: "cardio";
  at: number;
  type: CardioType;
  minutes: number;
  distance: number | null;
  distanceUnit: "mi" | "km";
  intensity: Intensity;
  calories: number | null;
  notes: string;
  /** Treadmill / indoor trainer. */
  indoor?: boolean;
  avgHr?: number | null;
  maxHr?: number | null;
  elevationM?: number | null;
}

export interface SaunaEntry {
  id: string;
  kind: "sauna";
  at: number;
  minutes: number;
  notes: string;
}

export interface CheckIn {
  id: string;
  kind: "checkin";
  at: number;
  sleepHours: number | null;
  /** 1 (none) – 5 (very sore) */
  soreness: number | null;
  /** 1 (poor) – 5 (fully recovered) */
  recovery: number | null;
  notes: string;
}

export type MealType = "breakfast" | "lunch" | "dinner" | "snack" | "other";

/** Calories eaten. */
export interface FoodEntry {
  id: string;
  kind: "food";
  at: number;
  calories: number;
  meal: MealType;
  protein: number | null;
  notes: string;
}

/** Calories burned, entered by hand (e.g. Active Calories from an Apple Watch). */
export interface BurnEntry {
  id: string;
  kind: "burn";
  at: number;
  calories: number;
  source: string;
  notes: string;
}

export type Activity = CardioEntry | SaunaEntry | CheckIn | FoodEntry | BurnEntry;

export type Theme = "dark" | "light" | "system";
export type GymProfile = "commercial" | "home" | "custom";

export interface Settings {
  theme: Theme;
  unit: "lb" | "kg";
  restHeavy: number;
  restModerate: number;
  restIsolation: number;
  autoRest: boolean;
  sound: boolean;
  vibration: boolean;
  reducedVolume: boolean;
  incUpper: number;
  incLower: number;
  bodyweight: number | null;
  gymProfile: GymProfile;
  equipment: Equipment[];
  notifications: boolean;
  /** Optional daily calories-eaten target. */
  calorieGoal: number | null;
  /** Distance display unit for cardio; stored values stay in their own units. */
  distanceUnit: "mi" | "km";
  /** How effort is shown. Stored as RIR either way (RPE = 10 − RIR). */
  effort: "rir" | "rpe";
}

export interface AppData {
  schemaVersion: number;
  createdAt: number;
  settings: Settings;
  program: Program;
  customExercises: ExerciseDef[];
  sessions: Session[];
  active: Session | null;
  timer: RestTimer | null;
  activities: Activity[];
  /** Persistent per-exercise notes (form cues, seat settings). */
  exerciseNotes: Record<string, string>;
  /** Recovery checklist ticks keyed by yyyy-mm-dd. */
  recoveryChecks: Record<string, string[]>;
}
