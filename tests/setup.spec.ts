import { expect, MONDAY, noHorizontalOverflow, openApp, tab, test, touchTargets } from "./fixtures";

type Doc = {
  profile: Record<string, unknown> & { goals: string[]; trainingDays: number[]; limitations: string[]; baselines: Record<string, { weight: number; reps: number }> };
  settings: { calorieGoal: number | null; bodyweight: number | null; equipment: string[] };
  program: { days: { weekday: number; kind: string; name: string; exercises: { exerciseId: string }[] }[] };
};
const readDoc = (page: import("@playwright/test").Page) => page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:data")!) as unknown) as Promise<Doc>;

test("a new user sets goals, health info, history and schedule, and gets a plan built from them", async ({ page, errors }) => {
  void errors;
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, MONDAY, "", { firstRun: true }); // no tab bar during setup
  const setup = page.getByTestId("setup");
  await expect(setup.getByRole("heading", { name: "Let's set up your training" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
  await touchTargets(page);
  await setup.getByRole("button", { name: "Get started" }).click();

  // Goals: a goal is required; the first pick is the main goal.
  const cont = setup.getByRole("button", { name: "Continue" });
  await expect(cont).toBeDisabled();
  await setup.getByRole("button", { name: /Get stronger/ }).click();
  await setup.getByRole("button", { name: /Lose fat/ }).click();
  await expect(setup.getByRole("button", { name: /Get stronger/ })).toContainText("Main goal");
  await setup.getByLabel("Goal weight (lb), optional").fill("175");
  await cont.click();

  // About you
  await setup.getByRole("radio", { name: "Male", exact: true }).click();
  await setup.getByLabel("Birth year").fill("1995");
  await setup.getByLabel("Weight (lb)").fill("190");
  await setup.getByLabel("Height (ft)").fill("5");
  await setup.getByLabel("Height (in)").fill("11");
  await noHorizontalOverflow(page);
  await cont.click();

  // Health: lower back → no barbell squats or RDLs in the plan.
  await setup.getByRole("button", { name: "Lower back" }).click();
  await setup.getByRole("button", { name: /Mostly sitting/ }).click();
  await expect(setup.getByText("Onyx isn't medical advice")).toBeVisible();
  await cont.click();

  // Training so far, with a recent bench set for first-time weights.
  await setup.getByRole("button", { name: /1–3 years/ }).click();
  await setup.getByRole("button", { name: "Increase workouts per week lately" }).click();
  await setup.getByRole("button", { name: "Increase workouts per week lately" }).click();
  await setup.getByText("Recent lifts, optional").click();
  await setup.getByLabel("Barbell bench press weight").fill("185");
  await setup.getByLabel("Barbell bench press reps").fill("5");
  await cont.click();

  // Schedule: 4 days, 45 minutes, 2 cardio sessions.
  for (let i = 0; i < 2; i++) await setup.getByRole("button", { name: "Decrease strength days per week" }).click();
  await expect(setup.getByRole("button", { name: "Monday" })).toHaveAttribute("aria-pressed", "true");
  await expect(setup.getByRole("button", { name: "Wednesday" })).toHaveAttribute("aria-pressed", "false");
  await setup.getByRole("radio", { name: "45m" }).click();
  await setup.getByRole("button", { name: "Increase cardio sessions per week" }).click();
  await setup.getByRole("button", { name: "Increase cardio sessions per week" }).click();
  await cont.click();

  // Equipment
  await expect(setup.getByRole("button", { name: "Full gym" })).toHaveAttribute("aria-pressed", "true");
  await cont.click();

  // Calories: an estimate from what they entered, offered, never forced.
  await expect(setup.getByTestId("calorie-suggestion")).toContainText("kcal");
  await setup.getByText(/^Use .* kcal as my daily goal$/).click();
  await expect(setup.getByRole("switch")).toBeChecked();
  await cont.click();

  // Review: an upper/lower split, 5 exercises a day (45 min), no lower-back-heavy lifts.
  const preview = setup.getByTestId("plan-preview");
  await expect(preview).toContainText("Mon · Upper A");
  await expect(preview).toContainText("Tue · Lower A");
  await expect(preview).toContainText("Wed · Recovery");
  await expect(preview).not.toContainText("Barbell back squat");
  await expect(setup.getByText(/Left out because of lower back/)).toBeVisible();
  await setup.getByRole("button", { name: "Start with this plan" }).click();

  // Into the app, with the plan in place.
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expect(page.getByTestId("today-workout-name")).toHaveText("Upper A");
  await expect(page.getByTestId("setup-card")).toHaveCount(0);
  const doc = await readDoc(page);
  expect(doc.profile.goals).toEqual(["strength", "fat_loss"]);
  expect(doc.profile.trainingDays).toEqual([0, 1, 3, 4]);
  expect(doc.profile.limitations).toEqual(["lower_back"]);
  expect(doc.profile.heightCm).toBe(180);
  expect(doc.profile.baselines).toEqual({ "bench-press": { weight: 185, reps: 5 } });
  expect(doc.profile.completedAt).toEqual(expect.any(Number));
  expect(doc.settings.bodyweight).toBe(190);
  expect(doc.settings.calorieGoal).toEqual(expect.any(Number));
  const ids = doc.program.days.flatMap((d) => d.exercises.map((e) => e.exerciseId));
  expect(ids).not.toContain("back-squat");
  expect(ids).not.toContain("rdl");
  expect(doc.program.days.filter((d) => d.kind === "workout").map((d) => d.exercises.length)).toEqual([5, 5, 5, 5]);

  // First workout: bench pre-filled from the recent set (185 × 5 → ~170 for 4–6 reps with reps in reserve).
  await page.getByTestId("start-workout").click();
  const bench = page.getByTestId("exercise-card").first();
  await expect(bench.locator("h3")).toHaveText(/Barbell bench press/);
  await expect(bench.getByTestId("set-row").nth(2).getByTestId("weight-input")).toHaveValue("170");
  await expect(bench.getByTestId("recommendation")).toContainText("From your 185 lb × 5");
});

test("setup can be skipped; the default program stays and Settings can reopen it", async ({ page, errors }) => {
  void errors;
  await openApp(page, MONDAY, "", { firstRun: true });
  await page.getByTestId("setup").getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expect(page.getByTestId("today-workout-name")).toHaveText("Push A");
  await expect(page.getByTestId("setup-card")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("today-workout-name")).toHaveText("Push A"); // stays skipped
  await tab(page, "Settings");
  await page.getByTestId("open-setup").click();
  await expect(page.getByRole("heading", { name: "What are your goals?" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/#settings$/);
});

test("an existing user isn't interrupted: a card offers setup, and their program is kept unless they choose to replace it", async ({ page, errors }) => {
  void errors;
  const { seed } = await import("./seed");
  await page.addInitScript(seed, { weeks: 2 });
  await page.addInitScript(() => localStorage.setItem("onyx:seen-version", "999.0.0")); // release notes already read
  await openApp(page, MONDAY, "", { firstRun: true });
  await expect(page.getByTestId("setup-card")).toBeVisible();
  await page.getByTestId("setup-card").getByRole("button", { name: "Set up" }).click();
  const setup = page.getByTestId("setup");
  await setup.getByRole("button", { name: /Build muscle/ }).click();
  await setup.getByRole("button", { name: "Continue" }).click();
  // Units can't be flipped here once weights are logged (Settings converts them).
  await expect(setup.getByText(/Change them in Settings/)).toBeVisible();
  for (let i = 0; i < 6; i++) await setup.getByRole("button", { name: "Continue" }).click();
  await expect(setup.getByRole("switch", { name: "Replace my current program with this plan" })).not.toBeChecked();
  await setup.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByTestId("today-workout-name")).toHaveText("Push A");
  const doc = await readDoc(page);
  expect(doc.profile.goals).toEqual(["muscle"]);
  expect(doc.program.days[0].name).toBe("Push A");
  expect(doc.program.days[0].exercises[0].exerciseId).toBe("bench-press");
});
