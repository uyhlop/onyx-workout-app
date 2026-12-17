import { expect, setupDone, test } from "./fixtures";

test("Connections screen explains sign-in when signed out", async ({ page, errors }) => {
  void errors;
  await page.route(/supabase\.co/, (r) => r.abort());
  await setupDone(page);
  await page.goto("/#health");
  await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
  await expect(page.getByText("Sign in to bring in Apple Health")).toBeVisible();
  await page.getByRole("button", { name: "Go to Settings" }).click();
  await expect(page).toHaveURL(/#settings$/);
  await expect(page.getByRole("button", { name: "Sign in or create account" })).toBeVisible();
});

// Synthetic signed-in person; Supabase and the Onyx API are intercepted, nothing leaves the browser.
async function signedIn(page: import("@playwright/test").Page, apps: { client_id: string; client_name: string; scopes: string }[]) {
  await page.routeWebSocket(/supabase\.co/, () => {});
  await page.route(/supabase\.co/, (route) => {
    const { pathname } = new URL(route.request().url());
    const rpc: Record<string, unknown> = {
      "/rest/v1/rpc/my_weekly_summary": { weeks: [] },
      "/rest/v1/rpc/my_cardio_progress": { sessions: [], vo2max: [] },
      "/rest/v1/rpc/my_sync_status": { connections: [], recent_runs: [], last_workout_synced_at: null, workout_count: 0 },
      "/rest/v1/rpc/my_connected_apps": apps.map((a) => ({ ...a, connected_at: "2026-12-01T12:00:00Z", last_used_at: null })),
    };
    return route.fulfill({ json: rpc[pathname] ?? [] });
  });
  await page.route(/onyx-api/, (route) => route.fulfill({ json: { enabled: false } }));
  await page.addInitScript(() => {
    localStorage.setItem("bo-ppl:auth", JSON.stringify({
      access_token: "synthetic", refresh_token: "synthetic", token_type: "bearer", expires_in: 3600, expires_at: 2_000_000_000,
      user: { id: "person-a", email: "a@example.test", aud: "authenticated", role: "authenticated" },
    }));
    localStorage.setItem("bo-ppl:sync", JSON.stringify({ tombstones: {}, changedAt: 1, dirty: false, syncedAt: 1, owner: "person-a", ownerEmail: "a@example.test" }));
  });
}

test("linking ChatGPT or Claude is explained in plain words, with steps for each app", async ({ page, errors }) => {
  void errors;
  await signedIn(page, []);
  await setupDone(page);
  await page.goto("/#health");
  const card = page.getByTestId("assistants");
  await expect(card).toContainText("Talk to Onyx from your AI chat app");
  await expect(card).toContainText("Log a 3 mile run");
  await expect(card).toContainText("It only sees your Onyx workouts and profile");
  // Nothing linked yet, so the steps are open, starting with ChatGPT.
  const howto = page.getByTestId("assistant-howto");
  await expect(howto).toHaveAttribute("open", "");
  await expect(howto).toContainText("Apps & Connectors");
  await howto.getByRole("button", { name: "Claude" }).click();
  await expect(howto).toContainText("Add custom connector");
  await expect(howto).not.toContainText("Apps & Connectors");
  // The jargon is only a footnote; the steps never require knowing it.
  await expect(howto.locator("ol")).not.toContainText("MCP");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await howto.getByRole("button", { name: "Copy Onyx link" }).click();
  await expect(howto.getByRole("button", { name: "Link copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/mcp$/);
});

test("a linked app is listed in plain words and the steps fold away", async ({ page, errors }) => {
  void errors;
  await signedIn(page, [{ client_id: "c1", client_name: "ChatGPT", scopes: "onyx.read onyx.write" }]);
  await setupDone(page);
  await page.goto("/#health");
  const card = page.getByTestId("assistants");
  await expect(card).toContainText("ChatGPT");
  await expect(card).toContainText("Linked · can see and add workouts");
  await expect(page.getByTestId("assistant-howto")).not.toHaveAttribute("open", "");
  await expect(page.getByTestId("assistant-howto")).toContainText("Link another app");
});
