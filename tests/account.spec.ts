import type { Page } from "@playwright/test";
import { expect, openApp, tab, test } from "./fixtures";

// Synthetic people and workouts only. Supabase is intercepted; nothing leaves the browser.
const sess = (id: string, dayName: string, startedAt: number) => ({
  id, weekday: 0, dayName, startedAt, endedAt: startedAt + 3600e3, reducedVolume: false, notes: "", exercises: [],
});

interface Setup {
  /** Account that signs in. */
  user: { id: string; email: string };
  /** Who the device's data belongs to (sync meta), if anyone. */
  owner?: { id: string; email: string; dirty?: boolean; syncedAt?: number | null };
  local: { dayName: string }[];
  remote: { dayName: string }[] | null;
}

async function device(page: Page, s: Setup) {
  const pushes: { data: { sessions: { dayName: string }[]; _sync?: unknown } }[] = [];
  await page.routeWebSocket(/supabase\.co/, () => {});
  await page.route(/supabase\.co/, async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    if (pathname === "/rest/v1/app_data") {
      if (req.method() === "POST") {
        pushes.push(JSON.parse(req.postData() || "{}"));
        return route.fulfill({ status: 201, json: [] });
      }
      const row = s.remote && { data: { schemaVersion: 1, profile: { completedAt: 1 }, sessions: s.remote.map((r, i) => sess(`r${i}`, r.dayName, Date.UTC(2026, 11, 1 + i, 12))) }, tombstones: {}, changed_at: 1000 };
      return route.fulfill({ json: row ? [row] : [] });
    }
    if (pathname === "/auth/v1/logout") return route.fulfill({ status: 204, body: "" });
    return route.fulfill({ json: [] });
  });
  await page.addInitScript((s: Setup) => {
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("bo-ppl:auth", JSON.stringify({
      access_token: "synthetic", refresh_token: "synthetic", token_type: "bearer", expires_in: 3600, expires_at: 2_000_000_000,
      user: { id: s.user.id, email: s.user.email, aud: "authenticated", role: "authenticated" },
    }));
    const sessions = s.local.map((l, i) => ({ id: `l${i}`, weekday: 0, dayName: l.dayName, startedAt: Date.UTC(2026, 10, 1 + i, 12), endedAt: Date.UTC(2026, 10, 1 + i, 13), reducedVolume: false, notes: "", exercises: [] }));
    localStorage.setItem("bo-ppl:data", JSON.stringify({ schemaVersion: 1, profile: { completedAt: 1 }, sessions }));
    localStorage.setItem("bo-ppl:data:prev", JSON.stringify({ schemaVersion: 1, sessions }));
    if (s.owner)
      localStorage.setItem("bo-ppl:sync", JSON.stringify({ tombstones: {}, changedAt: 500, dirty: !!s.owner.dirty, syncedAt: s.owner.syncedAt === undefined ? 400 : s.owner.syncedAt, owner: s.owner.id, ownerEmail: s.owner.email }));
  }, s);
  return pushes;
}

const A = { id: "person-a", email: "a@example.test" };
const B = { id: "person-b", email: "b@example.test" };
const days = async (page: Page) => (await page.getByTestId("history-item").allTextContents()).map((t) => t.match(/^(.*?)(Mon|Tue|Wed|Thu|Fri|Sat|Sun),/)?.[1] ?? t);

