import { expect, openApp, SUNDAY, tab, test } from "./fixtures";

test("customize the program: rename, sets/reps/rest, add, remove, swap days", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#program");
  await page.getByTestId("program-day-0").click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Name").fill("Chest Day");
  await sheet.getByRole("button", { name: /^1\s*Barbell bench press/ }).click();
  await sheet.getByRole("button", { name: "Increase working sets" }).click();
  await sheet.getByRole("button", { name: "Increase rep max" }).click();
  await sheet.getByRole("button", { name: "Increase rest" }).click();
  await expect(sheet.getByRole("button", { expanded: true })).toContainText("4 × 6–9 · rest 2:45");
  await sheet.getByRole("button", { name: /^7\s*Overhead cable triceps extension/ }).click();
  await sheet.getByRole("button", { name: "Remove Overhead cable triceps extension" }).click();
  await sheet.getByRole("button", { name: "Add exercise" }).click();
  await page.getByRole("button", { name: "Add Dumbbell fly" }).click();
  await expect(sheet.getByText("Dumbbell fly")).toBeVisible();
  // Move Monday's workout to Sunday
  await sheet.getByRole("button", { name: "Move to another weekday" }).click();
  await page.getByRole("dialog", { name: "Swap with which day?" }).getByRole("button", { name: /^Sunday/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("program-day-6")).toContainText("Chest Day");
  await expect(page.getByTestId("program-day-0")).toContainText("Recovery");

  // Today (a Sunday) now shows the customized workout
  await page.clock.setSystemTime(SUNDAY);
  await page.goto("/");
  await expect(page.getByTestId("today-workout-name")).toHaveText("Chest Day");
  await expect(page.getByText("4×6–9")).toBeVisible();
  await page.getByTestId("start-workout").click();
  await expect(page.getByTestId("exercise-card")).toHaveCount(7);
  await expect(page.getByTestId("exercise-card").last().locator("h3")).toHaveText("Dumbbell fly");

  // Restore defaults
  await page.getByRole("button", { name: "Discard workout" }).click();
  await page.getByRole("dialog", { name: "Discard workout?" }).getByRole("button", { name: "Discard" }).click();
  await tab(page, "Program");
  await page.getByRole("button", { name: "Restore default program" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Restore" }).click();
  await expect(page.getByTestId("program-day-0")).toContainText("Push A");
});

test("exercise library: info content and equipment filtering", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#program");
  await page.getByRole("button", { name: "Exercise library" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("romanian");
  await page.getByRole("button", { name: /^Romanian deadlift/ }).click();
  const info = page.getByRole("dialog", { name: "Romanian deadlift" });
  for (const h of ["How to", "Common mistakes", "Safety", "Alternatives"]) await expect(info.getByRole("heading", { name: h })).toBeVisible();
  await expect(info).toContainText("Hamstrings");
  await expect(info).toContainText("Recommended rest");
  await expect(info).toContainText("Barbell");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Home gym profile hides barbell/cable/machine-only exercises
  await tab(page, "Settings");
  await page.getByRole("radio", { name: "Home" }).click();
  await tab(page, "Program");
  await page.getByRole("button", { name: "Exercise library" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("press");
  await expect(page.getByRole("button", { name: /^Barbell bench press/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Dumbbell bench press/ })).toHaveCount(1);
  await page.getByRole("button", { name: "My gym" }).click();
  await expect(page.getByRole("button", { name: /^Barbell bench press/ })).toHaveCount(1);
});

test("recovery day checklist, cardio with calorie estimate, check-in advice", async ({ page, errors }) => {
  void errors;
  await openApp(page, SUNDAY, "#settings");
  await page.getByLabel(/Body weight/).fill("180");
  await page.getByLabel(/Body weight/).blur();
  await tab(page, "Today");
  await expect(page.getByTestId("today-workout-name")).toHaveText("Recovery");
  await page.getByRole("checkbox", { name: /Mobility flow/ }).click();
  await expect(page.getByRole("checkbox", { name: /Mobility flow/ })).toHaveAttribute("aria-checked", "true");

  await page.getByRole("button", { name: "Cardio", exact: true }).click();
  await page.getByRole("radio", { name: "StairMaster" }).click();
  await page.getByLabel("Minutes").fill("30");
  // 8.8 MET × 81.6 kg × 0.5 h ≈ 359 kcal
  await expect(page.getByText(/Estimated 359 kcal/)).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await page.getByRole("button", { name: "Check-in" }).click();
  await page.getByLabel("Sleep hours").fill("5");
  await page.getByRole("radiogroup", { name: "Muscle soreness" }).getByRole("radio", { name: "5" }).click();
  await page.getByRole("radiogroup", { name: "Perceived recovery" }).getByRole("radio", { name: "1" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("recovery-advice")).toContainText("Take it easier today");

  await tab(page, "History");
  await page.getByRole("radio", { name: /Activity/ }).click();
  await expect(page.getByTestId("cardio-row").filter({ hasText: "Stair climber" })).toBeVisible();
  await expect(page.getByText(/~359 kcal/)).toBeVisible();
  await expect(page.getByText("Recovery check-in")).toBeVisible();
});

test("progress analytics render from real logged data with range filters", async ({ page, errors }) => {
  void errors;
  const { seed } = await import("./seed");
  await page.addInitScript(seed, { weeks: 8 });
  await openApp(page, undefined, "#progress");
  for (const r of ["7D", "30D", "90D", "All"]) {
    await page.getByRole("radio", { name: r }).click();
    await expect(page.getByText("Workouts", { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("img", { name: /strength progression/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Weekly training volume/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Monthly workout frequency/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Training consistency/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Workout duration/ })).toBeVisible();
  await expect(page.getByText("Sets per muscle group", { exact: false }).first()).toBeVisible();
  // 8 weeks × 3 sessions = 24 workouts over all time
  await expect(page.locator("text=Workouts").locator("..").getByText("24")).toBeVisible();
  // Changing the exercise updates the chart
  await page.getByLabel("Exercise").selectOption({ label: "Barbell squat" });
  await expect(page.getByRole("img", { name: "Barbell squat strength progression. 8 points." })).toBeVisible();
});

test("empty analytics show an honest empty state", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#progress");
  await expect(page.getByText("No workouts logged yet")).toBeVisible();
  await expect(page.getByText(/Nothing is estimated or pre-filled/)).toBeVisible();
});

test("body figures highlight the muscles each lift works", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  // Today card: whole-day figure for Push A
  const day = page.getByTestId("muscle-map").first();
  await expect(day).toHaveAttribute("aria-label", /Muscles worked: .*Chest/);
  await page.getByTestId("start-workout").click();
  const card = page.getByTestId("exercise-card").first();
  await expect(card.getByTestId("muscle-map")).toHaveAttribute("aria-label", /Muscles worked: Chest\. Also works: Front delts, Triceps/);
  await card.locator("button").first().click();
  const map = page.getByRole("dialog", { name: "Barbell bench press" }).getByTestId("muscle-map");
  await expect(map.locator('[data-view=front] [data-muscle=chest][data-level="2"]')).toHaveCount(2);
  await expect(map.locator('[data-view=front] [data-muscle=front-delts][data-level="1"]')).toHaveCount(2);
  await expect(map.locator('[data-view=back] [data-muscle=triceps][data-level="1"]')).toHaveCount(2);
  await expect(map.locator('[data-view=back] [data-muscle=lats][data-level="2"]')).toHaveCount(0);
});
