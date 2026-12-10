/**
 * Test-only fixture: writes a realistic history into localStorage before the app
 * boots. Runs in the browser via addInitScript, so it must be self-contained.
 * (Production analytics only ever use data the user logs.)
 */
export function seed({ theme = "dark", weeks = 6 }: { theme?: string; weeks?: number }) {
  if (localStorage.getItem("bo-ppl:seeded")) return;
  localStorage.setItem("bo-ppl:seeded", "1");
  localStorage.setItem("bo-ppl:theme", theme);
  const day = 86400000;
  const monday = new Date("2026-12-07T09:00:00").getTime();
  const plan: [string, string, [string, number, number][]][] = [
    ["Push A", "bench-press", [["bench-press", 135, 8], ["incline-db-press", 50, 10], ["cable-lateral-raise", 15, 14]]],
    ["Pull A", "lat-pulldown", [["lat-pulldown", 120, 10], ["ez-curl", 60, 10]]],
    ["Legs A", "back-squat", [["back-squat", 185, 7], ["leg-press", 270, 11], ["standing-calf-raise", 140, 13]]],
  ];
  const sessions = [];
  let id = 0;
  for (let w = weeks; w >= 1; w--) {
    for (let d = 0; d < 3; d++) {
      const start = monday - w * 7 * day + d * day;
      const [name, , exs] = plan[d];
      sessions.push({
        id: "s" + id++,
        weekday: d,
        dayName: name,
        startedAt: start,
        endedAt: start + (55 + d * 5) * 60000,
        reducedVolume: false,
        notes: "",
        exercises: exs.map(([ex, wt, reps]) => ({
          uid: "u" + id++,
          exerciseId: ex,
          repMin: 6,
          repMax: 12,
          restSec: 120,
          targetSets: 3,
          notes: "",
          sets: [0, 1, 2].map((i) => ({ id: "x" + id++, kind: "working", weight: wt + (weeks - w) * 5, reps: reps - (i === 2 ? 1 : 0), rir: 2, done: true, completedAt: start })),
        })),
      });
    }
  }
  const activities = [
    { id: "a1", kind: "cardio", at: monday - 2 * day, type: "running", minutes: 30, distance: 3.1, distanceUnit: "mi", intensity: "moderate", calories: 320, notes: "" },
    { id: "a2", kind: "sauna", at: monday - 2 * day, minutes: 15, notes: "" },
  ];
  // Program/settings omitted: migrate() fills defaults for missing fields.
  localStorage.setItem("bo-ppl:data", JSON.stringify({ schemaVersion: 1, createdAt: monday - 60 * day, sessions, activities, settings: { theme } }));
}
