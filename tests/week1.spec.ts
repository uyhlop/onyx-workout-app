import { expect, MONDAY, openApp, tab, test } from "./fixtures";

test("plate calculator shows plates per side and remembers the bar", async ({ page, errors }) => {
  void errors;
  await openApp(page, MONDAY);
  await page.getByTestId("start-workout").click();
  const bench = page.getByTestId("exercise-card").first();
  await bench.getByRole("button", { name: "Barbell bench press options" }).click();
  const calc = page.getByTestId("plate-calculator");
  await calc.getByLabel("Total (lb)").fill("225");
  await expect(calc.getByTestId("plate-result")).toHaveText("Each side: 45 + 45");
  await calc.getByRole("radio", { name: "35 bar" }).click();
  await expect(calc.getByTestId("plate-result")).toHaveText("Each side: 45 + 45 + 5");
  await calc.getByLabel("Total (lb)").fill("137");
  await expect(calc.getByTestId("plate-result")).toContainText("Each side: 45 + 5");
  await calc.getByLabel("Total (lb)").fill("30");
  await expect(calc.getByTestId("plate-result")).toHaveText("Less than the 35 lb bar.");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:data")!).settings.barWeight)).toBe(35);
  // Not shown for non-barbell exercises.
  await page.keyboard.press("Escape");
  await page.getByTestId("exercise-card").nth(2).getByRole("button", { name: "Cable chest fly options" }).click();
  await expect(page.getByTestId("plate-calculator")).toHaveCount(0);
});

test("the screen is kept on during a workout and released after, unless turned off", async ({ page, errors }) => {
  void errors;
  await page.addInitScript(() => {
    const w = window as unknown as { __wake: { requested: number; released: number } };
    w.__wake = { requested: 0, released: 0 };
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        request: async () => {
          w.__wake.requested++;
          return { release: async () => void w.__wake.released++, addEventListener() {} };
        },
      },
    });
  });
  await openApp(page, MONDAY);
  const wake = () => page.evaluate(() => (window as unknown as { __wake: { requested: number; released: number } }).__wake);
  expect((await wake()).requested).toBe(0);
  await page.getByTestId("start-workout").click();
  await expect.poll(async () => (await wake()).requested).toBe(1);
  await page.getByRole("button", { name: "Discard workout" }).click();
  await page.getByRole("dialog", { name: "Discard workout?" }).getByRole("button", { name: "Discard" }).click();
  await expect(page.getByTestId("start-workout")).toBeVisible();
  await expect.poll(async () => (await wake()).released).toBe(1);
  // Turned off in Settings: no new request.
  await tab(page, "Settings");
  await page.getByRole("switch", { name: "Keep screen on during workouts" }).uncheck({ force: true });
  await tab(page, "Today");
  await page.getByTestId("start-workout").click();
  await expect(page.getByTestId("exercise-card").first()).toBeVisible();
  expect((await wake()).requested).toBe(1);
});

test("choosing kg in setup uses kg increments", async ({ page, errors }) => {
  void errors;
  await openApp(page, MONDAY, "", { firstRun: true });
  const setup = page.getByTestId("setup");
  await setup.getByRole("button", { name: "Get started" }).click();
  await setup.getByRole("button", { name: /Build muscle/ }).click();
  const cont = setup.getByRole("button", { name: "Continue" });
  await cont.click();
  await setup.getByRole("radio", { name: /^kg/ }).click();
  for (let i = 0; i < 6; i++) await cont.click();
  await setup.getByRole("button", { name: "Start with this plan" }).click();
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:data")!).settings);
  expect([s.unit, s.incUpper, s.incLower]).toEqual(["kg", 2.5, 5]);
});

test("pages are served with security headers", async ({ request }) => {
  const res = await request.get("/");
  const h = res.headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["content-security-policy"]).toContain("object-src 'none'");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
});
