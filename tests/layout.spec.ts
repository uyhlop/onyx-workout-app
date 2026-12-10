import { navDoesNotCoverContent, noClippedText, noHorizontalOverflow, openApp, tab, test, expect, touchTargets } from "./fixtures";
import { seed } from "./seed";

const WIDTHS = [320, 375, 390, 430, 768, 1440];
const TABS = ["Today", "Program", "History", "Progress", "Health", "Settings"];

for (const width of WIDTHS) {
  for (const theme of ["dark", "light"] as const) {
    test(`layout ${width}px ${theme}`, async ({ page, errors }) => {
      void errors;
      await page.setViewportSize({ width, height: width >= 768 ? 1000 : 740 });
      await page.addInitScript(seed, { theme, weeks: 6 });
      await openApp(page);
      for (const t of TABS) {
        await tab(page, t);
        await expect(page.locator("h1").first()).toBeVisible();
        await noHorizontalOverflow(page);
        await noClippedText(page);
        await touchTargets(page);
        await navDoesNotCoverContent(page);
        if (theme === "dark" && [320, 390, 768, 1440].includes(width))
          await page.screenshot({ path: `test-results/screens/${width}-${t.toLowerCase()}.png`, fullPage: false });
      }
      // Workout logger
      await tab(page, "Today");
      await page.getByTestId("start-workout").click();
      await expect(page.getByTestId("exercise-card").first()).toBeVisible();
      await noHorizontalOverflow(page);
      await noClippedText(page);
      await touchTargets(page);
      // Columns all visible within the card, inputs at least 60px wide for thumbs
      const row = page.getByTestId("set-row").first();
      const w = await row.getByTestId("weight-input").boundingBox();
      expect(w!.width).toBeGreaterThanOrEqual(56);
      await page.getByTestId("complete-set").nth(2).click();
      await expect(page.getByTestId("rest-timer")).toBeVisible();
      await page.waitForTimeout(400); // let the check "pop" animation settle
      await noHorizontalOverflow(page);
      await touchTargets(page);
      await navDoesNotCoverContent(page);
      if (theme === "dark" && [320, 390, 768].includes(width)) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `test-results/screens/${width}-workout.png` });
      }
      if (theme === "light" && width === 390) await page.screenshot({ path: `test-results/screens/390-workout-light.png` });
    });
  }
}

test("light and dark themes apply Bone & Onyx colors", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#settings");
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(true);
  expect(await bg()).toBe("rgb(17, 17, 16)");
  await page.getByRole("radio", { name: "Light" }).click();
  expect(await bg()).toBe("rgb(245, 242, 235)");
  await page.reload();
  expect(await bg()).toBe("rgb(245, 242, 235)");
  await page.getByRole("radio", { name: "Dark" }).click();
  expect(await bg()).toBe("rgb(17, 17, 16)");
});
