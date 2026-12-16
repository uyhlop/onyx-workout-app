import { expect, noHorizontalOverflow, openApp, tab, test, touchTargets } from "./fixtures";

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

test("cardio: previous weeks and months update the whole dashboard and return to today", async ({ page, errors }) => {
  void errors;
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(seedCardio);
  await openApp(page, undefined, "#progress");
  await page.getByRole("radio", { name: "Cardio" }).click();
  await page.getByRole("radio", { name: "Week", exact: true }).click();
  const stats = page.getByTestId("cardio-stats");
  const list = page.getByTestId("cardio-recent");
  await expect(page.getByRole("button", { name: "Next week" })).toBeDisabled();
  await expect(stats).toContainText("54 min");
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(stats).toContainText("9.61 mi");
  await expect(stats).toContainText("1 h 23 min");
  await expect(stats).toContainText("0:07 faster than prior week");
  await expect(list).not.toContainText("Treadmill");
  await expect(page.getByRole("img", { name: "Running mi per day. 7 bars." })).toBeVisible();
  await expect(page.getByRole("img", { name: "Running pace per mi. 2 points." })).toBeVisible();
  await noHorizontalOverflow(page);
  await touchTargets(page);
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByRole("button", { name: "Previous week" })).toBeDisabled();
  await expect(stats).toContainText("3.2 mi");
  await expect(page.getByTestId("best-pace")).not.toContainText("10K");
  await page.getByRole("radio", { name: "Month" }).click();
  await expect(stats).toContainText("9.7 mi");
  await expect(list).not.toContainText("Dec");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(list).toContainText("Treadmill");
  await expect(stats).toContainText("7.11 mi");
  await expect(page.getByRole("button", { name: "Next month" })).toBeDisabled();
});

test("cardio: Strava imports beyond a year and a full page, empty periods and all-time history", async ({ page, errors }) => {
  void errors;
  await page.setViewportSize({ width: 320, height: 740 });
  // Only synthetic data. Intercept account sync and Realtime as well as the history queries.
  await page.routeWebSocket(/supabase\.co/, () => {});
  await page.addInitScript(() => {
    localStorage.setItem("bo-ppl:auth", JSON.stringify({
      access_token: "synthetic", refresh_token: "synthetic", expires_at: 2_000_000_000,
      user: { id: "synthetic", email: "test@example.test" },
    }));
    sessionStorage.setItem("onyx:progress-view", "cardio");
  });
  const run = (id: number, started_at: string, distance_mi = 3, minutes = 30) => ({
    id: String(id), started_at, distance_mi, active_duration_s: minutes * 60, workout_type: "running",
    source: "strava", avg_hr: 150, max_hr: null, elevation_gain_ft: null,
  });
  const workouts = [
    ...Array.from({ length: 1000 }, (_, i) => run(i, new Date(Date.UTC(2026, 11, 6 - i, 12)).toISOString())),
    { ...run(1000, "2022-03-12T12:00:00Z", 4, 32), source: "chatgpt", source_name: "Strava export" },
    run(1001, "2022-03-05T12:00:00Z", 8, 80),
  ];
  const pages: { offset: number; cutoff: string | null }[] = [];
  await page.route(/supabase\.co/, async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === "/rest/v1/workouts") {
      const offset = Number(searchParams.get("offset"));
      pages.push({ offset, cutoff: searchParams.get("started_at") });
      const pageSize = Math.min(1000, Number(searchParams.get("limit")) || 1000);
      const rows = workouts.slice(offset, offset + pageSize);
      return route.fulfill({ json: rows, headers: { "Content-Range": `${offset}-${offset + rows.length - 1}/${workouts.length}` } });
    }
    if (pathname === "/rest/v1/health_metrics") {
      return route.fulfill({ json: [{ measured_at: "2022-03-10T12:00:00Z", value: 45 }, { measured_at: "2026-12-01T12:00:00Z", value: 50 }] });
    }
    return route.fulfill({ json: [] });
  });

  await openApp(page, undefined, "#progress");
  await expect(page.getByText("1,002 imported workouts")).toBeVisible();
  await page.getByRole("radio", { name: "Year" }).click();
  const year = page.getByRole("combobox", { name: "Choose year" });
  await year.selectOption({ label: "2022" });
  const stats = page.getByTestId("cardio-stats");
  await expect(stats).toContainText("12 mi");
  await expect(stats).toContainText("9:20/mi"); // 112 min / 12 mi, weighted by distance
  await expect(stats).toContainText("8 mi");
  await expect(page.getByTestId("cardio-recent")).toContainText("Strava export");
  await expect(page.getByTestId("cardio-recent")).not.toContainText("2026");
  await expect(page.getByTestId("best-pace")).toContainText("8:00/mi");
  await expect(page.getByText(/45 mL\/kg\/min/)).toBeVisible();
  const monthly = page.getByRole("table", { name: "Running mi per month" });
  await expect(monthly.getByRole("row", { name: "Mar 12", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Previous year" })).toBeDisabled();
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: "Next year" }).click();
  await expect(page.getByText("No cardio in this period")).toBeVisible();
  await expect(stats).toHaveCount(0);
  await page.getByRole("button", { name: "View all time" }).click();
  await expect(stats).toContainText("3,012 mi");
  const yearly = page.getByRole("table", { name: "Running mi per year" });
  await expect(yearly.getByRole("row", { name: "2022 12", exact: true })).toHaveCount(1);
  await expect(yearly.getByRole("row", { name: "2023 0", exact: true })).toHaveCount(1);
  await expect(page.getByTestId("cardio-recent").getByText("Strava", { exact: true })).toHaveCount(15);
  await page.getByRole("button", { name: "Show more sessions" }).click();
  await expect(page.getByTestId("cardio-recent").getByText("Strava", { exact: true })).toHaveCount(30);
  await noHorizontalOverflow(page);
  expect(pages).toEqual([{ offset: 0, cutoff: null }, { offset: 1000, cutoff: null }]);
  const cached = await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:cardio-cache")!).records);
  expect(cached.length).toBeLessThan(36);
});
