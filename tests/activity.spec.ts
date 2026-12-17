import type { Page } from "@playwright/test";
import { expect, noHorizontalOverflow, openApp, tab, test } from "./fixtures";

// Synthetic data only: a signed-in session whose imported workouts come from an intercepted API.
async function signedInWithImports(page: Page) {
  // "stall" leaves the workout requests unanswered, like a dead connection.
  const net = { stall: false };
  await page.routeWebSocket(/supabase\.co/, () => {});
  await page.addInitScript(() => {
    localStorage.setItem("bo-ppl:auth", JSON.stringify({
      access_token: "synthetic", refresh_token: "synthetic", expires_at: 2_000_000_000,
      user: { id: "synthetic", email: "test@example.test" },
    }));
    if (localStorage.getItem("bo-ppl:seeded")) return;
    localStorage.setItem("bo-ppl:seeded", "1");
    const data = JSON.parse(localStorage.getItem("bo-ppl:data") ?? "{}");
    data.activities = [{
      id: "local-run", kind: "cardio", at: new Date("2026-11-20T07:00:00Z").getTime(), type: "running",
      minutes: 25, distance: 2.5, distanceUnit: "mi", intensity: "moderate", notes: "",
    }];
    localStorage.setItem("bo-ppl:data", JSON.stringify(data));
  });
  const base = { source: "chatgpt", source_name: "Strava export", max_hr: null, elevation_gain_ft: null };
  const workouts = [
    { ...base, id: "r1", workout_type: "running", started_at: "2026-12-05T12:00:00Z", ended_at: "2026-12-05T12:50:00Z", distance_mi: 5, active_duration_s: 2700, avg_hr: 152, max_hr: 171, elevation_gain_ft: 120, details: { name: "Saturday long run" } },
    { ...base, id: "r2", workout_type: "running", started_at: "2026-12-02T12:00:00Z", distance_mi: 3, active_duration_s: 1500, avg_hr: null },
    { ...base, id: "c1", workout_type: "cycling", started_at: "2026-12-01T12:00:00Z", distance_mi: 12, active_duration_s: 3600, avg_hr: 130 },
    { ...base, id: "w1", workout_type: "walking", started_at: "2026-10-10T12:00:00Z", distance_mi: 2, active_duration_s: 2400, avg_hr: null },
  ];
  await page.route(/supabase\.co/, (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (net.stall && pathname !== "/auth/v1/logout") return;
    if (pathname === "/rest/v1/workouts") {
      const offset = Number(searchParams.get("offset")) || 0;
      const rows = workouts.slice(offset);
      return route.fulfill({ json: rows, headers: { "Content-Range": rows.length ? `${offset}-${offset + rows.length - 1}/${workouts.length}` : `*/${workouts.length}` } });
    }
    return route.fulfill({ json: [] });
  });
  return net;
}

