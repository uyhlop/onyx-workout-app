import { test as base, expect, type Page } from "@playwright/test";

/** Fails any test that logs a console error or throws an uncaught exception. */
export const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(String(e)));
    await provide(errors);
    expect(errors, "console errors").toEqual([]);
  },
});
export { expect };

/** Monday 07 Dec 2026, 09:00 local: "today" is Push A. */
export const MONDAY = new Date("2026-12-07T09:00:00");
export const SUNDAY = new Date("2026-12-13T09:00:00");

/**
 * Most suites test the app itself, not first-run setup (tests/setup.spec.ts covers that):
 * start them as a user who already finished setup, unless a seed wrote data first.
 */
export async function setupDone(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem("bo-ppl:data")) localStorage.setItem("bo-ppl:data", JSON.stringify({ schemaVersion: 1, profile: { completedAt: 1 } }));
    // Release notes count as read, so the one-time What's new sheet stays out of the way (tests/whatsnew.spec.ts covers it).
    if (localStorage.getItem("onyx:seen-version") === null) localStorage.setItem("onyx:seen-version", "999.0.0");
  });
}

export async function openApp(page: Page, at: Date = MONDAY, hash = "", { firstRun = false } = {}) {
  await page.clock.install({ time: at });
  if (!firstRun) await setupDone(page);
  await page.goto("/" + hash);
  if (!firstRun) await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
}

export async function tab(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name, exact: true }).click();
}

export async function noHorizontalOverflow(page: Page) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const offenders: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      if (el.closest("[aria-hidden=true], .sr-only, .no-scrollbar, svg, table.sr-only")) continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      if (b.right > vw + 1 || b.left < -1) offenders.push(`${el.tagName}.${el.className.toString().slice(0, 60)} [${Math.round(b.left)},${Math.round(b.right)}]`);
    }
    const all: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const b = el.getBoundingClientRect();
      if (b.width && b.right > vw + 1) all.push(`${el.tagName}.${el.className.toString().slice(0, 50)} <${el.parentElement?.className.toString().slice(0, 40)}> ${Math.round(b.right)}`);
    }
    return { scroll: document.scrollingElement!.scrollWidth, vw, offenders: offenders.slice(0, 5), all: all.slice(0, 6) };
  });
  expect(r.scroll, `page scrollWidth > viewport: ${r.all.join(" | ")} @ ${page.url()}`).toBeLessThanOrEqual(r.vw);
  expect(r.offenders).toEqual([]);
}

/** Visible interactive elements must be at least 44×44 CSS px (charts excluded). */
export async function touchTargets(page: Page) {
  const small = await page.evaluate(() => {
    const out: string[] = [];
    const els = document.querySelectorAll<HTMLElement>("button, a[href], input:not([type=hidden]):not([type=checkbox]), select, [role=switch], [role=radio]");
    for (const el of Array.from(els)) {
      if (el.closest("figure, .sr-only") || el.classList.contains("sr-only")) continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (b.height < 43.5 || b.width < 43.5) out.push(`${el.tagName} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}" ${Math.round(b.width)}x${Math.round(b.height)}`);
    }
    return out;
  });
  expect(small).toEqual([]);
}

/** Text that is cut off without an intentional ellipsis. */
export async function noClippedText(page: Page) {
  const clipped = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      if (!el.childNodes.length || el.closest("figure, svg, .sr-only, [aria-hidden=true]")) continue;
      const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!hasText) continue;
      const s = getComputedStyle(el);
      if (s.textOverflow === "ellipsis") continue;
      if ((s.overflowX === "hidden" || s.overflow === "hidden") && el.scrollWidth > el.clientWidth + 1) out.push(el.textContent!.trim().slice(0, 40));
    }
    return out;
  });
  expect(clipped).toEqual([]);
}

/** The bottom nav must not cover the end of the scrollable content. */
export async function navDoesNotCoverContent(page: Page) {
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
  await page.waitForTimeout(100);
  const r = await page.evaluate(() => {
    const nav = document.querySelector("nav[aria-label=Primary]")!.getBoundingClientRect();
    const main = document.querySelector("main")!;
    const items = Array.from(main.querySelectorAll<HTMLElement>("button, p, h2, a")).filter((e) => e.getBoundingClientRect().height > 0);
    const last = items[items.length - 1].getBoundingClientRect();
    return { navTop: nav.top, lastBottom: last.bottom };
  });
  expect(r.lastBottom).toBeLessThanOrEqual(r.navTop + 1);
}
