import { expect, test } from "@playwright/test";
import { ALL_EQUIPMENT, getExercise, HOME_EQUIPMENT, isAvailable } from "../../src/lib/exercises";
import { AVOID, DEFAULT_DAYS, estimateCalories, exercisesFor, generateProgram, needsSetup, startingWeight, type PlanInput } from "../../src/lib/plan";
import { defaultData, defaultProfile, migrate } from "../../src/lib/storage";

const base: PlanInput = {
  goal: "muscle",
  experience: "intermediate",
  trainingDays: DEFAULT_DAYS[6],
  sessionMinutes: 60,
  cardioPerWeek: 0,
  limitations: [],
  equipment: ALL_EQUIPMENT,
};

const workouts = (p: ReturnType<typeof generateProgram>) => p.days.filter((d) => d.kind === "workout");

test("every day count 1–7 gives exactly those workout days, with valid, unique, available exercises", () => {
  for (let n = 1; n <= 7; n++) {
    for (const equipment of [ALL_EQUIPMENT, HOME_EQUIPMENT]) {
      for (const goal of ["muscle", "strength", "fat_loss", "endurance", "health"] as const) {
        const p = generateProgram({ ...base, goal, equipment, trainingDays: DEFAULT_DAYS[n] });
        expect(p.days.map((d) => d.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
        expect(workouts(p).map((d) => d.weekday)).toEqual(DEFAULT_DAYS[n]);
        for (const d of workouts(p)) {
          expect(d.exercises.length).toBeGreaterThanOrEqual(3);
          const ids = d.exercises.map((e) => e.exerciseId);
          expect(new Set(ids).size).toBe(ids.length);
          for (const id of ids) expect(isAvailable(getExercise(id), equipment)).toBe(true);
          for (const e of d.exercises) {
            expect(e.sets).toBeGreaterThan(0);
            expect(e.repMin).toBeLessThanOrEqual(e.repMax);
          }
        }
      }
    }
  }
});

test("the split follows the number of days", () => {
  const names = (n: number, extra: Partial<PlanInput> = {}) => workouts(generateProgram({ ...base, ...extra, trainingDays: DEFAULT_DAYS[n] })).map((d) => d.name);
  expect(names(2)).toEqual(["Full Body A", "Full Body B"]);
  expect(names(3, { experience: "new" })).toEqual(["Full Body A", "Full Body B", "Full Body C"]);
  expect(names(4)).toEqual(["Upper A", "Lower A", "Upper B", "Lower B"]);
  expect(names(6)).toEqual(["Push A", "Pull A", "Legs A", "Push B", "Pull B", "Legs B"]);
  // Chosen days are respected, in weekday order, duplicates and out-of-range ignored.
  const p = generateProgram({ ...base, trainingDays: [6, 2, 2, 9, 4] });
  expect(workouts(p).map((d) => d.weekday)).toEqual([2, 4, 6]);
});

test("session length sets how many exercises a day gets", () => {
  expect([30, 45, 60, 90].map(exercisesFor)).toEqual([4, 5, 6, 7]);
  for (const [min, max] of [[30, 4], [45, 5], [60, 6]] as const)
    for (const d of workouts(generateProgram({ ...base, sessionMinutes: min }))) expect(d.exercises.length).toBeLessThanOrEqual(max);
});

test("limitations leave out the lifts that load them", () => {
  for (const lim of Object.keys(AVOID) as (keyof typeof AVOID)[]) {
    const p = generateProgram({ ...base, limitations: [lim] });
    const ids = workouts(p).flatMap((d) => d.exercises.map((e) => e.exerciseId));
    for (const bad of AVOID[lim]) expect(ids).not.toContain(bad);
    for (const d of workouts(p)) expect(d.exercises.length).toBeGreaterThanOrEqual(3);
  }
});

test("novices get fewer sets; cardio shows on recovery days when asked for", () => {
  const novice = workouts(generateProgram({ ...base, experience: "new" }));
  for (const d of novice) for (const e of d.exercises) expect(e.sets).toBeLessThanOrEqual(2);
  const rec = (x: Partial<PlanInput>) => generateProgram({ ...base, trainingDays: DEFAULT_DAYS[3], ...x }).days.find((d) => d.kind === "recovery")!.focus;
  expect(rec({ cardioPerWeek: 2 })).toMatch(/cardio/i);
  expect(rec({ cardioPerWeek: 0, goal: "muscle" })).not.toMatch(/cardio/i);
});

test("calorie estimate needs every input and never goes below resting needs", () => {
  const p = { sex: "male" as const, birthYear: 1996, heightCm: 180, dailyActivity: "sedentary" as const, goals: ["muscle" as const], daysPerWeek: 4 };
  const now = new Date("2026-06-01");
  // 82 kg male, 30, 180 cm: BMR 10·82 + 6.25·180 − 150 + 5 = 1800; × (1.2 + 0.1) = 2340.
  const e = estimateCalories(p, 82, "kg", now)!;
  expect(e.maintenance).toBe(2350);
  expect(e.target).toBe(2550); // +8% for muscle
  expect(e.proteinG).toEqual([131, 180]);
  expect(estimateCalories({ ...p, goals: ["fat_loss"] }, 82, "kg", now)!.target).toBe(2000); // −15%
  expect(estimateCalories(p, 180.78, "lb", now)!.maintenance).toBe(2350);
  for (const missing of [{ sex: null }, { birthYear: null }, { heightCm: null }, { dailyActivity: null }])
    expect(estimateCalories({ ...p, ...missing }, 82, "kg", now)).toBeNull();
  expect(estimateCalories(p, null, "kg", now)).toBeNull();
  expect(estimateCalories({ ...p, birthYear: 2020 }, 82, "kg", now)).toBeNull();
});

test("starting weight comes from a recent set, rounded down to the step", () => {
  // 185 × 5 → e1RM 215.8; for a top of 8 reps (+2 in reserve) → 161.9 → 160.
  expect(startingWeight({ weight: 185, reps: 5 }, 8, 5)).toBe(160);
  expect(startingWeight({ weight: 185, reps: 5 }, 6, 5)).toBe(170);
  expect(startingWeight(undefined, 8, 5)).toBeNull();
  expect(startingWeight({ weight: 0, reps: 5 }, 8, 5)).toBeNull();
  expect(startingWeight({ weight: 5, reps: 1 }, 12, 2.5)).toBe(2.5);
});

test("setup shows only for a brand-new, empty account", () => {
  const d = defaultData();
  expect(needsSetup(d)).toBe(true);
  expect(needsSetup({ ...d, profile: { ...d.profile, skippedAt: 1 } })).toBe(false);
  expect(needsSetup({ ...d, profile: { ...d.profile, completedAt: 1 } })).toBe(false);
  expect(needsSetup({ ...d, sessions: [{}] })).toBe(false);
  expect(needsSetup({ ...d, activities: [{}] })).toBe(false);
});

test("older saved data gains a default profile without losing anything", () => {
  const old = defaultData() as unknown as Record<string, unknown>;
  delete old.profile;
  const m = migrate(old);
  expect(m.profile).toEqual(defaultProfile());
  const partial = migrate({ ...defaultData(), profile: { goals: ["strength"], completedAt: 5 } });
  expect(partial.profile.goals).toEqual(["strength"]);
  expect(partial.profile.completedAt).toBe(5);
  expect(partial.profile.trainingDays).toEqual(defaultProfile().trainingDays);
});
