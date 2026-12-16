import { ALL_EQUIPMENT } from "./exercises";
import { defaultProgram } from "./program";
import { SCHEMA_VERSION, type AppData, type Profile, type Settings } from "./types";

export const STORAGE_KEY = "bo-ppl:data";
/** Previous good copy, rotated on every successful save, for crash recovery. */
export const BACKUP_KEY = "bo-ppl:data:prev";

export function defaultSettings(): Settings {
  return {
    theme: "dark",
    unit: "lb",
    restHeavy: 150,
    restModerate: 105,
    restIsolation: 75,
    autoRest: true,
    sound: true,
    vibration: true,
    reducedVolume: false,
    incUpper: 5,
    incLower: 10,
    bodyweight: null,
    gymProfile: "commercial",
    equipment: [...ALL_EQUIPMENT],
    notifications: false,
    calorieGoal: null,
    distanceUnit: "mi",
    effort: "rir",
    keepAwake: true,
    barWeight: null,
  };
}

/** Load increments that suit each weight unit. */
export function defaultIncrements(unit: Settings["unit"]): Pick<Settings, "incUpper" | "incLower"> {
  return unit === "kg" ? { incUpper: 2.5, incLower: 5 } : { incUpper: 5, incLower: 10 };
}

/** Switch the weight unit, converting every stored weight (rounded to 0.5 kg / 1 lb). */
export function convertUnits(d: AppData, factor: number, unit: Settings["unit"]): AppData {
  const step = unit === "kg" ? 0.5 : 1;
  const r = (w: number | null) => (w === null ? null : Math.round((w * factor) / step) * step);
  const sessions = d.sessions.map((s) => ({ ...s, exercises: s.exercises.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, weight: r(x.weight) })) })) }));
  const active = d.active ? { ...d.active, exercises: d.active.exercises.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, weight: r(x.weight) })) })) } : null;
  const bw = d.settings.bodyweight === null ? null : Math.round(d.settings.bodyweight * factor * 10) / 10;
  // Weights entered during setup are in the same unit and must move with it.
  const baselines = Object.fromEntries(Object.entries(d.profile.baselines).map(([id, b]) => [id, { ...b, weight: r(b.weight) ?? b.weight }]));
  const targetWeight = d.profile.targetWeight === null ? null : Math.round(d.profile.targetWeight * factor * 10) / 10;
  return { ...d, sessions, active, profile: { ...d.profile, baselines, targetWeight }, settings: { ...d.settings, unit, bodyweight: bw, barWeight: null, ...defaultIncrements(unit) } };
}

export function defaultProfile(): Profile {
  return {
    completedAt: null,
    skippedAt: null,
    name: null,
    goals: [],
    targetWeight: null,
    sex: null,
    birthYear: null,
    heightCm: null,
    dailyActivity: null,
    limitations: [],
    limitationNotes: "",
    experience: null,
    recentDaysPerWeek: null,
    recentCardio: null,
    baselines: {},
    daysPerWeek: 6,
    trainingDays: [0, 1, 2, 3, 4, 5],
    sessionMinutes: 60,
    cardioPerWeek: 0,
  };
}

export function defaultData(): AppData {
  return {
    schemaVersion: SCHEMA_VERSION,
    createdAt: Date.now(),
    settings: defaultSettings(),
    profile: defaultProfile(),
    program: defaultProgram(),
    customExercises: [],
    sessions: [],
    active: null,
    timer: null,
    activities: [],
    exerciseNotes: {},
    recoveryChecks: {},
  };
}

type Migration = (d: Record<string, unknown>) => Record<string, unknown>;

/**
 * migrations[n] upgrades a document from schemaVersion n to n + 1.
 * Version 0 represents an unversioned/legacy document.
 */
const migrations: Record<number, Migration> = {
  0: (d) => ({ ...d, schemaVersion: 1 }),
};

export class DataError extends Error {}

/** Upgrade any supported document to the current schema and fill missing fields. */
export function migrate(raw: unknown): AppData {
  if (!raw || typeof raw !== "object") throw new DataError("Not a valid backup file.");
  let doc = raw as Record<string, unknown>;
  let v = typeof doc.schemaVersion === "number" ? doc.schemaVersion : 0;
  if (v > SCHEMA_VERSION) {
    throw new DataError(`This backup was made by a newer version of the app (schema ${v}). Update the app first.`);
  }
  while (v < SCHEMA_VERSION) {
    const m = migrations[v];
    if (!m) throw new DataError(`No migration from schema ${v}.`);
    doc = m(doc);
    v = doc.schemaVersion as number;
  }
  const base = defaultData();
  const rawSettings = (doc.settings as Partial<Settings>) ?? {};
  const settings = { ...base.settings, ...rawSettings } as Settings;
  // Older documents had no distance unit: follow the weight unit they chose.
  if (!rawSettings.distanceUnit) settings.distanceUnit = settings.unit === "kg" ? "km" : "mi";
  const program = (doc.program as AppData["program"]) ?? base.program;
  if (!Array.isArray(program.days) || program.days.length !== 7) throw new DataError("Backup program is malformed.");
  const sessions = Array.isArray(doc.sessions) ? (doc.sessions as AppData["sessions"]) : [];
  for (const s of sessions) {
    if (typeof s.id !== "string" || typeof s.startedAt !== "number" || !Array.isArray(s.exercises)) {
      throw new DataError("Backup contains a malformed workout session.");
    }
  }
  return {
    ...base,
    ...(doc as Partial<AppData>),
    schemaVersion: SCHEMA_VERSION,
    settings,
    profile: { ...base.profile, ...((doc.profile as Partial<Profile>) ?? {}) },
    program,
    sessions,
    customExercises: Array.isArray(doc.customExercises) ? (doc.customExercises as AppData["customExercises"]) : [],
    activities: Array.isArray(doc.activities) ? (doc.activities as AppData["activities"]) : [],
    exerciseNotes: (doc.exerciseNotes as AppData["exerciseNotes"]) ?? {},
    recoveryChecks: (doc.recoveryChecks as AppData["recoveryChecks"]) ?? {},
    active: (doc.active as AppData["active"]) ?? null,
    timer: (doc.timer as AppData["timer"]) ?? null,
  };
}

export function loadData(): AppData {
  if (typeof window === "undefined") return defaultData();
  for (const key of [STORAGE_KEY, BACKUP_KEY]) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) return migrate(JSON.parse(raw));
    } catch (e) {
      console.warn(`Could not read ${key}`, e);
    }
  }
  return defaultData();
}

export type SaveResult = { ok: true } | { ok: false; error: string };

export function saveData(data: AppData): SaveResult {
  try {
    const json = JSON.stringify(data);
    const prev = window.localStorage.getItem(STORAGE_KEY);
    if (prev === json) return { ok: true };
    window.localStorage.setItem(STORAGE_KEY, json);
    if (prev && prev !== json) {
      try {
        window.localStorage.setItem(BACKUP_KEY, prev);
      } catch {
        // Quota is tight: drop the rolling backup rather than the primary copy.
        window.localStorage.removeItem(BACKUP_KEY);
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Unknown storage error" };
  }
}

export function storageBytes(): number {
  if (typeof window === "undefined") return 0;
  let n = 0;
  for (const k of [STORAGE_KEY, BACKUP_KEY]) n += (window.localStorage.getItem(k)?.length ?? 0) * 2;
  return n;
}