test("history lists imported and logged workouts by month, filters them and opens details", async ({ page, errors }) => {
  void errors;
  await page.setViewportSize({ width: 360, height: 780 });
  await signedInWithImports(page);
  await openApp(page, undefined, "#history");
  await page.getByRole("radio", { name: /Activity \(5\)/ }).click();

  const months = page.getByTestId("activity-month");
  await expect(months).toHaveCount(3);
  const dec = months.first();
  await expect(dec.getByTestId("month-totals")).toContainText("3 workouts");
  await expect(dec.getByTestId("month-totals")).toContainText("20 mi");
  await expect(dec.getByTestId("cardio-row").first()).toContainText("Saturday long run");
  await expect(dec.getByTestId("cardio-row").first()).toContainText("Strava export");

  await page.getByRole("button", { name: /^Rides/ }).click();
  await expect(page.getByTestId("cardio-row")).toHaveCount(1);
  await expect(page.getByTestId("cardio-row")).toContainText("12 mi");
  await page.getByRole("button", { name: /^Runs/ }).click();
  await expect(page.getByTestId("cardio-row")).toHaveCount(3);
  await noHorizontalOverflow(page);

  // Imported workout detail: recorded numbers only, no editing.
  await page.getByTestId("cardio-row").filter({ hasText: "Saturday long run" }).click();
  const detail = page.getByTestId("cardio-detail");
  const stats = detail.getByTestId("cardio-detail-stats");
  await expect(stats).toContainText("5 mi");
  await expect(stats).toContainText("Moving time");
  await expect(stats).toContainText("45:00");
  await expect(stats).toContainText("Elapsed time");
  await expect(stats).toContainText("9:00/mi");
  await expect(stats).toContainText("152");
  await expect(stats).toContainText("171");
  await expect(stats).not.toContainText("Calories");
  await expect(stats).not.toContainText("Cadence");
  await expect(detail.getByTestId("cardio-insights")).toContainText("Longest run ever");
  await expect(detail.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(detail).toContainText("Imported from Strava export");
  await noHorizontalOverflow(page);
  await page.keyboard.press("Escape");

  // Logged workout: delete from its detail sheet.
  await page.getByTestId("cardio-row").filter({ hasText: "Nov" }).click();
  await detail.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).last().click();
  await expect(page.getByTestId("cardio-row")).toHaveCount(2);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:data")!).activities);
  expect(stored).toHaveLength(0);

  // Progress opens the same detail view.
  await tab(page, "Progress");
  const cardio = page.getByRole("radio", { name: "Cardio" });
  if (await cardio.count()) await cardio.click();
  await page.getByRole("radio", { name: "All" }).click();
  await page.getByTestId("cardio-recent").getByTestId("cardio-row").first().click();
  await expect(page.getByRole("dialog")).toContainText("Saturday long run");
  await expect(page.getByTestId("cardio-detail")).toContainText("Moving time");
});

test("imported workouts reopen instantly from the saved copy, which sign-out clears", async ({ page, errors }) => {
  void errors;
  const net = await signedInWithImports(page);
  await openApp(page, undefined, "#history");
  await page.getByRole("radio", { name: /Activity \(5\)/ }).click();
  await expect(page.getByTestId("cardio-row").filter({ hasText: "Saturday long run" })).toBeVisible();

  // The account never answers this time: the saved copy is shown anyway.
  net.stall = true;
  await page.reload();
  await page.getByRole("radio", { name: /Activity \(5\)/ }).click();
  await expect(page.getByTestId("cardio-row").filter({ hasText: "Saturday long run" })).toBeVisible();
  await expect(page.getByText("Loading imported workouts…")).toHaveCount(0);

  // Signing out drops it.
  const saved = () => page.evaluate(() => new Promise<number>((resolve) => {
    const req = indexedDB.open("onyx");
    req.onsuccess = () => {
      const c = req.result.transaction("kv", "readonly").objectStore("kv").count();
      c.onsuccess = () => resolve(c.result);
    };
  }));
  expect(await saved()).toBe(1);
  net.stall = false;
  await tab(page, "Settings");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign out, keep data on this device" }).click();
  await expect.poll(saved).toBe(0);
});

test("workout history shows recent sessions first and the rest on request", async ({ page, errors }) => {
  void errors;
  await page.addInitScript(() => {
    if (localStorage.getItem("bo-ppl:seeded")) return;
    localStorage.setItem("bo-ppl:seeded", "1");
    const day = 86400e3;
    const sessions = Array.from({ length: 75 }, (_, i) => ({
      id: `s${i}`, weekday: 0, dayName: `Session ${i}`, startedAt: Date.UTC(2026, 11, 6, 12) - i * day, endedAt: Date.UTC(2026, 11, 6, 13) - i * day,
      reducedVolume: false, notes: "", exercises: [],
    }));
    localStorage.setItem("bo-ppl:data", JSON.stringify({ schemaVersion: 1, profile: { completedAt: 1 }, sessions }));
  });
  await openApp(page, undefined, "#history");
  const items = page.getByTestId("history-item");
  await expect(page.getByRole("radio", { name: "Workouts (75)" })).toBeVisible();
  await expect(items).toHaveCount(30);
  await expect(items.first()).toContainText("Session 0");
  await page.getByRole("button", { name: "Show more (45 older)" }).click();
  await expect(items).toHaveCount(75);
  await expect(page.getByRole("button", { name: /Show more/ })).toHaveCount(0);
});
