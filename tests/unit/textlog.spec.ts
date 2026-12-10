import { expect, test } from "@playwright/test";
import { allExercises } from "../../src/lib/exercises";
import { defaultProgram } from "../../src/lib/program";
import { parseWorkoutText, wordsToDigits } from "../../src/lib/textlog";

const ex = allExercises([]);
const prefer = defaultProgram().days.flatMap((d) => d.exercises.map((e) => e.exerciseId));
const parse = (t: string, unit: "lb" | "kg" = "lb") => parseWorkoutText(t, ex, prefer, unit);
const summary = (t: string, unit: "lb" | "kg" = "lb") =>
  parse(t, unit).items.map((i) =>
    i.kind === "lift" ? `${i.exercise?.name ?? "?" + i.name}: ${i.sets.map((s) => `${s.weight ?? "bw"}x${s.reps}`).join(" ")}` : `${i.type} ${i.minutes}min ${i.distance ?? ""}${i.distance ? i.distanceUnit : ""}`.trim(),
  );

test("number words", () => {
  expect(wordsToDigits("three sets of eight at one thirty five")).toBe("3 sets of 8 at 135");
  expect(wordsToDigits("two hundred and twenty five for five")).toBe("225 for 5");
  expect(wordsToDigits("twenty-five")).toBe("25");
  expect(wordsToDigits("at one thirty five, then five.")).toBe("at 135, then 5.");
});

test("parses common ways of describing a workout", () => {
  const cases: [string, string[]][] = [
    ["Bench 135x8, 135x8, 145x6", ["Barbell bench press: 135x8 135x8 145x6"]],
    ["squats 3 sets of 5 at 225", ["Barbell squat: 225x5 225x5 225x5"]],
    ["lat pulldown 120 for 10, 10, 9", ["Lat pulldown: 120x10 120x10 120x9"]],
    ["pull ups 3x10", ["Pull-up or assisted pull-up: bwx10 bwx10 bwx10"]],
    ["RDL 185 x 8 x 3", ["Romanian deadlift: 185x8 185x8 185x8"]],
    ["incline dumbbell press 3x10 at 60", ["Incline dumbbell press: 60x10 60x10 60x10"]],
    ["leg press 270 pounds 4 sets 12 reps", ["Leg press: 270x12 270x12 270x12 270x12"]],
    ["hammer curls 30 lbs 3 sets of 12", ["Hammer curl: 30x12 30x12 30x12"]],
    ["face pulls 50x15 for 3 sets", ["Cable face pull: 50x15 50x15 50x15"]],
    ["ran 2 miles in 20 minutes", ["running 20min 2mi"]],
    ["30 min on the stairmaster", ["stairmaster 30min"]],
    ["three sets of eight on bench at one thirty five", ["Barbell bench press: 135x8 135x8 135x8"]],
  ];
  for (const [t, want] of cases) expect(summary(t), t).toEqual(want);
});

test("splits a whole dictated workout into exercises", () => {
  const t = "Today I did bench 135x8, 145x6, then incline dumbbell press 3x10 at 60, cable flyes 3 sets of 12 at 30. Then tricep pushdowns 50 for 12, 12, 10 and lateral raises 20x15x3";
  expect(summary(t)).toEqual([
    "Barbell bench press: 135x8 145x6",
    "Incline dumbbell press: 60x10 60x10 60x10",
    "Cable chest fly: 30x12 30x12 30x12",
    "Triceps rope pushdown: 50x12 50x12 50x10",
    expect.stringMatching(/lateral raise: 20x15 20x15 20x15$/),
  ]);
});

test("flags what it can't understand and converts units", () => {
  const r = parse("zercher carry 100x20\nbench 135");
  expect(r.items[0].kind === "lift" && r.items[0].exercise).toBeNull();
  expect(r.items[1].issue).toMatch(/reps/);
  expect(summary("bench 60kg 3x8")).toEqual(["Barbell bench press: 132x8 132x8 132x8"]);
  expect(parse("yesterday bench 3x5 at 185").yesterday).toBe(true);
});
