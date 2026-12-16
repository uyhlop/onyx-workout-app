import { expect, test } from "@playwright/test";
import { activityInsights, fromImported, speedPerHour, type CardioRecord } from "../../src/lib/cardio";
import { M_PER_MI } from "../../src/lib/units";

// Synthetic fixtures only.
const DAY = 86400e3;
const T0 = Date.UTC(2026, 5, 1, 12);
const run = (id: string, daysAgo: number, miles: number, minutes: number, avgHr: number | null = null): CardioRecord =>
  fromImported({ id, source: "strava", workout_type: "running", started_at: new Date(T0 - daysAgo * DAY).toISOString(), distance_mi: miles, active_duration_s: minutes * 60, avg_hr: avgHr, max_hr: null, elevation_gain_ft: null })!;

test("fromImported keeps the extra recorded fields and leaves missing ones null", () => {
  const r = fromImported({
    id: "w1", source: "chatgpt", source_name: "Strava export", workout_type: "running",
    started_at: "2026-06-01T12:00:00Z", ended_at: "2026-06-01T12:40:00Z", active_duration_s: 2100, distance_mi: 4,
    avg_hr: null, max_hr: null, elevation_gain_ft: null, energy_kcal: 410, cadence: 168, cadence_unit: "spm", notes: "Easy", pace_derived: true, details: { name: "Morning Run" },
  })!;
  expect(r).toMatchObject({ title: "Morning Run", calories: 410, cadence: 168, cadenceUnit: "spm", notes: "Easy", paceDerived: true });
  expect(r.endedAt).toBe(Date.parse("2026-06-01T12:40:00Z"));
  const bare = fromImported({ id: "w2", source: "strava", workout_type: "running", started_at: "2026-06-01T12:00:00Z", active_duration_s: null, distance_mi: null, avg_hr: null, max_hr: null, elevation_gain_ft: null })!;
  expect(bare.calories ?? null).toBeNull();
  expect(bare.cadence ?? null).toBeNull();
  expect(bare.title ?? null).toBeNull();
});

test("speedPerHour", () => {
  expect(speedPerHour(10 * M_PER_MI, 3600, "mi")).toBeCloseTo(10);
  expect(speedPerHour(20000, 3600, "km")).toBeCloseTo(20);
  expect(speedPerHour(null, 3600, "mi")).toBeNull();
  expect(speedPerHour(1000, 0, "mi")).toBeNull();
});

test("activityInsights ranks, compares pace and heart rate", () => {
  const history = [run("a", 10, 3, 30, 150), run("b", 20, 3.1, 31, 150), run("c", 30, 2.9, 29, 150), run("d", 40, 3, 30, 150), run("e", 400, 5, 50)];
  const today = run("t", 0, 3, 27, 160); // 9:00/mi against a 10:00/mi habit
  const all = [...history, today];
  const titles = activityInsights(today, all, "mi").map((i) => i.title);
  expect(titles).toContain("Run 5 of 2026");
  expect(titles).toContain("1:00/mi faster than usual");
  expect(titles).toContain("Fastest pace at this distance");
  expect(titles).toContain("Average heart rate 10 bpm higher than usual");
  const longest = activityInsights(history[4], all, "mi");
  expect(longest.find((i) => i.title === "Longest run ever")?.best).toBe(true);
});

test("activityInsights says nothing it cannot back up", () => {
  const only = run("x", 0, 3, 30);
  const titles = activityInsights(only, [only], "mi").map((i) => i.title);
  expect(titles[0]).toBe("Run 1 of 2026");
  expect(titles.join(" | ")).not.toMatch(/usual|Longest|fastest/i);
});
