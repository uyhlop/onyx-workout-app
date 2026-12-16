import { expect, openApp, tab, test } from "./fixtures";

test("tell it what you did: describe a workout in words and save it to history", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  await page.getByTestId("text-log").click();
  const sheet = page.getByRole("dialog", { name: "Log what you did" });
  await sheet.getByLabel("Workout description").fill(
    "bench 135x8, 135x8, 145x6\nincline dumbbell press 3x10 at 60\nzercher carry 100x20\nran 2 miles in 20 minutes",
  );
  const items = sheet.getByTestId("parsed-item");
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toContainText("Barbell bench press");
  await expect(items.nth(0)).toContainText("135 × 8 · 135 × 8 · 145 × 6");
  await expect(items.nth(2)).toContainText("Exercise not recognised");
  // Fix the unrecognised one by picking from the library
  await items.nth(2).getByRole("button", { name: "Choose the exercise" }).click();
  const picker = page.getByRole("dialog", { name: "Choose exercise" });
  await picker.getByRole("searchbox").or(picker.getByRole("textbox")).first().fill("walking lunge");
  await picker.getByRole("button", { name: "Use Walking lunge" }).click();
  await expect(items.nth(2)).toContainText("Walking lunge");
  await expect(sheet.getByLabel("Workout name")).toHaveValue("Push A");
  await sheet.getByRole("button", { name: "Save to history" }).click();
  await expect(sheet).toBeHidden();
  await tab(page, "History");
  await expect(page.getByTestId("history-item")).toHaveCount(1);
  await expect(page.getByTestId("history-item").first()).toContainText("Push A");
  await page.getByRole("radio", { name: /Activity/ }).click();
  await expect(page.getByTestId("cardio-row").filter({ hasText: /Run/ }).first()).toBeVisible();
});

test("account card shows a sign-in option and does not touch the network while signed out", async ({ page, errors }) => {
  void errors;
  const external: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://localhost")) external.push(r.url());
  });
  await openApp(page, undefined, "#settings");
  await expect(page.getByTestId("account-card")).toContainText("Sync across devices");
  await page.getByRole("button", { name: "Sign in or create account" }).click();
  const sheet = page.getByRole("dialog", { name: "Sign in" });
  await sheet.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(sheet.getByRole("alert")).toHaveText("Enter your email address.");
  expect(external).toEqual([]);
});
