import { readFileSync } from "node:fs";
import { expect, openApp, tab, test } from "./fixtures";
import { seed } from "./seed";

test("active workout survives reload and closing the tab", async ({ page, context, errors }) => {
  void errors;
  await openApp(page);
  await page.getByTestId("start-workout").click();
  const row = page.getByTestId("set-row").nth(2);
  await row.getByTestId("weight-input").fill("135");
  await row.getByTestId("reps-input").fill("7");
  await row.getByTestId("complete-set").click();
  // Typed-but-not-completed values are saved too
  await page.getByTestId("set-row").nth(3).getByTestId("reps-input").fill("6");
  await page.reload();
  await expect(page.getByTestId("set-row").nth(2)).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("set-row").nth(3).getByTestId("reps-input")).toHaveValue("6");
  await page.close();
  const p2 = await context.newPage();
  await p2.goto("/");
  await expect(p2.getByTestId("set-row").nth(2)).toHaveAttribute("data-done", "true");
  await expect(p2.getByTestId("set-row").nth(2).getByTestId("weight-input")).toHaveValue("135");
});

test("JSON backup, delete history with confirmation, restore, CSV export", async ({ page, errors }) => {
  void errors;
  await page.addInitScript(seed, { weeks: 2 });
  await openApp(page, undefined, "#settings");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export backup (JSON)" }).click()]);
  const file = await dl.path();
  const backup = JSON.parse(readFileSync(file, "utf8"));
  expect(backup.schemaVersion).toBe(1);
  expect(backup.sessions).toHaveLength(6);

  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export workout history (CSV)" }).click()]);
  const text = readFileSync(await csv.path(), "utf8");
  const lines = text.trim().split(/\r\n/);
  expect(lines[0]).toBe("date,start_time,workout,duration_min,exercise,set_number,set_type,weight,unit,reps,rir,est_1rm,exercise_notes,seconds,distance_m,superset,workout_notes");
  expect(lines.length).toBe(1 + 48); // 8 exercises × 3 sets × 2 weeks
  expect(lines[1]).toMatch(/^2026-11-23,09:00,Push A,55,Barbell bench press,1,working,135,lb,8,2,171\.0,,,,,$/);

  // Delete requires confirmation; cancelling keeps data
  await page.getByRole("button", { name: "Delete workout history" }).click();
  await page.getByRole("dialog", { name: "Delete all workout history?" }).getByRole("button", { name: "Cancel" }).click();
  await tab(page, "History");
  await expect(page.getByTestId("history-item")).toHaveCount(6);
  await tab(page, "Settings");
  await page.getByRole("button", { name: "Delete workout history" }).click();
  await page.getByRole("dialog", { name: "Delete all workout history?" }).getByRole("button", { name: "Delete history" }).click();
  await tab(page, "History");
  await expect(page.getByText("No workouts yet")).toBeVisible();

  // Restore
  await tab(page, "Settings");
  await page.getByTestId("import-file").setInputFiles(file);
  const dialog = page.getByRole("dialog", { name: "Restore this backup?" });
  await expect(dialog).toContainText("6 workouts");
  await dialog.getByRole("button", { name: "Replace data" }).click();
  await tab(page, "History");
  await expect(page.getByTestId("history-item")).toHaveCount(6);
});

test("rejects invalid or newer-schema backups", async ({ page, errors }) => {
  void errors;
  await openApp(page, undefined, "#settings");
  await page.getByTestId("import-file").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{not json") });
  await expect(page.getByText("That file isn't a valid backup.")).toBeVisible();
  await page.getByTestId("import-file").setInputFiles({ name: "y.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ schemaVersion: 99 })) });
  await expect(page.getByText(/newer version of the app/)).toBeVisible();
});

test("migrates a legacy unversioned document", async ({ page, errors }) => {
  void errors;
  await page.addInitScript(() => {
    if (!localStorage.getItem("bo-ppl:data"))
      localStorage.setItem("bo-ppl:data", JSON.stringify({ sessions: [{ id: "old", weekday: 0, dayName: "Legacy day", startedAt: 1764000000000, endedAt: 1764003600000, reducedVolume: false, notes: "", exercises: [] }] }));
  });
  await openApp(page, undefined, "#history");
  await expect(page.getByTestId("history-item")).toContainText("Legacy day");
  const v = await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:data")!).schemaVersion);
  expect(v).toBe(1);
});

test("delete a single workout from history with confirmation", async ({ page, errors }) => {
  void errors;
  await page.addInitScript(seed, { weeks: 1 });
  await openApp(page, undefined, "#history");
  await expect(page.getByTestId("history-item")).toHaveCount(3);
  await page.getByTestId("history-item").first().click();
  await page.getByRole("button", { name: "Delete workout" }).click();
  await page.getByRole("dialog", { name: "Delete this workout?" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("history-item")).toHaveCount(2);
});
