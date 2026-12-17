import { expect, openApp, test } from "./fixtures";
import releases from "../public/releases.json";

const [latest, previous] = releases.releases;

test("after an update, What's new shows the releases since the last one seen, once", async ({ page, errors }) => {
  void errors;
  await page.addInitScript((v) => {
    if (!localStorage.getItem("seeded")) {
      localStorage.setItem("seeded", "1");
      localStorage.setItem("onyx:seen-version", v);
    }
  }, releases.releases[2].version);
  await openApp(page);
  const sheet = page.getByTestId("whats-new");
  await expect(sheet).toContainText(`You're on version ${latest.version}`);
  const items = sheet.getByTestId("release");
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(latest.title);
  await expect(items.nth(1)).toContainText(previous.title);
  await expect(items.first().getByRole("link", { name: `#${latest.prs![0]}` })).toHaveAttribute("href", `https://github.com/uyhlop/onyx-workout-app/pull/${latest.prs![0]}`);
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("onyx:seen-version"))).toBe(latest.version);
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expect(page.getByTestId("whats-new")).toHaveCount(0);
});

test("someone who used the app before release notes existed sees only the latest release", async ({ page, errors }) => {
  void errors;
  await page.addInitScript(() => {
    if (!localStorage.getItem("seeded")) {
      localStorage.setItem("seeded", "1");
      localStorage.setItem("onyx:seen-version", "");
    }
  });
  await openApp(page);
  await expect(page.getByTestId("whats-new").getByTestId("release")).toHaveCount(1);
});

test("a brand-new install isn't shown release notes", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "", { firstRun: true });
  await expect(page.getByTestId("whats-new")).toHaveCount(0);
  await expect(page.getByTestId("setup")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("onyx:seen-version"))).toBe(latest.version);
});

test("Settings lists every release", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#settings");
  await expect(page.getByTestId("copyright")).toContainText("© 2026 uyhlop. All rights reserved.");
  await page.getByRole("button", { name: /What's new/ }).click();
  await expect(page.getByTestId("release")).toHaveCount(releases.releases.length);
  await expect(page.getByTestId("release").first()).toContainText(`Version ${latest.version}`);
});
