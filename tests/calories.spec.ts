import { readFileSync } from "node:fs";
import { expect, noHorizontalOverflow, openApp, tab, test } from "./fixtures";

test("log calories eaten and burned, goal, net, delete, persist, CSV", async ({ page, errors }) => {
  void errors;
  await openApp(page);
  const card = page.getByTestId("calories-card");
  await expect(page.getByTestId("calories-eaten")).toHaveText("0");

  // Eaten
  await card.getByRole("button", { name: "Add eaten" }).click();
  let sheet = page.getByRole("dialog", { name: "Calories eaten" });
  await sheet.getByLabel("Calories", { exact: true }).fill("650");
  await sheet.getByRole("radio", { name: "Lunch" }).click();
  await sheet.getByLabel("Protein grams").fill("45");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  await card.getByRole("button", { name: "Add eaten" }).click();
  sheet = page.getByRole("dialog", { name: "Calories eaten" });
  await sheet.getByLabel("Calories", { exact: true }).fill("1200");
  await sheet.getByRole("button", { name: "Save" }).click();

  // Burned
  await card.getByRole("button", { name: "Add burned" }).click();
  sheet = page.getByRole("dialog", { name: "Calories burned" });
  await sheet.getByLabel("Calories", { exact: true }).fill("540");
  await sheet.getByRole("button", { name: "Save" }).click();

  await expect(page.getByTestId("calories-eaten")).toHaveText("1,850");
  await expect(page.getByTestId("calories-burned")).toHaveText("540");
  await expect(page.getByTestId("calories-net")).toHaveText("+1,310");

  // Goal
  await tab(page, "Settings");
  const goal = page.getByLabel("Daily calorie goal");
  await goal.fill("2500");
  await goal.blur();
  await tab(page, "Today");
  await expect(card).toContainText("650 kcal left of 2,500");

  // Persists across reload
  await page.reload();
  await expect(page.getByTestId("calories-net")).toHaveText("+1,310");

  // History shows the entries
  await tab(page, "History");
  await page.getByRole("radio", { name: /Activity/ }).click();
  await expect(page.getByText("Burned · Apple Watch").first()).toBeVisible();

  // CSV includes them
  await tab(page, "Settings");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export cardio, recovery & calories (CSV)" }).click()]);
  const csv = readFileSync(await dl.path(), "utf8");
  expect(csv).toContain(",food,lunch,,,,,650,,,,45 g protein");
  expect(csv).toContain(",burn,Apple Watch,,,,,540,");

  // Delete with confirmation
  await tab(page, "Today");
  await card.getByRole("button", { name: "Today's calories details" }).click();
  const day = page.getByRole("dialog", { name: "Today's calories" });
  await day.getByRole("button", { name: "Delete Apple Watch entry" }).click();
  await page.getByRole("dialog", { name: "Delete entry?" }).getByRole("button", { name: "Delete" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calories-burned")).toHaveText("0");
  await expect(page.getByTestId("calories-net")).toHaveText("+1,850");

  // Progress chart appears with calorie data only (no workouts)
  await tab(page, "Progress");
  await expect(page.getByRole("heading", { name: "Calories" })).toBeVisible();
  await noHorizontalOverflow(page);
});
