import { expect, test } from "@playwright/test";
import { LIBRARY } from "../../server/src/exerciseNames";
import { buildSession, e1rm as serverE1rm, personalRecords, resolveExercise, type AppDoc } from "../../server/src/strength";
import { BUILTIN_EXERCISES } from "../../src/lib/exercises";
import { computeRecords, e1rm } from "../../src/lib/training";
import type { Session } from "../../src/lib/types";

test("server exercise map matches the app library (run scripts/gen-exercise-names.mjs if this fails)", () => {
  expect(Object.keys(LIBRARY).sort()).toEqual(BUILTIN_EXERCISES.map((e) => e.id).sort());
  for (const e of BUILTIN_EXERCISES) expect(LIBRARY[e.id], e.id).toEqual({ name: e.name, tracking: e.tracking ?? "reps", bodyweight: !!e.bodyweight });
});

test("server records and e1RM agree with the app's computeRecords", () => {
  for (const [w, r] of [[100, 5], [225, 1], [60, 15], [60, 16], [0, 5], [null, 5]] as const) expect(serverE1rm(w, r)).toBe(e1rm(w, r));
  const mk = (id: string, at: number, sets: [string, number | null, number | null, number?][]): Session => ({
    id,
    weekday: 0,
    dayName: "X",
    startedAt: at,
    reducedVolume: false,
    notes: "",
    exercises: [{ uid: id, exerciseId: "bench-press", repMin: 5, repMax: 8, restSec: 90, targetSets: 3, notes: "", sets: sets.map(([kind, weight, reps, sec], i) => ({ id: `${id}${i}`, kind: kind as "working", weight, reps, rir: null, durationSec: sec ?? null, done: true })) }],
  });
  const sessions = [mk("a", 1, [["warmup", 300, 1], ["working", 185, 5], ["working", 175, 8]]), mk("b", 2, [["drop", 205, 2], ["working", 100, 20]]), mk("c", 3, [["working", null, null, 90]])];
  const app = computeRecords(sessions).get("bench-press")!;
  const srv = personalRecords({ sessions } as AppDoc).records[0];
  expect(srv.heaviest_weight!.value).toBe(app.bestWeight!.value); // warm-up 300 excluded in both
  expect(srv.best_est_1rm!.value).toBe(Math.round(app.bestE1rm!.value * 10) / 10);
  expect(srv.most_reps!.value).toBe(app.mostReps!.value);
  expect(srv.longest_hold_s!.value).toBe(app.longestHold!.value);
  expect(srv.sessions).toBe(app.sessions);
});

test("exercise lookup: id, name, slug and suggestions", () => {
  expect(resolveExercise("bench press")).toEqual({ id: "bench-press", name: "Barbell bench press" });
  expect(resolveExercise("BARBELL BENCH PRESS")).toMatchObject({ id: "bench-press" });
  expect(resolveExercise("plank")).toMatchObject({ id: "plank" });
  expect(resolveExercise("zzz")).toEqual({ suggestions: [] });
  expect(resolveExercise("Goblet thing", [{ id: "c1", name: "Goblet thing" }])).toEqual({ id: "c1", name: "Goblet thing" });
});

test("buildSession produces an app-shaped session and never invents values", () => {
  const s = buildSession(
    { name: "Legs", started_at: "2026-12-06T23:30:00-08:00", timezone: "America/Los_Angeles", exercises: [{ exercise: "bench press", sets: [{ weight: 100, reps: 5 }, { reps: 8 }] }] },
    {},
    "mcp_abcdefgh12345678",
  );
  expect(s.weekday).toBe(6); // Sunday in Los Angeles, though Monday in UTC
  expect(s.endedAt).toBeUndefined();
  expect(s.exercises[0].sets[1]).toMatchObject({ weight: null, reps: 8, rir: null, kind: "working", done: true });
  expect(() => buildSession({ name: "x", started_at: "2026-12-06T10:00:00Z", ended_at: "2026-12-06T09:00:00Z", timezone: "UTC", exercises: [] }, {}, "mcp_abcdefgh12345678")).toThrow(/after started_at/);
});
