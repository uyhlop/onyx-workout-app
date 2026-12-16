import { expect, test } from "@playwright/test";
import { averageRunPace, cardioPeriod, cardioTotals, fromImported, fromLocal, mergeCardio, monthlyTotals, runRecords, shiftPeriod, weeklyTotals } from "../../src/lib/cardio";
import type { CardioEntry } from "../../src/lib/types";
import { fmtDistance, fmtPace, fromMetres, paceSecPer, toMetres } from "../../src/lib/units";

// Synthetic fixtures only.
const MON = new Date("2026-12-07T09:00:00").getTime();
const DAY = 86400e3;
const local = (p: Partial<CardioEntry>): CardioEntry => ({
  id: Math.random().toString(36).slice(2),
  kind: "cardio",
  at: MON,
  type: "running",
  minutes: 30,
  distance: null,
  distanceUnit: "mi",
  intensity: "moderate",
  calories: null,
  notes: "",
  ...p,
});

test("unit conversions round-trip and format", () => {
  expect(toMetres(1, "mi")).toBeCloseTo(1609.344);
  expect(fromMetres(5000, "km")).toBe(5);
  expect(fmtDistance(10000, "km")).toBe("10 km");
  expect(fmtDistance(1609.344 * 3.1, "mi", 1)).toBe("3.1 mi");
  expect(fmtDistance(null, "mi")).toBe("—");
  // 5 km in 25:00 → 5:00/km, 8:03/mi
  expect(fmtPace(paceSecPer(5000, 1500, "km"), "km")).toBe("5:00/km");
  expect(fmtPace(paceSecPer(5000, 1500, "mi"), "mi")).toBe("8:03/mi");
  // Missing or implausible inputs never produce a pace.
  expect(paceSecPer(null, 1500, "km")).toBeNull();
  expect(paceSecPer(5000, null, "km")).toBeNull();
  expect(paceSecPer(5000, 30, "km")).toBeNull();
});

test("local entries normalise to metres and keep missing metrics null", () => {
  const r = fromLocal(local({ distance: 5, distanceUnit: "km", avgHr: 150 }));
  expect(r.distanceM).toBe(5000);
  expect(r.durationSec).toBe(1800);
  expect(r.avgHr).toBe(150);
  expect(r.maxHr).toBeNull();
  expect(r.elevationM).toBeNull();
  expect(fromLocal(local({ distance: null })).distanceM).toBeNull();
});

test("imported workouts: treadmill flag, strength excluded, other keeps its name", () => {
  const base = { id: "w", source: "apple_health", started_at: "2026-12-07T08:00:00Z", active_duration_s: 1800, distance_mi: 3, avg_hr: null, max_hr: null, elevation_gain_ft: null };
  expect(fromImported({ ...base, workout_type: "treadmill_running" })).toMatchObject({ kind: "run", indoor: true });
  expect(fromImported({ ...base, workout_type: "strength_training" })).toBeNull();
  expect(fromImported({ ...base, workout_type: "other", details: { activity_type: "Hiking" } })!.label).toBe("Hiking");
});

test("same session logged by hand and imported is counted once (imported wins)", () => {
  const imp = fromImported({ id: "w1", source: "strava", workout_type: "running", started_at: new Date(MON + 2 * 60e3).toISOString(), active_duration_s: 1500, distance_mi: 3.1, avg_hr: 155, max_hr: 175, elevation_gain_ft: 40 })!;
  const dup = fromLocal(local({ at: MON, distance: 3, minutes: 26 }));
  const other = fromLocal(local({ at: MON + DAY, distance: 4 }));
  const ride = fromLocal(local({ at: MON + 60e3, type: "cycling", distance: 10 }));
  const all = mergeCardio([dup, other, ride], [imp]);
  expect(all.map((r) => r.id).sort()).toEqual([imp.id, other.id, ride.id].sort());
});

