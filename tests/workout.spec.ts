import { expect, MONDAY, openApp, tab, test } from "./fixtures";

test("complete workout end-to-end: log every set, finish, history, reopen, progression", async ({ page, errors }) => {
  void errors;
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, MONDAY);
  await expect(page.getByTestId("today-workout-name")).toHaveText("Push A");
  await page.getByTestId("start-workout").click();

  const cards = page.getByTestId("exercise-card");
  await expect(cards).toHaveCount(7);

  // Numeric keyboards
  const w0 = page.getByTestId("weight-input").first();
  await expect(w0).toHaveAttribute("inputmode", "decimal");
  await expect(page.getByTestId("reps-input").first()).toHaveAttribute("inputmode", "numeric");
  // Non-numeric characters are rejected
  await w0.fill("abc");
  await expect(w0).toHaveValue("");

  // Log every set of every exercise
  const total = await page.getByTestId("set-row").count();
  expect(total).toBe(23); // 20 working + 3 warm-ups
  for (let c = 0; c < 7; c++) {
    const card = cards.nth(c);
    const name = (await card.locator("h3").innerText()).trim();
    const isBench = name.startsWith("Barbell bench");
    const rows = card.getByTestId("set-row");
    const n = await rows.count();
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      await row.getByTestId("weight-input").fill(isBench ? (i < 2 ? "95" : "135") : "50");
      await row.getByTestId("reps-input").fill(isBench ? "8" : "12");
      await row.getByTestId("complete-set").click();
      await expect(row).toHaveAttribute("data-done", "true");
    }
    if (c === 0) {
      // Timer auto-started after a working set
      await expect(page.getByTestId("rest-timer")).toBeVisible();
      await expect(page.getByTestId("rest-remaining")).toHaveText(/2:(2\d|30)/);
      // RIR one-tap logging for the last completed set
      await card.getByTestId("rir-strip").getByRole("button", { name: "2 reps in reserve" }).click();
      await expect(card.getByRole("button", { name: /Set 3 options, 2 reps in reserve/ })).toBeVisible();
      // Undo an accidental completion via the toast, then via the check button
      const last = rows.nth(n - 1);
      await last.getByTestId("complete-set").click();
      await expect(last).toHaveAttribute("data-done", "false");
      await last.getByTestId("complete-set").click();
      await expect(last).toHaveAttribute("data-done", "true");
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(last).toHaveAttribute("data-done", "false");
      await last.getByTestId("complete-set").click();
      await expect(last).toHaveAttribute("data-done", "true");
    }
  }
  await expect(page.getByText(/20\/20 sets/)).toBeVisible();

  // Add a drop set, log it, add a set and delete it via the set menu
  const lat = cards.nth(4);
  await lat.getByRole("button", { name: "Drop set" }).click();
  const drop = lat.getByTestId("set-row").last();
  await expect(drop.getByRole("button", { name: /Set D options/ })).toBeVisible();
  await expect(drop.getByTestId("weight-input")).toHaveValue("40"); // 20% lighter
  await drop.getByTestId("reps-input").fill("10");
  await drop.getByTestId("complete-set").click();
  await lat.getByRole("button", { name: "Set", exact: true }).click();
  const extra = lat.getByTestId("set-row").last();
  await extra.getByRole("button", { name: /Set 4 options/ }).click();
  await page.getByRole("button", { name: "Delete set" }).click();
  await expect(lat.getByTestId("set-row")).toHaveCount(4);

  // Exercise notes persist across sessions
  await cards.nth(1).getByRole("button", { name: "Incline dumbbell press options" }).click();
  await page.getByPlaceholder("e.g. Seat 4, pin 3, grip just outside rings").fill("Bench at 30 degrees");
  await page.getByRole("button", { name: "Close" }).click();

  // Finish
  await page.getByTestId("finish-workout").click();
  await page.getByRole("dialog", { name: "Finish workout?" }).getByRole("button", { name: "Finish" }).click();
  const summary = page.getByTestId("summary");
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("Push A");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("start-workout")).toHaveText(/Start another workout/);

  // History
  await tab(page, "History");
  await expect(page.getByTestId("history-item")).toHaveCount(1);
  await page.getByTestId("history-item").click();
  await expect(page.getByTestId("session-detail")).toContainText("Barbell bench press");
  await page.getByRole("button", { name: "Close" }).click();

  // Reopen the app: everything persists
  await page.reload();
  await tab(page, "History");
  await expect(page.getByTestId("history-item")).toHaveCount(1);

  // Next session: weights pre-filled, previous shown, double-progression suggestion
  await page.clock.setSystemTime(new Date(MONDAY.getTime() + 7 * 86400000));
  await page.goto("/");
  await expect(page.getByTestId("today-workout-name")).toHaveText("Push A");
  await page.getByTestId("start-workout").click();
  const bench = page.getByTestId("exercise-card").first();
  const firstWorking = bench.getByTestId("set-row").nth(2);
  await expect(firstWorking.getByTestId("weight-input")).toHaveValue("135");
  await expect(firstWorking.getByRole("button", { name: /Previous 135 × 8/ })).toBeVisible();
  await expect(bench.getByTestId("recommendation")).toContainText("Every set hit 8 reps");
  // Never applied automatically: still 135 until the user confirms
  await bench.getByRole("button", { name: "Use 140" }).click();
  await expect(firstWorking.getByTestId("weight-input")).toHaveValue("140");
  await expect(page.getByText("Bench at 30 degrees")).toBeVisible();
});

test("substitute an exercise mid-workout", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  await page.getByTestId("start-workout").click();
  const fly = page.getByTestId("exercise-card").nth(2);
  await fly.getByRole("button", { name: "Cable chest fly options" }).click();
  await page.getByRole("button", { name: "Substitute exercise" }).click();
  await page.getByRole("button", { name: "Swap Pec deck fly" }).click();
  await expect(page.getByTestId("exercise-card").nth(2).locator("h3")).toHaveText("Pec deck fly");
  await expect(page.getByTestId("exercise-card").nth(2)).toContainText("swapped for Cable chest fly");
});

test("validation: cannot complete a set without reps or weight", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  await page.getByTestId("start-workout").click();
  const row = page.getByTestId("set-row").nth(2);
  await row.getByTestId("complete-set").click();
  await expect(page.getByText("Enter reps first")).toBeVisible();
  await row.getByTestId("reps-input").fill("8");
  await row.getByTestId("complete-set").click();
  await expect(page.getByText("Enter a weight first")).toBeVisible();
  await expect(row).toHaveAttribute("data-done", "false");
});

test("discard workout asks for confirmation", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  await page.getByTestId("start-workout").click();
  await page.getByRole("button", { name: "Discard workout" }).click();
  await page.getByRole("dialog", { name: "Discard workout?" }).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("exercise-card").first()).toBeVisible();
  await page.getByRole("button", { name: "Discard workout" }).click();
  await page.getByRole("dialog", { name: "Discard workout?" }).getByRole("button", { name: "Discard" }).click();
  await expect(page.getByTestId("start-workout")).toBeVisible();
});

test("reduced volume removes about a third of working sets", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  await page.getByRole("switch", { name: /Reduced volume/ }).check({ force: true });
  await page.getByTestId("start-workout").click();
  await expect(page.getByText("reduced volume")).toBeVisible();
  // Push A: 3,3,3,3,3,3,2 → 2,2,2,2,2,2,2 = 14 working + 3 warm-ups
  await expect(page.getByTestId("set-row")).toHaveCount(17);
});
