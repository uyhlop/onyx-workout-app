import { expect, noHorizontalOverflow, openApp, tab, test } from "./fixtures";

/** Synthetic cardio history written before the app boots. */
function seedCardio() {
  if (localStorage.getItem("bo-ppl:seeded")) return;
  localStorage.setItem("bo-ppl:seeded", "1");
  const mon = new Date("2026-12-07T07:00:00").getTime();
  const day = 86400000;
  const run = (id: string, at: number, miles: number, minutes: number, extra = {}) => ({
    id,
    kind: "cardio",
    at,
    type: "running",
    minutes,
    distance: miles,
    distanceUnit: "mi",
    intensity: "moderate",
    calories: null,
    notes: "",
    ...extra,
  });
  const activities = [
    run("r1", mon - 14 * day, 3.2, 28, { avgHr: 150 }),
    run("r2", mon - 7 * day, 6.5, 58, { avgHr: 148 }),
    run("r3", mon - 3 * day, 3.11, 25, { avgHr: 152 }),
    run("r4", mon, 4, 34, { indoor: true }),
    { id: "c1", kind: "cardio", at: mon + 3600e3, type: "stairmaster", minutes: 20, distance: null, distanceUnit: "mi", intensity: "hard", calories: null, notes: "" },
  ];
  localStorage.setItem("bo-ppl:data", JSON.stringify({ schemaVersion: 1, activities, settings: { unit: "lb" } }));
}

test("cardio: Today summary, Progress → Cardio analytics, switch to km", async ({ page, errors }) => {
  void errors;
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(seedCardio);
  await openApp(page);
  // Monday: today's treadmill run + StairMaster
  await expect(page.getByTestId("cardio-week")).toHaveText(/Cardio: 2 sessions · 54 min · 4 mi run/);
  await page.getByTestId("cardio-week").click();
  await expect(page.getByTestId("cardio-progress")).toBeVisible();
  await expect(page.getByText("Longest run")).toBeVisible();
  await expect(page.getByText("6.5 mi", { exact: true }).first()).toBeVisible();
  // 5K band: r3 (3.11 mi in 25:00 → 8:02/mi) beats r2 (8:55/mi)
  await expect(page.getByTestId("best-pace")).toContainText("Runs of 5K+");
  await expect(page.getByTestId("best-pace")).toContainText("8:02/mi");
  await expect(page.getByTestId("best-pace")).toContainText("Runs of 10K+");
  await expect(page.getByTestId("cardio-recent")).toContainText("Treadmill run");
  await noHorizontalOverflow(page);

  await tab(page, "Settings");
  await page.getByRole("radio", { name: "km" }).click();
  await tab(page, "Progress");
  // The view choice is remembered for the session.
  await expect(page.getByTestId("cardio-progress")).toBeVisible();
  await expect(page.getByTestId("best-pace")).toContainText("/km");
  await expect(page.getByText("10.46 km", { exact: true }).first()).toBeVisible();
  // Weight unit untouched by the distance switch
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:data")!).settings);
  expect(s).toMatchObject({ unit: "lb", distanceUnit: "km" });
});

test("cardio: empty state without inventing data", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#progress");
  await page.getByRole("radio", { name: "Cardio" }).click();
  await expect(page.getByText("No cardio yet")).toBeVisible();
  await expect(page.getByTestId("best-pace")).toHaveCount(0);
});
