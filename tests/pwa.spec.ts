import { expect, setupDone, test } from "./fixtures";

test.describe("PWA + offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("installable manifest, icons and iOS meta", async ({ page, request, errors }) => {
    void errors;
    await page.goto("/");
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(href).toBeTruthy();
    const m = await (await request.get(href!)).json();
    expect(m.name).toBeTruthy();
    expect(m.short_name).toBeTruthy();
    expect(m.start_url).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.background_color).toBe("#111110");
    const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(m.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);
    for (const icon of m.icons) {
      const r = await request.get(icon.src);
      expect(r.status(), icon.src).toBe(200);
      expect(r.headers()["content-type"]).toBe("image/png");
    }
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
    await expect(page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute("content", "yes");
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveCount(1);
    const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
    expect((await request.get(apple!)).status()).toBe(200);
    await expect(page.locator('meta[name="theme-color"]')).toHaveCount(1);
  });

  test("no broken links or resources", async ({ page, request, errors }) => {
    void errors;
    await page.goto("/");
    const urls = await page.evaluate(() => [
      ...Array.from(document.querySelectorAll<HTMLLinkElement>("link[href]")).map((l) => l.href),
      ...Array.from(document.querySelectorAll<HTMLScriptElement>("script[src]")).map((s) => s.src),
      ...Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]")).map((a) => a.href),
    ]);
    for (const u of new Set(urls)) {
      const url = new URL(u);
      if (url.hash && url.pathname === "/") continue; // in-app tab links
      expect((await request.get(u)).status(), u).toBe(200);
    }
    const sw = await (await request.get("/sw.js")).text();
    const shell = JSON.parse(sw.match(/const SHELL = (\[.*\]);/)![1]) as string[];
    const html = await (await request.get("/")).text();
    const assets = [...html.matchAll(/(?:src|href)="(\/_next\/[^"]+)"/g)].map((m) => m[1]);
    expect(assets.length).toBeGreaterThan(3);
    for (const u of [...shell, ...assets]) expect((await request.get(u)).status(), u).toBe(200);
  });

  test("works fully offline after first load, including logging and reopening", async ({ page, context, errors }) => {
    void errors;
    await setupDone(page);
    await page.goto("/");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload(); // now controlled by the service worker
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    const start = page.getByTestId("start-workout");
    if (await start.count()) {
      await start.click();
      const row = page.getByTestId("set-row").filter({ has: page.getByRole("button", { name: /Set 1 options/ }) }).first();
      await row.getByTestId("weight-input").fill("100");
      await row.getByTestId("reps-input").fill("10");
      await row.getByTestId("complete-set").click();
      await expect(row).toHaveAttribute("data-done", "true");
      await page.reload();
      await expect(page.getByTestId("set-row").filter({ has: page.getByRole("button", { name: /Set 1 options/ }) }).first()).toHaveAttribute("data-done", "true");
    } else {
      // Recovery day: the checklist still works offline
      await page.getByRole("checkbox", { name: /Light walk/ }).click();
      await page.reload();
      await expect(page.getByRole("checkbox", { name: /Light walk/ })).toHaveAttribute("aria-checked", "true");
    }
    // Every tab renders offline
    for (const t of ["Program", "History", "Progress", "Settings"]) {
      await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: t, exact: true }).click();
      await expect(page.locator("h1").first()).toHaveText(t);
    }
    await context.setOffline(false);
  });
});

test.describe("app updates", () => {
  test.use({ serviceWorkers: "allow" });

  test("a new version shows a banner that explains the update and its notes, then applies it", async ({ page, request, errors }) => {
    void errors;
    const current = (await (await request.get("/releases.json")).json()) as { releases: { version: string }[] };
    // Release notes for the "next deploy", answered in the page so the service worker's own traffic is untouched.
    await page.addInitScript(() => {
      const real = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!url.includes("/releases.json") || !(window as unknown as { nextDeploy?: boolean }).nextDeploy) return real(input, init);
        const data = await (await real(input, init)).json();
        data.releases.unshift({ version: "99.0.0", date: "2026-12-31", title: "A synthetic next release", groups: [{ label: "New", items: ["Something new"] }] });
        return new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });
      };
    });
    await setupDone(page);
    await page.goto("/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await expect(page.getByTestId("update-banner")).toHaveCount(0);

    await page.evaluate(() => ((window as unknown as { nextDeploy?: boolean }).nextDeploy = true));
    // Same scope, new script URL: the browser installs it as a waiting update, like a fresh deploy.
    await page.evaluate(() => navigator.serviceWorker.register("/sw.js?deploy=next", { scope: "/" }));
    const banner = page.getByTestId("update-banner");
    await expect(banner).toContainText("99.0.0", { timeout: 15_000 });
    await banner.getByRole("button", { name: /what's new/i }).click();
    const sheet = page.getByTestId("update-sheet");
    await expect(sheet.getByTestId("update-explainer")).toBeVisible();
    await expect(sheet).toContainText("A synthetic next release");
    await expect(sheet).not.toContainText(`Version ${current.releases[0].version}`); // only what's newer
    await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Update now" }).click()]);
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toContain("deploy=next");
  });
});