test("weekly and monthly totals bucket by calendar week/month", () => {
  const recs = [
    fromLocal(local({ at: MON, distance: 3 })),
    fromLocal(local({ at: MON + 2 * DAY, distance: 4 })),
    fromLocal(local({ at: MON - 7 * DAY, distance: 5 })),
    fromLocal(local({ at: MON - 40 * DAY, distance: 6 })),
    fromLocal(local({ at: MON, type: "cycling", distance: 20 })),
  ];
  const now = MON + 3 * DAY;
  const w = weeklyTotals(recs, 4, now, (r) => r.kind === "run");
  expect(w).toHaveLength(4);
  expect(fromMetres(w[3].distanceM, "mi")).toBeCloseTo(7);
  expect(w[3].sessions).toBe(2);
  expect(fromMetres(w[2].distanceM, "mi")).toBeCloseTo(5);
  const m = monthlyTotals(recs, 3, now, (r) => r.kind === "run");
  expect(m.map((b) => Math.round(fromMetres(b.distanceM, "mi")))).toEqual([6, 5, 7]); // Oct 28, Nov 30, Dec 7+9
});

test("calendar navigation handles leap days, Monday weeks across years and local midnight", () => {
  const at = (date: string) => new Date(date + "T00:00:00").getTime();
  const first = at("2022-05-17");
  const feb = cardioPeriod("month", at("2024-02-29"), first, MON);
  expect(feb).toEqual({ start: at("2024-02-01"), end: at("2024-03-01") });
  expect(shiftPeriod(feb.start, "month", -2)).toBe(at("2023-12-01"));
  expect(cardioPeriod("week", at("2025-01-01"), first, MON)).toEqual({ start: at("2024-12-30"), end: at("2025-01-06") });
  expect(cardioPeriod("year", MON, first, MON)).toEqual({ start: at("2026-01-01"), end: at("2026-12-08") });
  expect(cardioPeriod("all", MON, first, MON).start).toBe(first);
  const records = [feb.start - 1, feb.start, feb.end - 1, feb.end].map((at) => fromLocal(local({ at, distance: 1 })));
  const days = cardioTotals(records, "day", feb.start, feb.end);
  expect(days).toHaveLength(29);
  expect(days.filter((b) => b.sessions).map((b) => [b.start, b.sessions])).toEqual([[feb.start, 1], [at("2024-02-29"), 1]]);
});

test("pace comparisons use total time over measured run distance in the selected unit", () => {
  const incomplete = [
    fromLocal(local({ distance: null })),
    fromLocal(local({ minutes: 0, distance: 2 })),
    fromLocal(local({ minutes: 2, distance: 100 })),
    fromLocal(local({ type: "cycling", distance: 10 })),
  ];
  expect(averageRunPace(incomplete, "mi")).toBeNull();
  const mixed = [...incomplete, fromLocal(local({ minutes: 20, distance: 2 })), fromLocal(local({ minutes: 64, distance: 8 }))];
  expect(fmtPace(averageRunPace(mixed, "mi"), "mi")).toBe("8:24/mi");
  expect(fmtPace(averageRunPace(mixed, "km"), "km")).toBe("5:13/km");
});

test("run records: longest run and best average pace per distance band", () => {
  const recs = [
    fromLocal(local({ distance: 5, distanceUnit: "km", minutes: 25 })), // 5:00/km
    fromLocal(local({ distance: 4.98, distanceUnit: "km", minutes: 24 })), // GPS short 5K counts (1% tolerance)
    fromLocal(local({ distance: 10.2, distanceUnit: "km", minutes: 55 })),
    fromLocal(local({ distance: 3, distanceUnit: "km", minutes: 12 })), // fast but too short for 5K
    fromLocal(local({ distance: null, minutes: 60 })),
  ];
  const r = runRecords(recs);
  expect(r.runs).toBe(5);
  expect(r.longest!.distanceM).toBeCloseTo(10200);
  const five = r.bestPace.find((b) => b.band.id === "5k")!;
  expect(five.run.distanceM).toBeCloseTo(4980);
  expect(r.bestPace.find((b) => b.band.id === "10k")!.run.distanceM).toBeCloseTo(10200);
  expect(r.bestPace.find((b) => b.band.id === "half")).toBeUndefined();
});