test("a different account signing in is asked first, and can keep the data separate", async ({ page, errors }) => {
  void errors;
  const pushes = await device(page, { user: B, owner: { ...A, dirty: true }, local: [{ dayName: "A workout" }], remote: [{ dayName: "B workout" }] });
  await openApp(page, undefined, "#history");
  const sheet = page.getByTestId("account-conflict");
  await expect(sheet).toContainText("1 workout and 0 activities on this device belong to a@example.test");
  await expect(sheet).toContainText("You signed in as b@example.test");
  await expect(sheet.getByRole("alert")).toContainText("never reached a@example.test's account");
  expect(pushes).toHaveLength(0); // nothing synced while the question is open
  await page.getByRole("button", { name: "Use only b@example.test's data" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("history-item")).toHaveCount(1);
  expect(await days(page)).toEqual(["B workout"]);
  // A's data is gone from this device, including the rolling backup.
  expect(await page.evaluate(() => localStorage.getItem("bo-ppl:data:prev") ?? "")).not.toContain("A workout");
  for (const p of pushes) expect(p.data.sessions.map((x) => x.dayName)).not.toContain("A workout");
});

test("choosing to merge adds this device's data to the signed-in account", async ({ page, errors }) => {
  void errors;
  const pushes = await device(page, { user: B, owner: A, local: [{ dayName: "A workout" }], remote: [{ dayName: "B workout" }] });
  await openApp(page, undefined, "#history");
  await page.getByRole("button", { name: "Add this device's data to b@example.test" }).click();
  await expect(page.getByTestId("history-item")).toHaveCount(2);
  await expect.poll(() => pushes.length).toBeGreaterThan(0);
  expect(pushes.at(-1)!.data.sessions.map((x) => x.dayName).sort()).toEqual(["A workout", "B workout"]);
  expect(pushes.at(-1)!.data._sync).toBeTruthy();
});

test("cancel signs out and leaves this device's data alone", async ({ page, errors }) => {
  void errors;
  const pushes = await device(page, { user: B, owner: A, local: [{ dayName: "A workout" }], remote: [{ dayName: "B workout" }] });
  await openApp(page, undefined, "#history");
  await page.getByRole("button", { name: "Cancel and sign out" }).click();
  await expect(page.getByTestId("account-conflict")).toHaveCount(0);
  expect(await days(page)).toEqual(["A workout"]);
  await tab(page, "Settings");
  await expect(page.getByRole("button", { name: "Sign in or create account" })).toBeVisible();
  expect(pushes).toHaveLength(0);
});

test("a device that already synced with this account is not asked", async ({ page, errors }) => {
  void errors;
  // Synced before ownership was recorded: the data already lives in this account.
  await device(page, { user: B, local: [{ dayName: "B old" }], remote: [{ dayName: "B workout" }] });
  await page.addInitScript(() => {
    if (!localStorage.getItem("bo-ppl:sync")) localStorage.setItem("bo-ppl:sync", JSON.stringify({ tombstones: {}, changedAt: 500, dirty: false, syncedAt: 400 }));
  });
  await openApp(page, undefined, "#history");
  await expect(page.getByTestId("history-item")).toHaveCount(2);
  await expect(page.getByTestId("account-conflict")).toHaveCount(0);
  const meta = await page.evaluate(() => JSON.parse(localStorage.getItem("bo-ppl:sync")!));
  expect(meta.owner).toBe("person-b");
});

test("sign out can remove this person's data from the device", async ({ page, errors }) => {
  void errors;
  await device(page, { user: B, owner: B, local: [{ dayName: "B workout" }], remote: [{ dayName: "B workout" }] });
  await openApp(page, undefined, "#settings");
  await page.getByTestId("account-card").getByRole("button", { name: "Sign out" }).click();
  await Promise.all([page.waitForURL((u) => !u.hash), page.getByRole("button", { name: "Sign out and remove my data from this device" }).click()]);
  await page.waitForLoadState("load");
  // The device starts over, as a new one would.
  await expect(page.getByText(/set up|goal/i).first()).toBeVisible();
  const left = await page.evaluate(() => ({
    sessions: JSON.parse(localStorage.getItem("bo-ppl:data") || "{}").sessions?.length ?? 0,
    backup: localStorage.getItem("bo-ppl:data:prev"),
    meta: localStorage.getItem("bo-ppl:sync"),
    auth: localStorage.getItem("bo-ppl:auth"),
  }));
  expect(left.sessions).toBe(0);
  expect(left.backup ?? "").not.toContain("B workout");
  expect(left.auth).toBeNull();
  expect(left.meta ?? "").not.toContain("person-b");
});
