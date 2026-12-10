// Captures README screenshots at iPhone 14/15 size (390×844 @2x) using seeded sample history.
import { chromium } from "playwright";
import { seed } from "../tests/.seed.compiled.mjs";
const OUT = new URL("../docs/screenshots/", import.meta.url).pathname;
const b = await chromium.launch();
async function page(theme = "dark") {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.clock.install({ time: new Date("2026-12-07T09:00:00") });
  await p.addInitScript(seed, { theme, weeks: 8 });
  await p.goto("http://localhost:4173/");
  await p.waitForTimeout(300);
  return p;
}
const shot = (p, n) => p.screenshot({ path: OUT + n + ".png" });
const nav = (p, t) => p.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: t, exact: true }).click();

let p = await page();
await shot(p, "01-today");
await p.getByTestId("start-workout").click();
await p.waitForTimeout(200);
const rows = p.getByTestId("set-row");
for (let i = 0; i < 3; i++) {
  await rows.nth(i).getByTestId(i < 2 ? "reps-input" : "reps-input").fill(i < 2 ? "8" : "8");
  await rows.nth(i).getByTestId("complete-set").click();
}
await p.getByRole("button", { name: "Undo", exact: true }).waitFor().catch(() => {});
await p.waitForTimeout(4200); // let toasts clear
await shot(p, "02-workout-logging");
await p.getByRole("button", { name: "Barbell bench press options" }).click();
await p.waitForTimeout(350);
await shot(p, "03-exercise-menu");
await p.keyboard.press("Escape");
await p.locator("h3", { hasText: "Incline dumbbell press" }).click();
await p.waitForTimeout(350);
await shot(p, "04-exercise-info");
await p.keyboard.press("Escape");
await p.getByTestId("finish-workout").click();
await p.getByRole("dialog").getByRole("button", { name: "Finish" }).click();
await p.waitForTimeout(400);
await shot(p, "05-summary");
await p.getByRole("button", { name: "Done" }).click();
await nav(p, "Program"); await p.waitForTimeout(200); await shot(p, "06-program");
await nav(p, "History"); await p.waitForTimeout(200); await shot(p, "07-history");
await nav(p, "Progress"); await p.waitForTimeout(300); await shot(p, "08-progress");
await p.evaluate(() => window.scrollTo(0, 900)); await p.waitForTimeout(200); await shot(p, "09-progress-charts");
await nav(p, "Settings"); await p.waitForTimeout(200); await shot(p, "10-settings");

p = await page("light");
await p.getByTestId("start-workout").click();
await p.waitForTimeout(300);
await shot(p, "11-workout-light");
await nav(p, "Today"); 
await b.close();
console.log("done");
