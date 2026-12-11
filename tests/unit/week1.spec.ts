import { expect, test } from "@playwright/test";
import { platesPerSide } from "../../src/lib/plates";
import { convertUnits, defaultData, defaultIncrements, migrate } from "../../src/lib/storage";
import { sessionVolume, volumeCtx, weekSummary } from "../../src/lib/training";
import type { AppData, Session } from "../../src/lib/types";

const set = (weight: number | null, reps: number, kind: "working" | "warmup" = "working") => ({ id: Math.random().toString(36), kind, weight, reps, rir: null, done: true });
const session = (startedAt: number, exercises: Session["exercises"]): Session => ({ id: Math.random().toString(36), weekday: 0, dayName: "Test", startedAt, endedAt: startedAt + 3600e3, reducedVolume: false, exercises, notes: "" });
const ex = (exerciseId: string, sets: ReturnType<typeof set>[]) => ({ uid: exerciseId, exerciseId, sets, repMin: 6, repMax: 10, restSec: 90, targetSets: sets.length, notes: "" });

test("plates per side: exact loads, just the bar, and loads the plates can't make", () => {
  expect(platesPerSide(225, 45, "lb")).toEqual({ perSide: [45, 45], achieved: 225, remainder: 0 });
  expect(platesPerSide(185, 45, "lb").perSide).toEqual([45, 25]);
  expect(platesPerSide(100, 20, "kg").perSide).toEqual([25, 15]);
  expect(platesPerSide(62.5, 20, "kg").perSide).toEqual([20, 1.25]);
  expect(platesPerSide(45, 45, "lb")).toEqual({ perSide: [], achieved: 45, remainder: 0 });
  // 137 lb: 46 per side → one 45 (1 lb left over each side) → 135, 2 short.
  expect(platesPerSide(137, 45, "lb")).toEqual({ perSide: [45], achieved: 135, remainder: 2 });
});

test("switching to kg converts profile weights from setup and resets increments and bar", () => {
  const d: AppData = defaultData();
  d.settings.barWeight = 35;
  d.profile.baselines = { "bench-press": { weight: 185, reps: 5 } };
  d.profile.targetWeight = 180;
  const kg = convertUnits(d, 0.45359237, "kg");
  expect(kg.settings.unit).toBe("kg");
  expect(kg.profile.baselines["bench-press"]).toEqual({ weight: 84, reps: 5 }); // 83.9 → nearest 0.5
  expect(kg.profile.targetWeight).toBe(81.6);
  expect([kg.settings.incUpper, kg.settings.incLower]).toEqual([2.5, 5]);
  expect(kg.settings.barWeight).toBeNull();
  const back = convertUnits(kg, 1 / 0.45359237, "lb");
  expect([back.settings.incUpper, back.settings.incLower]).toEqual([5, 10]);
  expect(defaultIncrements("kg")).toEqual({ incUpper: 2.5, incLower: 5 });
});

test("weekly goal counts training days, not sessions", () => {
  const monday = new Date(2026, 11, 7, 7).getTime(); // a Monday
  const d = defaultData();
  d.sessions = [session(monday, []), session(monday + 10 * 3600e3, []), session(monday + 86400e3, [])];
  const w = weekSummary(d, monday + 2 * 86400e3);
  expect(w.completed).toBe(2);
  expect(w.pct).toBe(Math.round((2 / 6) * 100));
});

test("bodyweight exercises count body weight in volume when it's known; others unchanged", () => {
  const d = defaultData();
  const s = session(Date.now(), [ex("pull-up", [set(null, 10), set(25, 8)]), ex("bench-press", [set(135, 10), set(95, 5, "warmup")])]);
  // Unknown body weight: only added load, as before.
  expect(sessionVolume(s, volumeCtx(d))).toBe(25 * 8 + 135 * 10);
  expect(sessionVolume(s)).toBe(25 * 8 + 135 * 10);
  d.settings.bodyweight = 180;
  expect(sessionVolume(s, volumeCtx(d))).toBe(180 * 10 + 205 * 8 + 135 * 10);
});

test("older saved settings gain the new screen and bar options", () => {
  const old = defaultData() as unknown as { settings: Record<string, unknown> };
  delete old.settings.keepAwake;
  delete old.settings.barWeight;
  const m = migrate(old);
  expect(m.settings.keepAwake).toBe(true);
  expect(m.settings.barWeight).toBeNull();
});
