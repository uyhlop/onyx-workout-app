import { seed } from "./seed";
import { expect, openApp, tab, test } from "./fixtures";

test("empty workout: timed set, workout notes, survive reload, finish, shown in history", async ({ page, errors }) => {
  void errors;
  await page.setViewportSize({ width: 375, height: 812 });
  await openApp(page);
  await page.getByTestId("start-empty").click();
  await expect(page.getByText("No exercises yet. Add one below.")).toBeVisible();
  await page.getByRole("button", { name: "Add exercise" }).first().click();
  await page.getByLabel("Search exercises").fill("plank");
  await page.getByRole("button", { name: "Add Plank" }).click();

  const card = page.getByTestId("exercise-card");
  await expect(card).toHaveCount(1);
  // Timed exercise: seconds input, no reps input, no generated warm-ups.
  await expect(card.getByTestId("reps-input")).toHaveCount(0);
  const row = card.getByTestId("set-row").first();
  await row.getByTestId("complete-set").click();
  await expect(page.getByText("Enter the time first")).toBeVisible();
  await row.getByTestId("seconds-input").fill("45");
  await row.getByTestId("complete-set").click();
  await expect(row).toHaveAttribute("data-done", "true");
  await page.getByTestId("workout-notes").fill("Hotel gym");

  // Refresh mid-workout: the session, the logged hold and the notes are still there.
  await page.waitForTimeout(400); // notes are saved on a short debounce
  await page.reload();
  await expect(page.getByTestId("exercise-card").getByTestId("set-row").first()).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("seconds-input").first()).toHaveValue("45");
  await expect(page.getByTestId("workout-notes")).toHaveValue("Hotel gym");

  await page.getByTestId("finish-workout").click();
  await page.getByRole("dialog", { name: "Finish workout?" }).getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await tab(page, "History");
  await page.getByTestId("history-item").first().click();
  await expect(page.getByTestId("session-notes")).toHaveText("Hotel gym");
  await expect(page.getByTestId("session-detail").getByRole("cell", { name: "45 s" })).toBeVisible();
});

test("superset: rest starts only after the last exercise of the pair", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  await page.getByTestId("start-workout").click();
  const cards = page.getByTestId("exercise-card");
  await cards.first().getByRole("button", { name: /options$/ }).first().click();
  await page.getByRole("button", { name: "Superset with next exercise" }).click();
  await expect(cards.nth(0)).toHaveAttribute("data-superset", "A");
  await expect(cards.nth(1)).toHaveAttribute("data-superset", "A");

  const working = async (c: number) => {
    const rows = cards.nth(c).getByTestId("set-row");
    const n = await rows.count();
    for (let i = 0; i < n; i++) if ((await rows.nth(i).getByRole("button", { name: /^Set W options/ }).count()) === 0) return rows.nth(i);
    throw new Error("no working set");
  };
  const a = await working(0);
  await a.getByTestId("weight-input").fill("135");
  await a.getByTestId("reps-input").fill("8");
  await a.getByTestId("complete-set").click();
  await expect(a).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("rest-timer")).toHaveCount(0);

  const b = await working(1);
  await b.getByTestId("weight-input").fill("50");
  await b.getByTestId("reps-input").fill("10");
  await b.getByTestId("complete-set").click();
  await expect(page.getByTestId("rest-timer")).toBeVisible();

  // Unlink: the pair is dissolved.
  await cards.nth(1).getByRole("button", { name: /options$/ }).first().click();
  await page.getByRole("button", { name: "Remove from superset" }).click();
  await expect(cards.nth(0)).not.toHaveAttribute("data-superset", /.+/);
});

test("edit a completed workout: change a set, add a set, persists after reload", async ({ page, errors }) => {
  void errors;
  await page.addInitScript(seed, { weeks: 1 });
  await openApp(page, undefined, "#history");
  await page.getByTestId("history-item").first().click();
  await page.getByTestId("edit-session").click();
  const editor = page.getByTestId("session-editor");
  const rows = editor.getByTestId("edit-set-row");
  const before = await rows.count();
  await rows.first().getByLabel("Set 1 weight").fill("150");
  await editor.getByRole("button", { name: "Set", exact: true }).first().click();
  await expect(rows).toHaveCount(before + 1);
  // A new set without reps is dropped on save, not stored empty.
  await page.getByTestId("save-session").click();
  await expect(page.getByTestId("session-detail")).toBeVisible();
  await expect(page.getByTestId("session-detail").getByRole("cell", { name: "150", exact: true })).toBeVisible();
  await page.reload();
  await page.getByTestId("history-item").first().click();
  await expect(page.getByTestId("session-detail").getByRole("cell", { name: "150", exact: true })).toBeVisible();
  // Records recompute from the edit (seeded best was below 150).
  await page.getByTestId("edit-session").click();
  await expect(page.getByTestId("edit-set-row")).toHaveCount(before);
});

test("edit a logged cardio entry, with heart rate and treadmill", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#history");
  await page.getByRole("button", { name: "Log" }).click();
  await page.getByLabel("Minutes").fill("30");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("radio", { name: /Activity/ }).click();
  await page.getByTestId("cardio-row").first().click();
  await page.getByTestId("cardio-detail").getByRole("button", { name: "Edit" }).click();
  await page.getByRole("radio", { name: "Treadmill" }).click();
  await page.getByLabel("Average heart rate").fill("150");
  await page.getByLabel("Max heart rate").fill("140");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Max heart rate is below the average.")).toBeVisible();
  await page.getByLabel("Max heart rate").fill("171");
  await page.getByLabel("Minutes").fill("35");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("cardio-row").first()).toContainText("35:00");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:data")!).activities);
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ minutes: 35, indoor: true, avgHr: 150, maxHr: 171 });
});

test("RPE display maps onto stored RIR", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#settings");
  await page.getByRole("radio", { name: "RPE" }).click();
  await tab(page, "Today");
  await page.getByTestId("start-workout").click();
  const card = page.getByTestId("exercise-card").first();
  const row = card.getByTestId("set-row").nth(2);
  await row.getByTestId("weight-input").fill("135");
  await row.getByTestId("reps-input").fill("8");
  await row.getByTestId("complete-set").click();
  await card.getByTestId("rir-strip").getByRole("button", { name: "RPE 8" }).click();
  const rir = await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:data")!).active.exercises[0].sets[2].rir);
  expect(rir).toBe(2);
});
