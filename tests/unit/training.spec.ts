import { expect, test } from "@playwright/test";
import { migrate } from "../../src/lib/storage";
import { computeRecords, exerciseHistory, normalizeGroups, recommend, sessionPRs, setSeconds, supersetLabels } from "../../src/lib/training";
import type { AppData, Session, SessionExercise, SetEntry } from "../../src/lib/types";

// Synthetic fixtures only: no real training data.
const set = (p: Partial<SetEntry>): SetEntry => ({ id: Math.random().toString(36).slice(2), kind: "working", weight: null, reps: null, rir: null, done: true, ...p });
const ex = (exerciseId: string, sets: SetEntry[], group?: string): SessionExercise => ({
  uid: Math.random().toString(36).slice(2),
  exerciseId,
  sets,
  repMin: 6,
  repMax: 10,
  restSec: 90,
  targetSets: sets.length,
  notes: "",
  ...(group ? { group } : {}),
});
const session = (id: string, at: number, exercises: SessionExercise[]): Session => ({ id, weekday: 0, dayName: "W", startedAt: at, endedAt: at + 3600e3, reducedVolume: false, exercises, notes: "" });

test("normalizeGroups keeps contiguous groups of two or more only", () => {
  const list = [ex("a", [], "g1"), ex("b", [], "g1"), ex("c", [], "g2"), ex("d", []), ex("e", [], "g2"), ex("f", [], "g3")];
  normalizeGroups(list);
  expect(list.map((e) => e.group ?? "-")).toEqual(["g1", "g1", "-", "-", "-", "-"]);
  const split = [ex("a", [], "g"), ex("b", [], "g"), ex("c", []), ex("d", [], "g"), ex("e", [], "g")];
  normalizeGroups(split);
  // Second run of the same id is dropped so a superset is always one block.
  expect(split.map((e) => e.group ?? "-")).toEqual(["g", "g", "-", "-", "-"]);
});

test("supersetLabels letters groups by first appearance", () => {
  const s = session("s", 0, [ex("a", [], "x"), ex("b", [], "x"), ex("c", []), ex("d", [], "y"), ex("e", [], "y")]);
  const m = supersetLabels(s);
  expect(m.get("x")).toBe("A");
  expect(m.get("y")).toBe("B");
});

test("timed sets: seconds read from durationSec, legacy plank reps as seconds", () => {
  expect(setSeconds(set({ durationSec: 45 }), "time")).toBe(45);
  expect(setSeconds(set({ reps: 60 }), "time")).toBe(60);
  expect(setSeconds(set({ reps: 60 }), "reps")).toBeNull();
});

test("records and PRs for holds and distances; first exposure is a baseline", () => {
  const day = 86400e3;
  const a = session("a", 0, [ex("plank", [set({ durationSec: 40 })]), ex("farmer", [set({ weight: 50, distanceM: 30 })])]);
  const b = session("b", day, [ex("plank", [set({ durationSec: 55 })]), ex("farmer", [set({ weight: 50, distanceM: 40 })])]);
  const rec = computeRecords([a, b]);
  expect(rec.get("plank")!.longestHold!.value).toBe(55);
  expect(rec.get("farmer")!.longestDistance!.value).toBe(40);
  expect(sessionPRs(a, [a])).toEqual([]);
  const prs = sessionPRs(b, [a, b]);
  expect(prs.find((p) => p.exerciseId === "plank")).toMatchObject({ type: "time", value: 55, previous: 40 });
  // farmer: weight unchanged, distance improved
  expect(prs.find((p) => p.exerciseId === "farmer")).toMatchObject({ type: "distance", value: 40, previous: 30 });
});

test("progression suggestion is reps-only and never invents history", () => {
  const data = migrate({ schemaVersion: 1 }) as AppData;
  // No history: a "first time" hint with no numbers.
  const first = recommend(data, "bench-press", 10, 3);
  expect(first).toMatchObject({ kind: "first", from: null, to: null });
  // Timed exercise: no weight suggestion at all.
  expect(recommend(data, "plank", 10, 3)).toBeNull();
  data.sessions = [session("s", 0, [ex("bench-press", [set({ weight: 100, reps: 10, rir: 2 }), set({ weight: 100, reps: 10, rir: 1 }), set({ weight: 100, reps: 10, rir: 1 })])])];
  const up = recommend(data, "bench-press", 10, 3)!;
  expect(up.kind).toBe("increase");
  expect(up.to).toBe(100 + data.settings.incUpper);
  data.sessions[0].exercises[0].sets[2].rir = 0;
  expect(recommend(data, "bench-press", 10, 3)!.kind).toBe("hold");
});

test("exerciseHistory lists newest first and skips sessions without logged sets", () => {
  const s1 = session("1", 1000, [ex("squat", [set({ weight: 100, reps: 5 })])]);
  const s2 = session("2", 2000, [ex("squat", [set({ weight: 105, reps: 5, done: false })])]);
  const s3 = session("3", 3000, [ex("squat", [set({ weight: 110, reps: 5 })])]);
  expect(exerciseHistory([s1, s2, s3], "squat").map((h) => h.session.id)).toEqual(["3", "1"]);
});

test("migration: distance unit follows the weight unit for older documents; explicit choice kept", () => {
  expect(migrate({ schemaVersion: 1, settings: { unit: "kg" } }).settings.distanceUnit).toBe("km");
  expect(migrate({ schemaVersion: 1, settings: { unit: "lb" } }).settings.distanceUnit).toBe("mi");
  expect(migrate({ schemaVersion: 1, settings: { unit: "kg", distanceUnit: "mi" } }).settings.distanceUnit).toBe("mi");
  expect(migrate({ schemaVersion: 1 }).settings.effort).toBe("rir");
});
