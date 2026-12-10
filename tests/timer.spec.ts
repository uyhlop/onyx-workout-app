import { expect, openApp, test } from "./fixtures";

async function startFirstRest(page: import("@playwright/test").Page) {
  await page.getByTestId("start-workout").click();
  const row = page.getByTestId("set-row").nth(2); // bench working set 1: heavy → 2:30
  await row.getByTestId("weight-input").fill("135");
  await row.getByTestId("reps-input").fill("8");
  await row.getByTestId("complete-set").click();
  await expect(page.getByTestId("rest-remaining")).toHaveText("2:30");
}

test("rest timer: countdown, pause/resume, ±15 s, skip", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  await startFirstRest(page);
  await page.clock.runFor(60_000);
  await expect(page.getByTestId("rest-remaining")).toHaveText("1:30");
  await page.getByRole("button", { name: "Pause timer" }).click();
  await page.clock.runFor(30_000);
  await expect(page.getByTestId("rest-remaining")).toHaveText("1:30");
  await page.getByRole("button", { name: "Resume timer" }).click();
  await page.getByRole("button", { name: "Add 15 seconds" }).click();
  await expect(page.getByTestId("rest-remaining")).toHaveText("1:45");
  await page.getByRole("button", { name: "Subtract 15 seconds" }).click();
  await page.getByRole("button", { name: "Subtract 15 seconds" }).click();
  await expect(page.getByTestId("rest-remaining")).toHaveText("1:15");
  await page.getByRole("button", { name: "Skip rest" }).click();
  await expect(page.getByTestId("rest-timer")).toHaveCount(0);
});

test("rest timer stays accurate when JS is suspended (screen lock / app switch)", async ({ page, errors }) => {
  void errors;
  await page.addInitScript(() => {
    (window as unknown as { __vib: unknown[] }).__vib = [];
    Object.defineProperty(navigator, "vibrate", { value: (p: unknown) => ((window as unknown as { __vib: unknown[] }).__vib.push(p), true), configurable: true });
  });
  await openApp(page);
  await startFirstRest(page);
  // Freeze timers entirely, then move the wall clock 100 s — like a locked phone.
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 1000);
  await page.clock.setSystemTime(t0 + 100_000);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByTestId("rest-remaining")).toHaveText(/^0:(4[89]|50)$/);
  await page.clock.resume();
  // Survives a full reload (app restart) with the same remaining time
  await page.reload();
  await expect(page.getByTestId("rest-remaining")).toHaveText(/^0:(4[5-9]|50)$/);
  // Completion: "Go" state and vibration pattern fired once
  await page.clock.runFor(60_000);
  await expect(page.getByTestId("rest-remaining")).toHaveText("Go");
  const vib = await page.evaluate(() => (window as unknown as { __vib: unknown[] }).__vib);
  expect(vib.filter((v) => Array.isArray(v))).toHaveLength(1);
  // Auto-dismisses 30 s after completion
  await page.clock.runFor(31_000);
  await expect(page.getByTestId("rest-timer")).toHaveCount(0);
});

test("warm-up sets don't start the rest timer", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  await page.getByTestId("start-workout").click();
  const w = page.getByTestId("set-row").first();
  await w.getByTestId("weight-input").fill("45");
  await w.getByTestId("reps-input").fill("10");
  await w.getByTestId("complete-set").click();
  await expect(w).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("rest-timer")).toHaveCount(0);
});
